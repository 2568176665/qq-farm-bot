const test = require('node:test');
const assert = require('node:assert/strict');

const {
    ACCOUNT_RUNTIME_STATES,
    STOPPING_STALE_MS,
    setAccountRuntimeState,
    getAccountRuntimeState,
    clearAccountRuntimeState,
    resetAccountRuntimeStates,
} = require('../dist/services/account-runtime-state');

test('状态写入与读取', () => {
    resetAccountRuntimeStates();
    assert.equal(getAccountRuntimeState('a1'), null);
    assert.equal(setAccountRuntimeState('a1', 'logging_in', { now: 1000 }), true);
    assert.deepEqual(getAccountRuntimeState('a1', 2000), { state: 'logging_in', reloginAt: 0, updatedAt: 1000 });
    setAccountRuntimeState('a1', 'running', { now: 3000 });
    assert.equal(getAccountRuntimeState('a1', 3000).state, 'running');
});

test('onlyFrom 阻止非法跃迁', () => {
    resetAccountRuntimeStates();
    // 账本里没有记录时，带 onlyFrom 的写入不生效（避免凭空写「已停止」）。
    assert.equal(setAccountRuntimeState('a2', 'stopped', { onlyFrom: ['running'] }), false);
    assert.equal(getAccountRuntimeState('a2'), null);

    setAccountRuntimeState('a2', 'running');
    assert.equal(setAccountRuntimeState('a2', 'stopped', { onlyFrom: ['logging_in', 'stopping'] }), false);
    assert.equal(getAccountRuntimeState('a2').state, 'running');
    assert.equal(setAccountRuntimeState('a2', 'stopping', { onlyFrom: ['logging_in', 'running'] }), true);
    assert.equal(getAccountRuntimeState('a2').state, 'stopping');
});

test('停止中超时按已停止返回', () => {
    resetAccountRuntimeStates();
    setAccountRuntimeState('a3', 'stopping', { now: 1000 });
    assert.equal(getAccountRuntimeState('a3', 1000 + STOPPING_STALE_MS).state, 'stopping');
    assert.equal(getAccountRuntimeState('a3', 1000 + STOPPING_STALE_MS + 1).state, 'stopped');

    // 运行中不受该超时影响
    setAccountRuntimeState('a3', 'running', { now: 1000 });
    assert.equal(getAccountRuntimeState('a3', 1000 + STOPPING_STALE_MS * 10).state, 'running');
});

test('非法入参不抛异常', () => {
    resetAccountRuntimeStates();
    assert.equal(setAccountRuntimeState('', 'running'), false);
    assert.equal(setAccountRuntimeState('a4', 'unknown'), false);
    assert.equal(setAccountRuntimeState(null, 'running'), false);
    assert.equal(getAccountRuntimeState(''), null);
    assert.equal(clearAccountRuntimeState('missing'), false);
    assert.deepEqual([...ACCOUNT_RUNTIME_STATES], ['logging_in', 'relogin_waiting', 'running', 'offline', 'stopping', 'stopped']);
});

test('掉线等待重登带上了重登时刻，其他状态清零', () => {
    resetAccountRuntimeStates();
    assert.equal(setAccountRuntimeState('a6', 'relogin_waiting', { reloginAt: 5000, now: 1000 }), true);
    assert.deepEqual(getAccountRuntimeState('a6', 1000), { state: 'relogin_waiting', reloginAt: 5000, updatedAt: 1000 });
    setAccountRuntimeState('a6', 'running', { now: 2000 });
    assert.equal(getAccountRuntimeState('a6', 2000).reloginAt, 0);
});

test('清理账号状态', () => {
    resetAccountRuntimeStates();
    setAccountRuntimeState('a5', 'running');
    assert.equal(clearAccountRuntimeState('a5'), true);
    assert.equal(getAccountRuntimeState('a5'), null);
});
