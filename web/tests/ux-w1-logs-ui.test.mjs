import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { compileScript, compileTemplate, parse } from 'vue/compiler-sfc'

const WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function readAndCompileSfc(relPath) {
  const filename = path.join(WEB_ROOT, 'src', relPath)
  const source = fs.readFileSync(filename, 'utf8')
  const { descriptor, errors } = parse(source, { filename })
  assert.deepEqual(errors, [], `${relPath} SFC 解析失败`)
  if (descriptor.scriptSetup) {
    const script = compileScript(descriptor, { id: 'ux-w1-test' })
    assert.ok(script.content.length > 0)
  }
  if (descriptor.template) {
    const tpl = compileTemplate({ source: descriptor.template.content, filename, id: 'ux-w1-test' })
    assert.deepEqual(tpl.errors, [], `${relPath} 模板编译失败`)
  }
  return source
}

test('Dashboard 与 RunLogPanel SFC 均可正常编译，且包含 16-19 项交互契约', () => {
  const dashboard = readAndCompileSfc('views/Dashboard.vue')
  assert.ok(!dashboard.includes('setTimeout(resolve, 3200)'), '预估刷新不得固定假等 3.2 秒')
  assert.match(dashboard, /收益预估已更新/)
  assert.match(dashboard, /diamondError/)
  assert.match(dashboard, /上次余额/)
  assert.match(dashboard, /重新加载状态/)
  assert.match(dashboard, /statusStore\.fetchStatus/)

  const panel = readAndCompileSfc('components/RunLogPanel.vue')
  assert.doesNotMatch(dashboard, /<RunLogPanel\b[^>]*default-module/)
  assert.match(panel, /defaultModule: ''/)
  assert.match(panel, /ConfirmModal/)
  assert.match(panel, /skipErrorToast:\s*true/)
  assert.match(panel, /不受当前筛选影响/)
  assert.match(panel, /取消|cancelKeywordTimer/)
  assert.match(panel, /from '@\/utils\/log-cycle'/)
  assert.ok(!panel.includes('function collapseCycles('), '循环聚合应复用 log-cycle.ts')
  assert.match(panel, /logsError/)
  assert.match(panel, /上次结果/)
  assert.match(panel, /matchKeywordFilter/)
  assert.match(panel, /matchModuleFilter/)
})
