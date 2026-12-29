import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = fileURLToPath(new URL('..', import.meta.url))
const read = rel => readFileSync(path.join(root, rel), 'utf8')
const requireFromWeb = createRequire(new URL('../package.json', import.meta.url))
const { parse, compileTemplate } = requireFromWeb('vue/compiler-sfc')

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

test('餐厅独立于农场菜单，拥有和牧场一致的独立空间分页菜单', () => {
  const m = loadMenuModule()
  assert.ok(!m.menuRoutes.some(r => r.name.startsWith('restaurant')), '农场菜单不应再混排餐厅入口')
  assert.deepEqual(
    m.restaurantMenuRoutes.map(r => r.name),
    [
      'restaurant-dashboard',
      'restaurant-personal',
      'restaurant-illustrated',
      'restaurant-activity-center',
      'restaurant-friends',
      'restaurant-Settings',
    ],
  )
  assert.ok(m.restaurantMenuRoutes.every(r => r.meta?.gameSpace === 'restaurant'))
  assert.equal(m.getSpaceMenu('restaurant')[0].path, 'restaurant')
  assert.equal(m.getSpaceMenu('ranch'), m.ranchMenuRoutes)
  assert.equal(m.getSpaceMenu(true), m.ranchMenuRoutes)
  assert.equal(m.getSpaceMenu(undefined), m.menuRoutes)
})

test('餐厅概览页精简为概览布局，其余模块拆分至独立分页与 PageTabs', () => {
  const overview = read('src/views/Restaurant.vue')
  assert.ok(overview.includes('@/styles/overview.css'), '概览页应复用农场/牧场共享 overview.css')
  assert.ok(overview.includes('to="/restaurant/settings?tab=automation"'))
  for (const moved of ['餐桌状态（闲置', '菜品槽位', '菜谱目录（', '好友餐厅串门清垃圾', '爆单计划', '餐厅相聚']) {
    assert.ok(!overview.includes(moved), `概览页不应再内嵌「${moved}」明细`)
  }

  const space = read('src/views/RestaurantSpace.vue')
  assert.ok(space.includes('<PageTabs'))
  for (const key of ['personal:', 'illustrated:', 'activity:', 'friends:']) {
    assert.ok(space.includes(key), `RestaurantSpace 缺少分区 ${key}`)
  }

  const nav = read('src/components/MobileBottomNav.vue')
  assert.ok(nav.includes("'restaurant-personal'"))
  assert.ok(nav.includes("'restaurant-illustrated'"))
  assert.ok(nav.includes("'restaurant-activity-center'"))
})

test('餐厅概览与全部拆分组件可被 Vue SFC 编译器无错编译', () => {
  const files = [
    'src/views/Settings.vue',
    'src/views/Restaurant.vue',
    'src/views/RestaurantSpace.vue',
    'src/components/restaurant/RestaurantGate.vue',
    'src/components/restaurant/RestaurantTablesPanel.vue',
    'src/components/restaurant/RestaurantSlotsPanel.vue',
    'src/components/restaurant/RestaurantStaffPanel.vue',
    'src/components/restaurant/RestaurantBagPanel.vue',
    'src/components/restaurant/RestaurantRecipeProgressPanel.vue',
    'src/components/restaurant/RestaurantDishCatalogPanel.vue',
    'src/components/restaurant/RestaurantActivityPanel.vue',
    'src/components/restaurant/RestaurantFriendsPanel.vue',
  ]
  for (const rel of files) {
    const { descriptor, errors } = parse(read(rel))
    assert.deepEqual(errors, [], `${rel} parse 失败`)
    const result = compileTemplate({ source: descriptor.template.content, filename: path.basename(rel), id: rel })
    assert.deepEqual(result.errors, [], `${rel} compileTemplate 失败`)
  }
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

async function renderPanel(name, data) {
  const { createSSRApp } = requireFromWeb('vue')
  const { renderToString } = requireFromWeb('vue/server-renderer')
  const filename = 'src/components/restaurant/' + name + '.vue'
  const { descriptor } = parse(read(filename))
  const { code } = compileTemplate({
    source: descriptor.template.content, filename, id: name,
    compilerOptions: { mode: 'function', prefixIdentifiers: true },
  })
  const render = new Function('Vue', code)(requireFromWeb('vue'))
  const app = createSSRApp({ render, setup: () => data })
  for (const component of ['BaseBadge', 'BaseButton'])
    app.component(component, { render: () => null })
  return renderToString(app)
}

test('学艺到期保留记录并显示课程名，不虚构零金币奖励', async () => {
  const html = await renderPanel('RestaurantStaffPanel', {
    staff: [], maxStaffCount: 4, now: 2000, dishNames: new Map(),
    formatTime: () => '昨天', formatDishName: () => '醋熘白菜',
    studyDispatches: [{ dispatchId: 1, courseId: 1902003, endTimeMs: 1000 }],
  })
  assert.match(html, /醋熘白菜/)
  assert.match(html, /已到期，仍在外派列表/)
  assert.doesNotMatch(html, /金币×0/)
})

test('相聚按实际档位渲染邀请人数、门槛和缺失奖励', async () => {
  const html = await renderPanel('RestaurantActivityPanel', {
    kind: 'reunion', store: {}, itemName: () => '餐厅金币',
    reunion: { available: true, invited: 3, tiers: [
      { tierId: 101, threshold: 2, reward: { id: 1034, count: 50 } },
      { tierId: 115, threshold: 4, reward: null },
    ] },
  })
  assert.match(html, /已邀请 3 人/)
  assert.match(html, /档位 101 · 邀请 2 人/)
  assert.match(html, /餐厅金币 × 50/)
  assert.match(html, /奖励详情未提供/)
})
