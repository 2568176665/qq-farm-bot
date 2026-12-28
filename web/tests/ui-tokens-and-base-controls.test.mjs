import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { test } from 'node:test'

const srcDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src')
const requireFromWeb = createRequire(new URL('../package.json', import.meta.url))
const { parse, compileTemplate } = requireFromWeb('vue/compiler-sfc')

const walk = dir => readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)])
const codeFiles = walk(srcDir).filter(f => /\.(?:vue|ts|mjs|css)$/.test(f))
const textOf = rel => readFileSync(path.join(srcDir, rel), 'utf8')

test('所有 var(--ui-*|--theme-*) 引用的变量名都已定义，不允许拼错后靠兜底掩盖', () => {
  const defined = new Set()
  for (const f of codeFiles) {
    const s = readFileSync(f, 'utf8')
    for (const m of s.matchAll(/(?:^|[\s;{])--([A-Za-z0-9_-]+)\s*:/gm)) defined.add(`--${m[1]}`)
  }
  const undefinedRefs = []
  for (const f of codeFiles) {
    const s = readFileSync(f, 'utf8')
    for (const m of s.matchAll(/var\(\s*(--(?:ui|theme)-[A-Za-z0-9_-]+)/g)) {
      if (!defined.has(m[1])) {
        const line = s.slice(0, m.index).split('\n').length
        undefinedRefs.push(`${path.relative(srcDir, f)}:${line} ${m[1]}`)
      }
    }
  }
  assert.deepEqual(undefinedRefs, [])
  assert.ok(defined.has('--surface-2') && defined.has('--surface-3') && defined.has('--success'))
  assert.ok(textOf('components/PageHeader.vue').includes('var(--surface-2)'))
})

test('BaseButton 不使用裸 secondary 属性，BaseTextarea 与 BaseSelect 透传/清空行为契约正确', () => {
  assert.ok(!textOf('components/MsgBoardPanel.vue').includes('<BaseButton secondary'), 'MsgBoard 裸 secondary 不生效，必须写 variant="secondary"')
  assert.equal((textOf('components/MsgBoardPanel.vue').match(/<BaseButton variant="secondary"/g) || []).length, 3)

  const textarea = textOf('components/ui/BaseTextarea.vue')
  assert.ok(textarea.includes('class: _class'), 'BaseTextarea 应从 inner attrs 剥离 class')
  assert.ok(textarea.includes('<div class="base-field" :class="attrs.class">'), 'BaseTextarea 外层应承接 class')

  const select = textOf('components/ui/BaseSelect.vue')
  assert.match(select, /if \(value === null\) \{[\s\S]*?model\.value = undefined[\s\S]*?return/)
})

test('本轮修改的 Vue SFC 均可被编译器编译通过，类型补齐与 axios 声明到位', () => {
  for (const rel of [
    'components/settings/AutomationSettingsForm.vue',
    'components/MsgBoardPanel.vue',
    'components/ui/BaseTextarea.vue',
    'components/ui/BaseSelect.vue',
    'components/PageHeader.vue',
    'components/commerce/RareShopPanel.vue',
  ]) {
    const s = textOf(rel)
    const { descriptor, errors } = parse(s)
    assert.deepEqual(errors, [], `${rel} parse errors`)
    if (descriptor.template) {
      const r = compileTemplate({ source: descriptor.template.content, filename: rel, id: 'test' })
      assert.deepEqual(r.errors, [], `${rel} template errors`)
    }
  }

  const settingTs = textOf('stores/setting.ts')
  for (const key of ['friend_close_help_harvest', 'friend_close_help_plant', 'mystery_shop_buy_types', 'mystery_shop_seed_tiers', 'mystery_shop_seed_ids']) {
    assert.ok(settingTs.includes(`${key}?:`), `setting.ts AutomationConfig 缺少 ${key}`)
  }
  const viteEnv = textOf('vite-env.d.ts')
  assert.ok(viteEnv.includes('AxiosRequestConfig') && viteEnv.includes('skipErrorToast?: boolean'))
  assert.ok(!textOf('api/index.ts').includes('(response?.config as any)?.skipErrorToast'))
})
