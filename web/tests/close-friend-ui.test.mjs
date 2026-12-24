import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const read = relative => fs.readFileSync(path.join(ROOT, relative), 'utf8')
const exists = relative => fs.existsSync(path.join(ROOT, relative))

test('密友面板沿用本项目组件与配色，不引入参考仓库的 Naive UI', () => {
    assert.ok(exists('web/src/components/friends/CloseFriendPanel.vue'))
    const panel = read('web/src/components/friends/CloseFriendPanel.vue')
    assert.match(panel, /BaseButton/)
    assert.match(panel, /BaseSelect/)
    assert.match(panel, /ConfirmModal/)
    assert.doesNotMatch(panel, /naive-ui/)
    assert.doesNotMatch(panel, /NModal|NButton|NSelect|NPopconfirm/)
    // 配色走设计令牌，明暗由 --ui-* 派生，不再写 dark: 灰阶变体
    assert.match(panel, /bg-surface1/)
    assert.match(panel, /text-ink/)
    assert.doesNotMatch(panel, /dark:(bg|text)-gray/)
})

test('密友页签挂进好友页，牧场场景不受影响', () => {
    // 本地没有独立的 FriendsTabs.vue，页签定义在 Friends.vue 的 TABS 常量里。
    const view = read('web/src/views/Friends.vue')
    assert.match(view, /import CloseFriendPanel from '@\/components\/friends\/CloseFriendPanel\.vue'/)
    assert.match(view, /\{ key: 'close-friend', label: '密友'/)
    assert.match(view, /activeTab === 'close-friend'/)
    assert.match(view, /<CloseFriendPanel \/>/)
    assert.match(view, /密友关系与互助记录/)
})

test('密友 store 的读接口带账号隔离，写操作成功后强制刷新概览', () => {
    const store = read('web/src/stores/close-friend.ts')
    assert.match(store, /'\/api\/close-friend'/)
    assert.match(store, /'\/api\/close-friend\/options'/)
    for (const endpoint of ['/api/close-friend/apply', '/api/close-friend/accept', '/api/close-friend/reject', '/api/close-friend/dissolve', '/api/close-friend/remark']) {
        assert.ok(store.includes(endpoint), `缺少 ${endpoint}`)
    }
    assert.match(store, /x-account-id/)
    assert.match(store, /requestVersion/)
    assert.match(store, /await fetchOverview\(acc, true\)/)
})

test('亲密度进度以 intimacy + intimacyNext 为分母，不等于把较大值当分母', () => {
    const panel = read('web/src/components/friends/CloseFriendPanel.vue')
    assert.match(panel, /function intimacyTotal/)
    assert.match(panel, /return next > 0 \? intimacy \+ next : intimacy/)
    assert.match(panel, /Math\.round\(\(friend\.intimacy \/ total\) \* 100\)/)
})

test('关系类型与称谓来自服务端选项，称谓不接受自由输入', () => {
    const panel = read('web/src/components/friends/CloseFriendPanel.vue')
    assert.match(panel, /relationOptions = computed\(\(\) => \(options\.value\?\.relations/)
    assert.match(panel, /remarkOptionsOf/)
    assert.match(panel, /if \(!remarkOptionsOf\(relationType\)\.includes\(remark\)\)/)
    assert.match(panel, /请从服务端下发的称谓选项里选择/)
    assert.doesNotMatch(panel, /<input[^>]+v-model="remarkModal\.value"/)
})

test('未选账号、未运行、加载中、分区失败都有独立状态', () => {
    const panel = read('web/src/components/friends/CloseFriendPanel.vue')
    assert.match(panel, /请先选择账号/)
    assert.match(panel, /账号未运行/)
    assert.match(panel, /正在向游戏服务端拉取密友数据/)
    assert.match(panel, /overview\?\.friendsError/)
    assert.match(panel, /overview\?\.applicationsError/)
    assert.match(panel, /overview\?\.candidatesError/)
    assert.match(panel, /overview\?\.interactionsError/)
})

test('领奖与互动已读：按账号持久去重、用户查看或触发后才标记已读的契约齐备', () => {
    const panel = read('web/src/components/friends/CloseFriendPanel.vue')
    // 领奖：本地按 gid+时间戳去重，并按账号持久化到 sessionStorage，切页签重挂不丢
    assert.match(panel, /const claimedKeys = ref<Set<string>>\(new Set\(\)\)/)
    assert.match(panel, /sessionStorage\.getItem\(claimedStorageKey\(accountId\)\)/)
    assert.match(panel, /sessionStorage\.setItem\(claimedStorageKey\(accountId\)/)
    assert.match(panel, /readPersistedClaimedKeys/)
    assert.match(panel, /isAlreadyClaimedError/)
    assert.match(panel, /function interactionKey/)
    assert.match(panel, /isClaimed\(item\) \? '已领取' : '领奖'/)
    assert.match(panel, /claimReward\(item\.gid, item\.eventType \|\| 1\)/)
    // 未读消除：不再进页面自动标记，只有用户「查看未读」或点击「全部标为已读」才调用标记接口
    assert.doesNotMatch(panel, /autoMarkedUnread|autoMarkedApplications/)
    const loadBody = panel.match(/async function load\(force = false\) \{([\s\S]*?)\n\}/)?.[1] || ''
    assert.ok(loadBody.length > 0, '应存在 load 函数')
    assert.doesNotMatch(loadBody, /markInteractionsViewed|markApplicationsViewed/)
    assert.match(panel, /function markUnreadApplicationsByUser/)
    assert.match(panel, /function markUnreadInteractionsByUser/)
    assert.match(panel, /查看未读/)
    assert.match(panel, /全部标为已读/)
    const store = read('web/src/stores/close-friend.ts')
    assert.match(store, /claimReward/)
    assert.match(store, /markInteractionsViewed/)
    assert.match(store, /'\/api\/close-friend\/claim-reward'/)
    assert.match(store, /'\/api\/close-friend\/interactions\/viewed'/)
    // 互动未读与页码进入概览 DTO
    assert.match(store, /unread: number, page: number/)
})

test('密友面板接入游戏内素材，配色不覆盖全局主题', () => {
    const panel = read('web/src/components/friends/CloseFriendPanel.vue')
    for (const asset of ['badge-heart.png', 'icon-relation.png', 'icon-apply.png', 'icon-add.png', 'icon-share.png', 'icon-heart.png']) {
        assert.ok(exists(`web/public/friend-assets/${asset}`), `缺少素材 ${asset}`)
        assert.ok(panel.includes(`/friend-assets/${asset}`), `面板未引用 ${asset}`)
    }
    // 关系标签四色区分（语义令牌）
    assert.match(panel, /function relationTagClass/)
    assert.match(panel, /'bg-accent-soft text-accent'/)
    assert.match(panel, /'bg-success-soft text-success'/)
    assert.match(panel, /'bg-info-soft text-info'/)
    assert.match(panel, /'bg-danger-soft text-danger'/)
    // 亲密度条粉橘渐变 + 高光（美术色，不走令牌）
    assert.match(panel, /from-pink-400 to-orange-300/)
    assert.match(panel, /bg-white\/35/)
})

test('关系类型/称谓/等级取值来自解包配置表实证值', () => {
    const options = read('core/src/config/closeFriendOptions.ts')
    // FriendIntimacyRelation：1 恋人(上限1) / 2 姐妹 / 3 兄弟 / 4 农友(各5)，均需亲密度 100
    assert.match(options, /\{ type: 1, name: '恋人', verified: true, maxCount: 1, minIntimacy: 100 \}/)
    assert.match(options, /\{ type: 2, name: '姐妹', verified: true, maxCount: 5, minIntimacy: 100 \}/)
    assert.match(options, /\{ type: 3, name: '兄弟', verified: true, maxCount: 5, minIntimacy: 100 \}/)
    assert.match(options, /\{ type: 4, name: '农友', verified: true, maxCount: 5, minIntimacy: 100 \}/)
    // 等级阈值 FriendIntimacyLevel
    assert.match(options, /intimacyNeed: 100/)
    assert.match(options, /intimacyNeed: 400/)
    assert.match(options, /intimacyNeed: 700/)
    assert.match(options, /intimacyNeed: 1000/)
    // 前端不再有「待验证」推断提示
    const panel = read('web/src/components/friends/CloseFriendPanel.vue')
    assert.doesNotMatch(panel, /待验证/)
    assert.match(panel, /option\.maxCount \?\? 5 \}\} 位 · 需亲密度 \{\{ option\.minIntimacy \?\? 100 \}\}/)
})
