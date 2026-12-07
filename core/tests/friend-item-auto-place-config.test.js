const assert = require('node:assert/strict');
const test = require('node:test');

const store = require('../dist/models/store');

const ACCOUNT_ID = '__test_friend_item_auto_place__';

test('自动投放配置：默认关闭、白名单为空', () => {
    const automation = store.getAutomation(ACCOUNT_ID);
    assert.equal(automation.friend_item_auto_place, false);

    const cfg = store.getFriendItemAutoPlaceConfig(ACCOUNT_ID);
    assert.deepEqual(cfg.gids, []);
    assert.deepEqual(cfg.itemIds, []);
    assert.equal(cfg.intervalMinutes, 30);
});

test('自动投放配置：归一化时过滤非法 gid / 去重 / 夹取间隔', () => {
    // persist:false：只测归一化行为，不写 core/data/account-configs，避免测试之间互相污染。
    const snapshot = store.applyConfigSnapshot({
        automation: { friend_item_auto_place: true },
        friendItemAutoPlaceGids: [123, 0, -1, 123, 456],
        friendItemAutoPlaceItemIds: [6011, 6012, 6011],
        friendItemAutoPlaceIntervalMinutes: 9999,
    }, { accountId: ACCOUNT_ID, persist: false });

    assert.equal(snapshot.automation.friend_item_auto_place, true);
    assert.deepEqual(snapshot.friendItemAutoPlaceGids, [123, 456]);
    assert.deepEqual(snapshot.friendItemAutoPlaceItemIds, [6011, 6012]);
    assert.equal(snapshot.friendItemAutoPlaceIntervalMinutes, 1440);
});

test('自动投放配置：账号之间隔离', () => {
    const other = store.getFriendItemAutoPlaceConfig('__test_other_account__');
    assert.deepEqual(other.gids, []);
    assert.deepEqual(other.itemIds, []);
});
