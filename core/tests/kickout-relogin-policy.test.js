const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const test = require('node:test');
const vm = require('node:vm');

const {
    applyConfigSnapshot,
    getConfigSnapshot,
    getKickoutDelayMinutes,
    getKickoutRelogin,
    _test: storeTest,
} = require('../dist/models/store');
const { globalConfig } = require('../dist/models/store/shared-state');

const { normalizeKickoutDelayMinutes, normalizeKickoutRelogin } = storeTest;

function loadKeepAliveHarness({
    renewal = { ok: true },
    offlineEnabled = true,
    offlineDelaySeconds = 60,
    kickoutReloginByAccount = {},
    kickoutDelayByAccount = {},
} = {}) {
    const file = require.resolve('../dist/services/wx-keepalive');
    const localRequire = createRequire(file);
    const mod = { exports: {} };
    const timers = [];
    const logs = [];
    const accountLogs = [];
    const runtimeStates = [];
    let currentRuntime = null;
    let nextTimerId = 1;

    const mockStore = {
        getSystemConfig: () => ({ autoCodeRefresh: { offlineEnabled, offlineDelaySeconds } }),
        getAccounts: () => ({
            accounts: [
                { id: '11', name: '微信小号11', platform: 'wx', loginBuffer: 'buf-11' },
                { id: '12', name: 'QQ小号12', platform: 'qq', qqCodeRefresh: {} },
            ],
        }),
        getKickoutRelogin: id => (Object.hasOwn(kickoutReloginByAccount, String(id)) ? kickoutReloginByAccount[String(id)] : true),
        getKickoutDelayMinutes: id => (Object.hasOwn(kickoutDelayByAccount, String(id)) ? kickoutDelayByAccount[String(id)] : null),
    };

    const mockRuntimeState = {
        setAccountRuntimeState: (accountId, state, extra = {}) => {
            currentRuntime = { accountId, state, ...extra };
            runtimeStates.push(currentRuntime);
        },
        getAccountRuntimeState: () => currentRuntime,
    };

    const fakeSetTimeout = (fn, delay) => {
        const entry = { id: nextTimerId++, fn, delay, cleared: false };
        timers.push(entry);
        return entry;
    };

    const fakeClearTimeout = (handle) => {
        if (handle) handle.cleared = true;
    };

    vm.runInNewContext(fs.readFileSync(file, 'utf8'), {
        exports: mod.exports,
        module: mod,
        Buffer,
        Date,
        Map,
        Math,
        Number,
        Object,
        Set,
        Promise,
        setTimeout: fakeSetTimeout,
        clearTimeout: fakeClearTimeout,
        setInterval: () => ({ unref() {} }),
        clearInterval: () => {},
        require: (name) => {
            if (name === '../models/store') return mockStore;
            if (name === './wx-credential') {
                return {
                    refreshAccountCredential: async () => ({ ok: true }),
                    renewOAuthToken: async () => ({ ok: true }),
                    ensureFreshGameCode: async () => renewal,
                    hasWxCredential: acc => !!(acc && acc.loginBuffer),
                    isRescanOnlyAccount: () => false,
                };
            }
            if (name === './qq-credential') {
                return {
                    tryRefreshQqGameCode: async () => ({ ok: true }),
                    isQqCodeRefreshConfigured: () => true,
                };
            }
            if (name === './code-watch') {
                return { inspectAccountCodeHealth: () => ({ ok: true }) };
            }
            if (name === './account-runtime-state') {
                return mockRuntimeState;
            }
            return localRequire(name);
        },
    });

    mod.exports.startWxKeepAlive({
        isAccountRunning: () => false,
        restartWorker: () => {},
        log: (tag, msg, extra) => logs.push({ tag, msg, extra }),
        addAccountLog: (action, msg, accountId, accountName, extra) => accountLogs.push({ action, msg, accountId, accountName, extra }),
    });

    return { keepalive: mod.exports, timers, logs, accountLogs, runtimeStates };
}

test('normalizeKickoutRelogin and normalizeKickoutDelayMinutes normalize bounds and empty values', () => {
    assert.equal(normalizeKickoutRelogin(undefined), true);
    assert.equal(normalizeKickoutRelogin(true), true);
    assert.equal(normalizeKickoutRelogin(false), false);

    assert.equal(normalizeKickoutDelayMinutes(undefined), null);
    assert.equal(normalizeKickoutDelayMinutes(null), null);
    assert.equal(normalizeKickoutDelayMinutes(''), null);
    assert.equal(normalizeKickoutDelayMinutes('abc'), null);
    assert.equal(normalizeKickoutDelayMinutes(0), 0);
    assert.equal(normalizeKickoutDelayMinutes('5'), 5);
    assert.equal(normalizeKickoutDelayMinutes(200), 120);
    assert.equal(normalizeKickoutDelayMinutes(-3), 0);
});

