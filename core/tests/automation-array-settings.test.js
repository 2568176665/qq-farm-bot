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

test('写入返回值和所有读取入口都不能泄露账号内部的数组引用', () => {
    const account = require('../dist/models/store/account-config');
    const id = 'array-isolation';
    const saved = account.setAccountConfigSnapshot(id, {
        automation: { travel_auto_invite_uids: ['12345'], travel_auto_accept_uids: ['98765'] },
        friendBlacklist: [123], twoByTwoRegion: { enabled: true, landIds: [1, 2] },
    }, false);
    const expected = structuredClone(saved);
    for (const automation of [saved.automation, account.getAutomation(id), account.getConfigSnapshot(id).automation]) {
        for (const value of Object.values(automation)) {
            if (Array.isArray(value)) value.push('55555');
        }
    }
    account.getFriendBlacklist(id).push(999);
    account.getTwoByTwoRegion(id).landIds.pop();
    assert.deepEqual(account.getAccountConfigSnapshot(id), expected);
});

test('巡查的单字段读取与完整快照一致，账号切换及覆盖即时生效', () => {
    const account = require('../dist/models/store/account-config');
    for (const n of [-1, 0, 1, 59, 60, 300, 1440, 99999]) {
        const id = 'read-' + (n % 2);
        account.setAccountConfigSnapshot(id, {
            automation: { farm: n % 2 === 0, friend: n > 60, close_friend_auto_gids: [n, n] },
            stealDelaySeconds: n, plantDelaySeconds: n, stealMatureDelayMinutes: n,
            friendBlacklist: [n, -1], bagSeedPriority: [n, 3], twoByTwoRegion: { enabled: true, landIds: [1, n] },
        }, false);
        for (const target of [id, 'read-0', 'read-1', 'unknown']) {
            const cfg = account.getAccountConfigSnapshot(target);
            for (const [key, value] of Object.entries(cfg.automation))
                assert.equal(account.isAutomationOn(key, target), !!value, key);
            assert.deepEqual(account.getAutomation(target), cfg.automation);
            for (const [key, value] of Object.entries(cfg)) {
                const read = account['get' + key[0].toUpperCase() + key.slice(1)];
                if (read && key !== 'knownFriendGids') assert.deepEqual(read(target), value, key);
            }
        }
    }
});
