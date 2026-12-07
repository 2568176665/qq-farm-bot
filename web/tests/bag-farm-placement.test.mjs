import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const read = relative => fs.readFileSync(path.join(ROOT, relative), 'utf8')
const exists = relative => fs.existsSync(path.join(ROOT, relative))

test('背包里的农场级投放道具可以指定好友投放', () => {
    const panel = read('web/src/components/BagPanel.vue')
    assert.match(panel, /import BaseSelect from '@\/components\/ui\/BaseSelect\.vue'/)
    assert.match(panel, /import \{ useFarmStore \} from '@\/stores\/farm'/)
    assert.match(panel, /import \{ useFriendStore \} from '@\/stores\/friend'/)

    // 只对「type=23 且没有 interaction_type」的农场级道具开放投放；
    // 地块级道具（乌云 / 变异瓶）仍走原来的选地块流程。
    assert.ok(
        panel.includes("Number(item?.itemType || 0) === 23 && !String(item?.interactionType || '').trim()"),
        'isFarmPlacementItem 的判定口径被改动',
    )

    // 好友目标必须真的走好友农场投放接口，不能退化成投到自己农场。
    assert.ok(panel.includes('friendStore.useFarmInteractionItem(accountId, friendGid, String(item.id))'))
    assert.ok(panel.includes('投放到好友农场'))
    assert.ok(panel.includes('投放到我的农场'))

    // 业务失败也可能是 HTTP 200（successCount=0 + limitReached），不能一律当成功。
    assert.ok(panel.includes('Number(result?.successCount) > 0'))

    // 好友农场投放接口本身必须还在。
    assert.ok(read('web/src/stores/friend.ts').includes('/interaction-items/use-farm'))
})

test('农场级投放道具都有贴图，背包不再出现首字兜底', () => {
    const items = JSON.parse(read('core/src/gameConfig/ItemInfo.json'))
    const placementItems = items.filter(item => (
        Number(item.type) === 23
        && Number(item.can_use) > 0
        && !String(item.interaction_type || '').trim()
    ))
    assert.ok(placementItems.length > 0, 'ItemInfo 里应至少有农场级投放道具')

    const missing = placementItems
        .filter(item => !exists(`core/src/gameConfig/seed_images_named/seed_images/${item.id}.png`))
        .map(item => `${item.id} ${item.name}`)
    assert.deepEqual(missing, [], '这些农场级投放道具缺少 seed_images 贴图')
})