test('per-account kickoutRelogin and kickoutDelayMinutes persist in snapshot and support clearing delay', () => {
    const accountId = '__test_kickout_policy_1__';
    const otherId = '__test_kickout_policy_2__';
    try {
        applyConfigSnapshot({
            kickoutRelogin: false,
            kickoutDelayMinutes: 5,
        }, { accountId, persist: false });

        assert.equal(getKickoutRelogin(accountId), false);
        assert.equal(getKickoutDelayMinutes(accountId), 5);
        assert.equal(getKickoutRelogin(otherId), true);
        assert.equal(getKickoutDelayMinutes(otherId), null);

        applyConfigSnapshot({
            kickoutRelogin: true,
            kickoutDelayMinutes: '',
        }, { accountId, persist: false });

        const snap = getConfigSnapshot(accountId);
        assert.equal(snap.kickoutRelogin, true);
        assert.equal(snap.kickoutDelayMinutes, null);
    } finally {
        delete globalConfig.accountConfigs[accountId];
        delete globalConfig.accountConfigs[otherId];
    }
});

test('kickout uses system offlineDelaySeconds when kickoutDelayMinutes is null, or explicit delay / 0 when set', () => {
    const fallbackHarness = loadKeepAliveHarness({ offlineDelaySeconds: 45 });
    fallbackHarness.keepalive.notifyAccountOffline('11', 'kickout:已在其他终端登录');
    assert.equal(fallbackHarness.timers.length, 1);
    assert.equal(fallbackHarness.timers[0].delay, 45_000);
    fallbackHarness.keepalive.stopWxKeepAlive();

    const customDelayHarness = loadKeepAliveHarness({
        offlineDelaySeconds: 60,
        kickoutDelayByAccount: { 11: 3 },
    });
    customDelayHarness.keepalive.notifyAccountOffline('11', 'kickout:已在其他终端登录');
    assert.equal(customDelayHarness.timers.length, 1);
    assert.equal(customDelayHarness.timers[0].delay, 3 * 60_000);
    customDelayHarness.keepalive.stopWxKeepAlive();

    const immediateHarness = loadKeepAliveHarness({
        offlineDelaySeconds: 60,
        kickoutDelayByAccount: { 11: 0 },
    });
    immediateHarness.keepalive.notifyAccountOffline('11', 'kickout:已在其他终端登录');
    assert.equal(immediateHarness.timers.length, 1);
    assert.equal(immediateHarness.timers[0].delay, 0);
    assert.ok(immediateHarness.logs.some(l => l.msg.includes('即将立刻自动换 Code 重登')));
    immediateHarness.keepalive.stopWxKeepAlive();
});

test('disabling kickoutRelogin yields to mobile on kickout but still reconnects on network offline', () => {
    const harness = loadKeepAliveHarness({
        offlineDelaySeconds: 30,
        kickoutReloginByAccount: { 11: false },
    });
    harness.keepalive.notifyAccountOffline('11', 'kickout:已在其他终端登录');
    assert.equal(harness.timers.length, 0);
    assert.equal(harness.runtimeStates.at(-1)?.state, 'offline');
    assert.ok(harness.logs.some(l => l.msg.includes('不自动顶回')));

    harness.keepalive.notifyAccountOffline('11', 'ws_close');
    assert.equal(harness.timers.length, 1);
    assert.equal(harness.timers[0].delay, 30_000);
    assert.equal(harness.runtimeStates.at(-1)?.state, 'relogin_waiting');
    harness.keepalive.stopWxKeepAlive();
});

test('repeated kickout does not postpone existing pending relogin timer', () => {
    const harness = loadKeepAliveHarness({
        kickoutDelayByAccount: { 11: 5 },
    });
    harness.keepalive.notifyAccountOffline('11', 'kickout:1');
    const firstReloginAt = harness.runtimeStates.at(-1)?.reloginAt;
    harness.keepalive.notifyAccountOffline('11', 'kickout:2');
    assert.equal(harness.timers.length, 1);
    assert.equal(harness.runtimeStates.at(-1)?.reloginAt, firstReloginAt);
    harness.keepalive.stopWxKeepAlive();
});

test('临时授权拒绝按维护窗口退避，凭证吊销停止重登', async () => {
    for (const needsRescan of [false, true]) {
        const renewal = { ok: false, error: 'ManualAuth rejected: code=0 message=', needsRescan };
        const { keepalive, timers } = loadKeepAliveHarness({ renewal });
        keepalive.notifyAccountOffline('11', 'heartbeat_timeout');
        timers[0].fn();
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(timers.length, needsRescan ? 1 : 2);
        if (!needsRescan) assert.equal(timers[1].delay, 300000);
        keepalive.stopWxKeepAlive();
    }
});
