import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { loadSource } from './load-source.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const read = relative => fs.readFileSync(path.join(ROOT, relative), 'utf8')

test('密友帮收帮种辅助函数：等级提取、>=4 门槛与权限禁用判定', () => {
  const helpers = loadSource('components/friends/close-help-l4.ts')
  assert.equal(helpers.CLOSE_HELP_MIN_RELATION_LEVEL, 4)
  assert.equal(helpers.CLOSE_HELP_HARVEST_KEY, 'friend_close_help_harvest')
  assert.equal(helpers.CLOSE_HELP_PLANT_KEY, 'friend_close_help_plant')

  assert.equal(helpers.getCloseFriendLevel({ closeFriendLevel: 4 }), 4)
  assert.equal(helpers.getCloseFriendLevel({ closeFriendLevel: 0, closeFriend: { relationLevel: 5 } }), 0)
  assert.equal(helpers.getCloseFriendLevel({ closeFriend: { relationLevel: 5 } }), 5)
  assert.equal(helpers.getCloseFriendLevel({}), 0)

  assert.match(helpers.closeFriendTitle({ closeFriendLevel: 4, closeFriendTypeName: '兄弟', closeFriendRemark: '老铁' }), /密友（老铁） 4 级/)

  const lv3 = { closeFriendLevel: 3, closeFriendCanHelpHarvest: true, closeFriendCanHelpPlant: true }
  assert.equal(helpers.closeFriendHelpDisabled(lv3, 'helpHarvest'), true)
  assert.equal(helpers.closeFriendHelpDisabled(lv3, 'helpPlant'), true)

  const lv4 = { closeFriendLevel: 4, closeFriendCanHelpHarvest: true, closeFriendCanHelpPlant: true }
  assert.equal(helpers.closeFriendHelpDisabled(lv4, 'helpHarvest'), false)
  assert.equal(helpers.closeFriendHelpDisabled(lv4, 'helpPlant'), false)
  assert.equal(helpers.closeFriendHelpDisabledTitle(lv4, 'helpHarvest'), '')

  const disabledByPeer = {
    ...lv4,
    closeFriendPrivilegeSetting: { disableHelpHarvest: true, disableHelpPlant: false },
  }
  assert.equal(helpers.closeFriendHelpDisabled(disabledByPeer, 'helpHarvest'), true)
  assert.match(helpers.closeFriendHelpDisabledTitle(disabledByPeer, 'helpHarvest'), /帮收/)
  assert.equal(helpers.closeFriendHelpDisabled(disabledByPeer, 'helpPlant'), false)
})

test('密友帮收帮种设置组件：读写当前账号 automation 且默认关闭（安全）', () => {
  const component = read('web/src/components/friends/CloseFriendHelpSettings.vue')
  assert.ok(component.includes("api.get('/api/settings'"))
  assert.ok(component.includes("api.post('/api/settings/save'"))
  assert.ok(component.includes("'x-account-id': accountId"))
  const helperSource = read('web/src/components/friends/close-help-l4.ts')
  assert.ok(helperSource.includes('friend_close_help_harvest'))
  assert.ok(helperSource.includes('friend_close_help_plant'))
  assert.ok(component.includes('CLOSE_HELP_HARVEST_KEY') && component.includes('CLOSE_HELP_PLANT_KEY'))
  assert.ok(component.includes('=== true'), '开关读取必须以 === true 收敛，缺省视为 false')
  assert.ok(component.includes('const harvestEnabled = ref(false)'), '自动帮收 UI 初值默认关闭')
  assert.ok(component.includes('const plantEnabled = ref(false)'), '自动帮种 UI 初值默认关闭')
})

test('Friends.vue 展示密友等级、4 级帮收/帮种按钮并挂载设置组件', () => {
  const view = read('web/src/views/Friends.vue')
  assert.ok(view.includes('CloseFriendHelpSettings'))
  assert.ok(view.includes('<CloseFriendHelpSettings />'))
  assert.ok(view.includes('getCloseFriendLevel(friend) >= 4'))
  assert.ok(view.includes('密友 Lv.{{ getCloseFriendLevel(friend) }}'))
  assert.ok(view.includes("handleOp(friend.gid, 'helpHarvest', $event)"))
  assert.ok(view.includes("handleOp(friend.gid, 'helpPlant', $event)"))
  assert.ok(view.includes('helpHarvest: \'帮收\''))
  assert.ok(view.includes('helpPlant: \'帮种\''))
  assert.ok(view.includes('消耗自己背包里的种子'))
})

test('后端链路复用既有 /api/friend/:gid/op -> doFriendOp -> doFriendOperation，无需改共享 provider/worker', () => {
  const routes = read('core/src/controllers/admin/friend-routes.ts')
  assert.ok(routes.includes("app.post('/api/friend/:gid/op'"))
  assert.ok(routes.includes('ctx.provider.doFriendOp(id, req.params.gid, opType)'))

  const provider = read('core/src/runtime/data-provider.ts')
  assert.ok(provider.includes("'doFriendOp', gid, opType, true"))

  const worker = read('core/src/core/worker.ts')
  assert.ok(worker.includes("case 'doFriendOp':"))
  assert.ok(worker.includes('doFriendOperation(args[0], args[1], args[2] === true)'))

  const strategy = read('core/src/services/friend/visit-strategy.ts')
  assert.ok(strategy.includes("if (opType === 'helpHarvest' || opType === 'helpPlant')"))
  assert.ok(strategy.includes('!inFriendQuietHours()'))
  assert.ok(strategy.includes('isCloseHelpBlacklistedNow'))

  const scheduler = read('core/src/services/friend/scheduler.ts')
  assert.ok(scheduler.includes("isAutomationOn('friend_close_help_harvest')"))
  assert.ok(scheduler.includes("isAutomationOn('friend_close_help_plant')"))
  assert.ok(scheduler.includes('fetchHelpableCloseFriends'))
})
