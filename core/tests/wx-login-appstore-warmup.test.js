const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.WX_DEVICE_IDENTITY_FILE = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), 'wx-identity-warmup-')), 'device-identity.json');

const { WxLoginService } = require('../dist/services/wx-login/service');
const { CookieJar } = require('../dist/services/wx-login/channels/http');
const { guidRegistrar } = require('../dist/services/wx-login/channels/appstore');

function reply(body, setCookies = [], status = 200) {
    return {
        status,
        headers: {
            get: (name) => (String(name).toLowerCase() === 'set-cookie' ? (setCookies[0] || null) : null),
            getSetCookie: () => setCookies,
        },
        arrayBuffer: async () => Buffer.from(body),
    };
}

function makeLoginBuffer(hostAppId = 'wxd44977328b36e647') {
    const id = Buffer.from(hostAppId, 'utf8');
    return Buffer.concat([Buffer.from([0x1a, id.length]), id]).toString('base64');
}

test('应用宝 confirm 先预热回调主机，再激活 guid 并立即发起回调', async () => {
    const originalFetch = global.fetch;
    const originalRegistrar = guidRegistrar.current;
    const guid = 'b'.repeat(32);
    const events = [];

    guidRegistrar.current = async (value) => {
        events.push(`register:${value}`);
        return { release: () => events.push('release') };
    };

    const responses = {
        buffer: JSON.stringify({ code: 0, ext_info: { list_s: { login_buffer: { value: [makeLoginBuffer()] } } } }),
        userInfo: JSON.stringify({ code: 0, nick_name: 'nick' }),
    };

    global.fetch = async (url) => {
        const pathname = new URL(String(url)).pathname;
        events.push(`fetch:${pathname}`);
        if (pathname === '/') return reply('', ['warmup_leak=1; Path=/'], 200);
        if (pathname === '/pc_yyb/pcyyb_oauth') {
            return reply('{"code":0}', [
                'openid=openid-v; Path=/; Domain=.qq.com',
                'accesstoken=access-v; Path=/; Domain=.qq.com',
                'refreshtoken=refresh-v; Path=/; Domain=.qq.com',
            ], 302);
        }
        if (pathname === '/pc_yyb_auth/pcyyb_get_wx_login_buffer_auth') return reply(responses.buffer);
        return reply(responses.userInfo);
    };

    try {
        const jar = new CookieJar();
        const session = { channel: 'appstore', state: guid, jar, uuid: 'uuid', oauthCode: 'oauth-code' };
        await new WxLoginService().confirm(session);
        assert.equal(events[3], 'release');
        assert.deepEqual(events.slice(0, 3), ['fetch:/', `register:${guid}`, 'fetch:/pc_yyb/pcyyb_oauth']);
        assert.equal(jar.get('yybadaccess.3g.qq.com', 'warmup_leak'), undefined, '预热响应 cookie 不能污染扫码会话');
    } finally {
        global.fetch = originalFetch;
        guidRegistrar.current = originalRegistrar;
    }
});

test('应用宝回调遇 403 时重新预热连接与激活 guid 并重试一次', async () => {
    const originalFetch = global.fetch;
    const originalRegistrar = guidRegistrar.current;
    const guid = 'c'.repeat(32);
    let warmups = 0;
    let registrations = 0;
    let callbackRounds = 0;

    guidRegistrar.current = async () => { registrations++; };

    global.fetch = async (url) => {
        const pathname = new URL(String(url)).pathname;
        if (pathname === '/') {
            warmups++;
            // 第二次预热即使失败也不应阻断重试
            if (warmups === 2) throw new Error('warmup transient error');
            return reply('', [], 200);
        }
        if (pathname === '/pc_yyb/pcyyb_oauth') {
            // 第一轮 probeCallback 的 5 种尝试均返回 403，第二轮首次尝试即成功
            if (registrations === 1) {
                callbackRounds++;
                return reply(JSON.stringify({ code: -107, msg: 'RC_NO_AUTH_ERR' }), [], 403);
            }
            return reply('{"code":0}', [
                'openid=openid-v; Path=/; Domain=.qq.com',
                'accesstoken=access-v; Path=/; Domain=.qq.com',
            ], 302);
        }
        if (pathname === '/pc_yyb_auth/pcyyb_get_wx_login_buffer_auth') {
            return reply(JSON.stringify({ code: 0, ext_info: { list_s: { login_buffer: { value: [makeLoginBuffer()] } } } }));
        }
        return reply(JSON.stringify({ code: 0, nick_name: 'nick' }));
    };

    try {
        const session = { channel: 'appstore', state: guid, jar: new CookieJar(), uuid: 'uuid', oauthCode: 'oauth-code' };
        await new WxLoginService().confirm(session);
        assert.equal(warmups, 2, '403 重试前需要再次预热连接');
        assert.equal(registrations, 2, '403 重试前需要重新激活 guid');
        assert.ok(callbackRounds >= 1);
    } finally {
        global.fetch = originalFetch;
        guidRegistrar.current = originalRegistrar;
    }
});

test('应用宝回调非 403 错误不触发第二轮预热与激活重试', async () => {
    const originalFetch = global.fetch;
    const originalRegistrar = guidRegistrar.current;
    let warmups = 0;
    let registrations = 0;

    guidRegistrar.current = async () => { registrations++; };
    global.fetch = async (url) => {
        if (new URL(String(url)).pathname === '/') {
            warmups++;
            return reply('', [], 200);
        }
        return reply(JSON.stringify({ code: -500, msg: 'SERVER_ERR' }), [], 500);
    };

    try {
        const session = { channel: 'appstore', state: 'd'.repeat(32), jar: new CookieJar(), uuid: 'uuid', oauthCode: 'oauth-code' };
        await assert.rejects(() => new WxLoginService().confirm(session), /HTTP 500/);
        assert.equal(warmups, 1);
        assert.equal(registrations, 1);
    } finally {
        global.fetch = originalFetch;
        guidRegistrar.current = originalRegistrar;
    }
});
