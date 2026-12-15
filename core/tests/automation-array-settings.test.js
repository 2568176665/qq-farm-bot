const assert = require('node:assert/strict');
const test = require('node:test');

const store = require('../dist/models/store');

const ACCOUNT_ID = '__test_automation_array_settings__';

test('旅行同游白名单保存后保持数组并过滤非法 uid', () => {
    const snapshot = store.applyConfigSnapshot({
        automation: {
            travel_auto_invite: true,
            travel_auto_invite_uids: ['123456', ' 234567 ', 'abc', 0, '123456'],
            travel_auto_accept_uids: [345678, '345678'],
        },
    }, { accountId: ACCOUNT_ID, persist: false });

    assert.deepEqual(snapshot.automation.travel_auto_invite, true);
    assert.deepEqual(snapshot.automation.travel_auto_invite_uids, ['123456', '234567']);
    assert.deepEqual(snapshot.automation.travel_auto_accept_uids, ['345678']);

    const automation = store.getAutomation(ACCOUNT_ID);
    assert.deepEqual(automation.travel_auto_invite_uids, ['123456', '234567']);
    assert.deepEqual(automation.travel_auto_accept_uids, ['345678']);
});

test('密友自动化选定好友保持数字数组，间隔夹取到 5-1440', () => {
    const snapshot = store.applyConfigSnapshot({
        automation: {
            close_friend_auto_enabled: true,
            close_friend_auto_gids: [10001, '10002', 0, -1, 10001],
            close_friend_auto_interval_minutes: 9999,
        },
    }, { accountId: ACCOUNT_ID, persist: false });

    assert.equal(snapshot.automation.close_friend_auto_enabled, true);
    assert.deepEqual(snapshot.automation.close_friend_auto_gids, [10001, 10002]);
    assert.equal(snapshot.automation.close_friend_auto_interval_minutes, 1440);

    const automation = store.getAutomation(ACCOUNT_ID);
    assert.deepEqual(automation.close_friend_auto_gids, [10001, 10002]);
    assert.equal(automation.close_friend_auto_interval_minutes, 1440);
});
