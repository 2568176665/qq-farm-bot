const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

const {
    kickoutReasonLabel,
    describeKickoutReason,
    isServerMaintenanceKick,
    maintenanceReconnectDelayMs,
    isMaintenanceManualAuthReject,
} = require('../dist/utils/kickout-reason');
const { classifyProtocolError } = require('../dist/services/wx-login/recovery-policy');

function loadWxCredential(overrides = {}) {
    const filename = path.resolve(__dirname, '../dist/services/wx-credential.js');
    const realRequire = createRequire(filename);
    const sandbox = {
        require: name => (name in overrides ? overrides[name] : realRequire(name)),
        module: { exports: {} },
        exports: {},
        Buffer,
        process,
        console: { warn() {}, log() {}, error() {} },
        setTimeout,
        clearTimeout,
    };
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), sandbox, { filename });
    return sandbox.module.exports;
}

test('KickoutReason 0~11 中文映射与维护判定、退避窗口', () => {
    assert.equal(kickoutReasonLabel(4), '服务器维护中，请稍后再试');
    assert.equal(kickoutReasonLabel(10), '客户端版本过低，请升级');
    assert.equal(describeKickoutReason(4, '未知'), '服务器维护中，请稍后再试');
    assert.equal(describeKickoutReason(1, 'custom text'), 'custom text');
    assert.equal(isServerMaintenanceKick(3), true);
    assert.equal(isServerMaintenanceKick(4), true);
    assert.equal(isServerMaintenanceKick(5), true);
    assert.equal(isServerMaintenanceKick(1), false);
    assert.deepEqual(
        [1, 2, 3, 4].map(a => maintenanceReconnectDelayMs(a) / 60_000),
        [5, 10, 15, 15],
    );
    assert.equal(isMaintenanceManualAuthReject('ManualAuth rejected: code=0 message='), true);
    assert.equal(isMaintenanceManualAuthReject('ManualAuth rejected: code=0 message=; detail'), true);
    assert.equal(isMaintenanceManualAuthReject('ManualAuth rejected: code=-10 message=ticket expired'), false);
});

test('凭据错误分类读取结构化 wxCode/wxStage 并区分 -101 发生阶段', () => {
    const lb101 = classifyProtocolError({ wxStage: 'login_buffer', wxCode: -101, message: '登录缓冲被拒绝' });
    assert.equal(lb101.code, -101);
    assert.equal(lb101.needsRescan, false);
    assert.equal(lb101.retryable, true);

    const rt101 = classifyProtocolError({ wxStage: 'refresh_token', wxCode: -101, message: 'credential response rejected' });
    assert.equal(rt101.needsRescan, true);
    assert.equal(rt101.definitive, true);

    const msg101 = classifyProtocolError(new Error('credential response rejected (code=-101)'));
    assert.equal(msg101.needsRescan, true);

    const m0 = classifyProtocolError(new Error('ManualAuth rejected: code=0 message='));
    assert.equal(m0.needsRescan, false);
    assert.equal(m0.retryable, true);
});

test('login_buffer 阶段连续 3 次 -101 才升级为需要重新扫码，成功续期清零', async () => {
    const saved = [];
    let failMode = 'lb101';
    const account = {
        id: 'wx-acc-1',
        name: '测试号',
        platform: 'wx',
        wxid: 'openid-1',
        refreshtoken: 'rt-old',
        accesstoken: 'at-old',
        loginBuffer: 'lb-old',
        expires_at: Date.now() + 3600_000,
    };
    const wxLoginMock = {
        async refreshLoginBuffer() {
            if (failMode === 'lb101') {
                throw Object.assign(new Error('login_buffer failed'), {
                    wxStage: 'login_buffer',
                    wxCode: -101,
                    rotated: {
                        refreshtoken: 'rt-rot', accesstoken: 'at-rot', loginBuffer: 'lb-rot',
                        expires_in: 7200, expires_at: Date.now() + 7200_000,
                        refreshedAt: Date.now(), providerData: null,
                    },
                });
            }
            return {
                openid: 'openid-1', refreshtoken: 'rt-new', accesstoken: 'at-new', loginBuffer: 'lb-new',
                expires_in: 7200, expires_at: Date.now() + 7200_000,
                refreshedAt: Date.now(), providerData: null,
            };
        },
        async issueCode() {
            return 'game-code-1';
        },
    };
    const mod = loadWxCredential({
        '../models/store': {
            getAccounts: () => ({ accounts: [account] }),
            addOrUpdateAccount: patch => { saved.push(patch); Object.assign(account, patch); },
        },
        './wx-login/service': { WxLoginService: function () { return wxLoginMock; } },
        './wx-login/channels/registry': { listChannels: () => [] },
    });
    mod.resetLoginBuffer101CountsForTest();

    const r1 = await mod.refreshAccountCredential('wx-acc-1');
    const r2 = await mod.refreshAccountCredential('wx-acc-1');
    assert.equal(r1.needsRescan, false);
    assert.equal(r2.needsRescan, false);
    assert.equal(account.wxCredentialNeedsRescan, undefined);

    const r3 = await mod.refreshAccountCredential('wx-acc-1');
    assert.equal(r3.needsRescan, true);
    assert.equal(account.wxCredentialNeedsRescan, true);

    failMode = 'ok';
    const r4 = await mod.refreshAccountCredential('wx-acc-1');
    assert.equal(r4.ok, true);
    assert.equal(account.wxCredentialNeedsRescan, false);
});

test('维护期 ManualAuth code=0 空 message 不触发 OAuth token 滚动重试', async () => {
    let refreshCalled = 0;
    const account = {
        id: 'wx-acc-m', name: '维护号', platform: 'wx', wxid: 'openid-m',
        refreshtoken: 'rt-1', accesstoken: 'at-1', loginBuffer: 'lb-1',
        expires_at: Date.now() + 3600_000,
    };
    const mod = loadWxCredential({
        '../models/store': {
            getAccounts: () => ({ accounts: [account] }),
            addOrUpdateAccount: patch => { Object.assign(account, patch); },
        },
        './wx-login/service': {
            WxLoginService: function () {
                return {
                    async issueCode() { throw new Error('ManualAuth rejected: code=0 message='); },
                    async refreshLoginBuffer() { refreshCalled += 1; return {}; },
                };
            },
        },
        './wx-login/channels/registry': { listChannels: () => [] },
    });
    const res = await mod.ensureFreshGameCode('wx-acc-m');
    assert.equal(refreshCalled, 0);
    assert.equal(res.needsRescan, false);
    assert.equal(res.ok, false);
});
