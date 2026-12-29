import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'

const requireFromWeb = createRequire(new URL('../package.json', import.meta.url))
const { parse, compileTemplate } = requireFromWeb('vue/compiler-sfc')

test('AutomationSettingsForm 模板可被 Vue SFC 编译器编译且无语法错误', () => {
  const { descriptor, errors } = parse(form)
  assert.deepEqual(errors, [])
  const result = compileTemplate({ source: descriptor.template.content, filename: 'AutomationSettingsForm.vue', id: 'test' })
  assert.deepEqual(result.errors, [])
})

const form = readFileSync(new URL('../src/components/settings/AutomationSettingsForm.vue', import.meta.url), 'utf8')
const tooltip = readFileSync(new URL('../src/components/ui/InfoTooltip.vue', import.meta.url), 'utf8')

test('自动控制卡片简介收进 Tooltip，并保留全部开关绑定', () => {
  assert.ok(form.includes("import InfoTooltip from '@/components/ui/InfoTooltip.vue'"))
  assert.ok(!form.includes('automation-switch-hint'), '不应再渲染开关下方的多行简介段落')
  assert.ok(!form.includes('automation-switch-item'), '不应再使用撑高开关的双层项样式')
  assert.ok(!form.includes('class="mt-0.5 text-xs text-ink-3"'), '卡片副标题应移入标题旁 Tooltip')
  const infoCount = (form.match(/<InfoTooltip\b/g) || []).length
  assert.ok(infoCount >= 25, `简介 Tooltip 数量应足够（当前 ${infoCount}）`)
  for (const binding of [
    'v-model="settings.automation.auto_weed_bug"',
    'v-model="settings.automation.auto_clean_social_cleanup"',
    'v-model="settings.automation.restaurant_auto_enabled"',
    'v-model="settings.automation.friend_auto_accept"',
    'v-model="settings.automation.mystery_shop_allow_gold"',
  ]) {
    assert.ok(form.includes(binding), `缺少绑定 ${binding}`)
  }
})

test('自动控制页采用自动平衡多栏和快速定位导航，并移除后端已废弃的死开关', () => {
  assert.ok(form.includes('class="auto-jump-bar"'))
  assert.ok(form.includes('function scrollToAutoCard(key: string)'))
  assert.ok(!form.includes('href="#'), '定位跳转不应修改路由 hash')
  assert.ok(!form.includes('travel_auto_start_trip'), 'travel_auto_start_trip 已废弃不应再出现在开关里')
  assert.ok(!form.includes('mystery_shop_allow_diamond'), 'mystery_shop_allow_diamond 已失效不应再出现在开关里')
  for (const key of ['farm', 'friend', 'item-place', 'close-friend', 'fertilizer', 'solar', 'travel', 'snow', 'qingmei', 'mystery', 'kickout']) {
    assert.ok(form.includes(`data-auto-card="${key}"`), `缺少 data-auto-card="${key}"`)
  }
  assert.match(form, /\.automation-card-layout\s*\{\s*column-count:\s*2/)
  assert.match(form, /\.automation-card-layout > section\s*\{[^}]*break-inside:\s*avoid/)
})

test('InfoTooltip 同时支持鼠标悬停、触屏点按、外部点击与 Esc 关闭', () => {
  assert.ok(tooltip.includes('i-carbon-information'))
  assert.ok(tooltip.includes("pointerType !== 'touch'"), '必须区分鼠标悬停与触屏，避免触屏先悬停再点击导致反关')
  assert.ok(tooltip.includes('@click.stop="toggle"'))
  assert.ok(tooltip.includes('@keydown.esc.stop="close"'))
  assert.ok(tooltip.includes("document.addEventListener('click', onDocumentClick)"))
  assert.ok(tooltip.includes("document.removeEventListener('click', onDocumentClick)"))
})

test('牧场说明按当前面板计算，不显示插值源码', () => {
  const expr = form.match(/<InfoTooltip :text="([^"]+)" label="卡片说明"/)[1]
  const hint = new Function('panel', 'return ' + expr)
  assert.equal(hint('strategy'), '按窝和棚的空位补栏')
  assert.equal(hint('automation'), '管理生产、收获、补栏与每日奖励')
})

test('说明气泡延迟悬停、键盘聚焦、触屏点按与离开清理', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const ts = requireFromWeb('typescript')
  const script = tooltip.slice(tooltip.indexOf('const show'), tooltip.indexOf('function onDocumentClick'))
  const js = ts.transpile(script, { target: ts.ScriptTarget.ES2022 })
  const vm = new Function('ref', js + '\nreturn { show, onFocus, onBlur, onPointerEnter, onPointerLeave, toggle, close }')(requireFromWeb('vue').ref)
  const mouse = { pointerType: 'mouse' }
  vm.onPointerEnter(mouse)
  t.mock.timers.tick(300)
  assert.equal(vm.show.value, false)
  vm.onPointerLeave(mouse)
  t.mock.timers.tick(100)
  assert.equal(vm.show.value, false)
  vm.onPointerEnter(mouse)
  t.mock.timers.tick(350)
  assert.equal(vm.show.value, true)
  vm.onPointerLeave(mouse)
  assert.equal(vm.show.value, false)
  vm.onFocus({ currentTarget: { matches: () => true } })
  vm.onPointerLeave(mouse)
  assert.equal(vm.show.value, true)
  vm.onBlur()
  vm.onPointerEnter({ pointerType: 'touch' })
  t.mock.timers.tick(400)
  assert.equal(vm.show.value, false)
  vm.toggle()
  assert.equal(vm.show.value, true)
  vm.toggle()
  assert.equal(vm.show.value, false)
})
