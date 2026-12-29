import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const read = rel => readFileSync(path.join(root, rel), 'utf8')

function getSection(src, anchor) {
  const pos = src.indexOf(anchor)
  assert.ok(pos > 0, `anchor not found: ${anchor}`)
  const start = src.lastIndexOf('<section', pos)
  const end = src.indexOf('</section>', pos) + '</section>'.length
  assert.ok(start >= 0 && end > start)
  return src.slice(start, end)
}

test('商城货币条防挤压、骨架胶囊、自绘刷新旋转图标，商品图有加载占位', () => {
  const bar = read('src/components/commerce/CommerceShopBar.vue')
  assert.ok(bar.includes("import CommerceItemImage"), "CommerceShopBar 必须导入 CommerceItemImage")
  assert.match(bar, /max-width:\s*88px/)
  assert.match(bar, /text-overflow:\s*ellipsis/)
  assert.match(bar, /\.shop-refresh-btn\s*\{\s*flex:\s*none/)
  assert.doesNotMatch(bar, /<NButton[^>]*:loading=/)
  assert.match(bar, /shop-currency--skeleton/)
  assert.ok(bar.includes('class="shop-currency__name">{{ currency.name'))

  const img = read('src/components/commerce/CommerceItemImage.vue')
  assert.match(img, /@load="loaded = true"/)
  assert.match(img, /@error="failed = true"/)
  assert.match(img, /item-image__char/)
  assert.match(img, /item-image__icon/)

  const mallView = read('src/views/GameMall.vue')
  assert.match(mallView, /<MallCatalogPanel v-else :key="activeTab"/)
})

test('自动化文案人话化：开关标签无协议号，说明收进 RuleNote', () => {
  const form = read('src/components/settings/AutomationSettingsForm.vue')
  assert.doesNotMatch(form, /开启\s*=\s*/)
  for (const bad of ['ot=83', 'ot=110', 'MoochDish', '消耗餐厅金币 1034', 'yinyouzhu', 'ProcessOrders'])
    assert.ok(!form.includes(bad), `不应再出现开发术语：${bad}`)
  assert.ok((form.match(/<RuleNote\b/g) || []).length >= 10, '长规则说明应收进 RuleNote')

  // 节令活动与琼酿换万金的开关统一有卡片包裹；琼酿 5 个开关都在同一网格内
  const solar = getSection(form, 'solar_calendar_claim_events')
  assert.equal((solar.match(/class="automation-setting-item/g) || []).length, 3)
  const qingmei = getSection(form, 'qingmei_auto_claim_seed')
  assert.equal((qingmei.match(/class="automation-setting-item/g) || []).length, 5)
  assert.ok(!qingmei.includes('text-gray-'))

  // 好友互动负向标签已改为正向
  assert.ok(form.includes('label="好友经验满后停止帮忙"'))
  assert.ok(!form.includes('经验满不帮忙'))
})

test('餐厅经营自动化归属餐厅空间自动控制 Tab，保存只提交 restaurant_ 键', () => {
  const form = read('src/components/settings/AutomationSettingsForm.vue')
  const card = getSection(form, 'restaurant_auto_enabled')
  assert.ok(card.includes(`<section v-if="scope === 'restaurant'"`))
  assert.ok(form.includes(`<div v-if="scope !== 'restaurant'" class="automation-card-layout"`))

  const settings = read('src/views/Settings.vue')
  assert.ok(settings.includes(`const restaurantTabKeys: SettingsTab[] = ['account', 'automation', 'system']`))
  assert.ok(settings.includes(`return key.startsWith('restaurant_')`))
  assert.match(settings, /!isRestaurantSpace\.value && Boolean\(/)

  const restaurantView = read('src/views/Restaurant.vue')
  assert.ok(restaurantView.includes('to="/restaurant/settings?tab=automation"'))
})

test('不再残留未注册的 bg-primary 工具类，硬编码灰阶文字已收敛为 token', () => {
  for (const rel of [
    'src/views/OperationLedger.vue',
    'src/components/activity/QingMeiBrewTab.vue',
    'src/components/analytics/CropScatterChart.vue',
  ]) {
    assert.doesNotMatch(read(rel), /bg-primary(?![-\w])/, rel)
  }
  for (const rel of [
    'src/components/settings/AccountKeepAliveCard.vue',
    'src/components/settings/AutomationSettingsForm.vue',
    'src/components/settings/PushMessageCard.vue',
  ]) {
    assert.doesNotMatch(read(rel), /text-gray-[5-9]00\b/, rel)
  }
})

test("运行时状态点与常用标签不引用不存在的 soft0 / text-2xs 等无效类", () => {
  const rt = read("src/utils/account-runtime.ts")
  assert.doesNotMatch(rt, /-soft0\b/)
  assert.ok(rt.includes("dotClass: 'bg-success'"))
  const sidebar = read("src/components/Sidebar.vue")
  assert.doesNotMatch(sidebar, /-soft0\b/)
  assert.doesNotMatch(read("src/components/friends/CloseFriendPanel.vue"), /\btext-2xs\b/)
  assert.doesNotMatch(read("src/views/Settings.vue"), /\btext-primary\b|\bborder-primary\b|\bhover:border-primary\b/)
  assert.doesNotMatch(read("src/components/settings/TwoByTwoRegionSettings.vue"), /\b(bg-brand-soft|border-brand|bg-surface)(?![-\w])/)
  assert.doesNotMatch(read("src/components/settings/LandTypeSeedSettings.vue"), /\btext-brand\b/)
})

test("一致性补充：多选框方形、活动卡不直显原始 ID 与 2099 哨兵时间、土地详情横幅可直接清理", () => {
  assert.ok(read("src/ui/naive-theme.ts").includes("Checkbox: {\n      // 全局 common.borderRadius=8px"), "Checkbox 圆角覆盖必须存在")
  const directory = read("src/views/activity-center/ActivityDirectoryPage.vue")
  assert.ok(!directory.includes("<small>{{ activity.id }}</small>"), "活动卡片不应直接显示 10 位原始 ID")
  assert.ok(directory.includes("endTime - serverNow.value > LONG_TERM_MS)"), "长期开放判断不应受 activityStatus 限制而漏掉 2099")
  assert.ok(directory.includes("游戏内参与"), "仅游戏内可参与的活动应给出明确引导而非一律「暂不可进入」")
  assert.match(directory, /\.activity-entry__topline\s*\{[^}]*justify-content:\s*space-between/, "活动卡片顶栏必须左右两端对齐（图标在左、状态徽章在右）")
  assert.match(directory, /\.activity-entry__footer\s*\{[^}]*justify-content:\s*flex-end/, "活动卡片底栏操作文字保持右对齐")
  const farm = read("src/components/FarmPanel.vue")
  assert.ok(farm.includes('一键务农清理') && farm.includes('handleOperate(\'clear\')'))
  assert.ok(!farm.includes('i-carbon-pet-image"'))
  assert.ok(read("src/views/Friends.vue").includes("i-carbon-pet-image-o"))
  const settings = read("src/views/Settings.vue")
  const seedIdx = settings.indexOf("背包种子优先顺序")
  assert.ok(settings.slice(seedIdx - 600, seedIdx).includes("bg-surface-inset"), "背包种子优先顺序卡片不应再用警告黄底")
})

test('进度条、散点与推送标签仅过渡各自变化的属性', () => {
  for (const [component, transition] of [
    ['FarmPanel', 'transition-[width]'],
    ['restaurant/RestaurantSlotsPanel', 'transition-[width]'],
    ['analytics/CropScatterChart', 'transition-[r,fill,fill-opacity,stroke,stroke-width]'],
    ['settings/QQBotPushSettings', 'transition: border-color .15s, background-color .15s, color .15s'],
  ]) {
    const source = read('src/components/' + component + '.vue')
    assert.doesNotMatch(source, /transition-all\b|transition:\s*all\b/, component)
    assert.ok(source.includes(transition), component)
  }
})
