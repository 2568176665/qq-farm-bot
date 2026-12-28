import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = fileURLToPath(new URL('..', import.meta.url))
const read = rel => readFileSync(path.join(root, rel), 'utf8')

function loadMenuModule() {
  const source = read('src/router/menu.ts')
  // menu.ts 含动态 import() 组件函数，只需导出常量与纯函数，转成 CJS 后在沙箱中执行
  const stripped = source.replace(/component:\s*\(\)\s*=>\s*import\([^)]+\)/g, 'component: () => null')
  const { outputText } = ts.transpileModule(stripped, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const mod = { exports: {} }
  new Function('exports', 'module', outputText)(mod.exports, mod)
  return mod.exports
}

test('餐厅独立于农场菜单，拥有和牧场一致的独立空间菜单', () => {
  const m = loadMenuModule()
  assert.ok(!m.menuRoutes.some(r => r.name.startsWith('restaurant')), '农场菜单不应再混排餐厅入口')
  assert.equal(m.restaurantMenuRoutes.length, 2)
  assert.ok(m.restaurantMenuRoutes.every(r => r.meta?.gameSpace === 'restaurant'))
  assert.equal(m.getSpaceMenu('restaurant')[0].path, 'restaurant')
  assert.equal(m.getSpaceMenu('ranch'), m.ranchMenuRoutes)
  assert.equal(m.getSpaceMenu(true), m.ranchMenuRoutes)
  assert.equal(m.getSpaceMenu(undefined), m.menuRoutes)
})

test('页头把餐厅切换按钮和「去牧场」放在同一按钮组', () => {
  const header = read('src/components/PageHeader.vue')
  assert.match(header, /aria-label="空间切换"/)
  assert.match(header, /GameSpaceSwitch v-for="target in otherSpaces"/)
  assert.match(header, /return \['ranch', 'restaurant'\]/)
})

test('面板用户与访问令牌不在侧栏，在设置页系统设置渲染', () => {
  const sidebar = read('src/components/Sidebar.vue')
  assert.doesNotMatch(sidebar, /sidebar-token|面板访问令牌|超级管理员/)
  const settings = read('src/views/Settings.vue')
  assert.match(settings, /PanelUserTokenCards/)
  assert.match(settings, /limitedSpaceTabs/)
})
