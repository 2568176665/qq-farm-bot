const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-farm-channel-health-'));
process.env.FARM_DATA_DIR = dataDir;
delete process.env.WX_SCAN_CHANNEL;

const { defaultChannel, getChannel, listChannels, nextHealthyChannel } = require('../dist/services/wx-login/channels/registry');
const { markChannelFailure, markChannelSuccess, channelHealth, isChannelRejection, resetChannelHealthCache } = require('../dist/services/wx-login/channel-health');
const { ChannelExchangeError } = require('../dist/services/wx-login/channels/types');
const { CookieJar } = require('../dist/services/wx-login/channels/http');
const { WxLoginService } = require('../dist/services/wx-login/service');
const { guidRegistrar } = require('../dist/services/wx-login/channels/appstore');

function clearHealthFile() {
    try { fs.rmSync(path.join(dataDir, 'wx-channel-health.json'), { force: true }); } catch {}
    resetChannelHealthCache();
}

test.beforeEach(clearHealthFile);
test.after(() => { try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {} });

test('渠道被微信拒绝后进入冷却：默认渠道跳过它，自动回退取下一个健康渠道', () => {
    assert.equal(defaultChannel(), 'appstore');
    markChannelFailure('appstore', 'HTTP 403 code=-107 msg=RC_NO_AUTH_ERR');

    const summary = listChannels();
    const appstore = summary.find(item => item.id === 'appstore');
    assert.equal(appstore.healthy, false);
    assert.match(appstore.unhealthy_reason, /403/);
    assert.ok(appstore.retry_at > Date.now());
    assert.equal(defaultChannel(), 'gameassist');
    assert.equal(getChannel().id, 'gameassist');
    assert.equal(nextHealthyChannel(['appstore', 'gameassist']), 'pcmgr');
    assert.equal(nextHealthyChannel(['appstore', 'gameassist', 'pcmgr', 'qbbrowser', 'ldplayer']), undefined);
});

test('冷却状态落盘且重启后仍生效，成功扫码后立即恢复', () => {
    markChannelFailure('appstore', 'HTTP 403 code=-107');
    const file = path.join(dataDir, 'wx-channel-health.json');
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.ok(saved.channels.appstore.until > Date.now());

    resetChannelHealthCache();
    assert.equal(defaultChannel(), 'gameassist', '重新加载磁盘状态后仍跳过应用宝');

    markChannelFailure('gameassist', 'HTTP 403');
    markChannelSuccess('gameassist');
    resetChannelHealthCache();
    assert.equal(defaultChannel(), 'gameassist', '失败渠道恢复后默认仍避开仍在冷却的应用宝');

    // 冷却期过后自动恢复。
    assert.equal(channelHealth('appstore', Date.now() + 31 * 60 * 1000).healthy, true);
    resetChannelHealthCache();
    assert.equal(defaultChannel(), 'appstore');
});

test('只有授权回调被微信拒绝才算渠道级失效', () => {
    assert.equal(isChannelRejection(new ChannelExchangeError('appstore', 'oauth_callback', 'HTTP 403 code=-107', -107)), true);
    assert.equal(isChannelRejection(new ChannelExchangeError('gameassist', 'oauth_callback', 'HTTP 403 msg=RC_NO_AUTH_ERR', null)), true);
    assert.equal(isChannelRejection(new ChannelExchangeError('qbbrowser', 'oauth_callback', 'WXAuth rejected', 40030)), false);
    assert.equal(isChannelRejection(new ChannelExchangeError('pcmgr', 'login_buffer', 'HTTP 403', null)), false);
    assert.equal(isChannelRejection(new Error('boom')), false);
});

test('service 确认失败时标记 channelRejected 供上层自动切换渠道', async () => {
    const originalFetch = globalThis.fetch;
    const originalRegistrar = guidRegistrar.current;
    guidRegistrar.current = async () => {};
    globalThis.fetch = async () => ({
        status: 403,
        headers: new Headers({ 'content-type': 'application/json' }),
        arrayBuffer: async () => Buffer.from(JSON.stringify({ code: -107, msg: 'RC_NO_AUTH_ERR' })),
    });
    try {
        const service = new WxLoginService();
        const session = {
            channel: 'appstore',
            state: 'a'.repeat(32),
            jar: new CookieJar(),
            uuid: 'uuid',
            oauthCode: 'oauth-code',
        };
        await assert.rejects(
            () => service.confirm(session),
            (error) => error.channelRejected === true && /微信授权被拒绝/.test(error.message),
        );
    }
    finally {
        globalThis.fetch = originalFetch;
        guidRegistrar.current = originalRegistrar;
    }
});
