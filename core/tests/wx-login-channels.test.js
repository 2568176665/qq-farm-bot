const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// 设备身份会落盘；测试用临时文件，不读写真实的 core/data。
process.env.WX_DEVICE_IDENTITY_FILE = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), 'wx-identity-')), 'device-identity.json');

const { getChannel, listChannels, defaultChannel, CHANNELS, isChannelAvailable } = require('../dist/services/wx-login/channels/registry');
const { CookieJar } = require('../dist/services/wx-login/channels/http');
const { loginBufferHostAppId } = require('../dist/services/wx-login/channels/types');
const { newAppStoreGuid, newQimei36, YYB_CLIENT_UA, YYB_QR_REFERER, WEIXIN_REFERER } = require('../dist/services/wx-login/channels/appstore');
const { SYZS_CLIENT_UA } = require('../dist/services/wx-login/channels/gameassist');
const {
    getAppstoreDeviceCookies,
    getDeviceGuid,
    getDeviceIdentity,
    getGameassistDeviceCookies,
    resetDeviceIdentityCache,
} = require('../dist/services/wx-login/channels/device-identity');
const { encodeClientFrame, parseWsUrl, wsSendOnce } = require('../dist/services/wx-login/channels/ws');
const net = require('node:net');
const { ChannelExchangeError } = require('../dist/services/wx-login/channels/types');
const { WxLoginService, describeChannelError } = require('../dist/services/wx-login/service');

/** 构造 loginBuffer：base64(protobuf)，field 3 是宿主 AppID。 */
function pbBytes(field, value) {
    const buf = Buffer.isBuffer(value) ? value : Buffer.from(String(value), 'utf8');
    return Buffer.concat([Buffer.from([(field << 3) | 2, buf.length]), buf]);
}

function makeLoginBuffer(hostAppId, ticket = 'ticket') {
    return Buffer.concat([
        pbBytes(1, Buffer.from(ticket)),
        pbBytes(2, Buffer.alloc(6, 0x22)),
        pbBytes(3, hostAppId),
    ]).toString('base64');
}

function response(body, setCookies = [], status = 200) {
    return {
        status,
        headers: {
            get: (name) => (String(name).toLowerCase() === 'set-cookie' ? (setCookies[0] || null) : null),
            getSetCookie: () => setCookies,
        },
        arrayBuffer: async () => Buffer.from(body),
    };
}

function withFetch(impl, task) {
    const original = globalThis.fetch;
    globalThis.fetch = impl;
    return Promise.resolve(task()).finally(() => { globalThis.fetch = original; });
}

test('渠道注册表：电脑管家(默认) → QQ 浏览器 → 雷电 → 应用宝 → 手游助手 → 应用宝2', () => {
    assert.deepEqual(listChannels().map(item => item.id), ['pcmgr', 'qbbrowser', 'ldplayer', 'appstore', 'gameassist', 'appstore2']);
    assert.equal(defaultChannel(), 'pcmgr');
    assert.equal(getChannel().id, 'pcmgr');
    assert.equal(getChannel('ldplayer').canRefresh, false);
    assert.equal(getChannel('gameassist').canRefresh, true);
    assert.equal(getChannel('appstore').canRefresh, true);
    assert.equal(getChannel('pcmgr').canRefresh, true);
    assert.equal(getChannel('qbbrowser').canRefresh, true);
    assert.deepEqual(
        Object.fromEntries(listChannels().map(item => [item.id, item.available])),
        { gameassist: true, ldplayer: true, appstore: true, appstore2: true, pcmgr: true, qbbrowser: true },
    );
    assert.equal(isChannelAvailable('pcmgr'), true);
    assert.equal(isChannelAvailable('qbbrowser'), true);
    assert.equal(isChannelAvailable('gameassist'), true);
    assert.equal(isChannelAvailable('ldplayer'), true);
    assert.equal(isChannelAvailable('appstore'), true);
    assert.equal(isChannelAvailable('unknown'), false);
    // 显式传未知渠道回落默认，避免旧账号/脏参数把扫码打挂。
    assert.equal(getChannel('unknown').id, 'pcmgr');
    assert.equal(CHANNELS.gameassist.label, '腾讯手游助手');
    assert.equal(CHANNELS.ldplayer.label, '雷电模拟器');
    assert.equal(CHANNELS.appstore.label, '应用宝');
    assert.equal(CHANNELS.pcmgr.label, '电脑管家');
    assert.equal(CHANNELS.qbbrowser.label, 'QQ 浏览器');
});

test('渠道列表带齐前端下拉所需的展示字段', () => {
    for (const item of listChannels()) {
        assert.equal(typeof item.label, 'string');
        assert.equal(typeof item.description, 'string');
        assert.equal(typeof item.can_refresh, 'boolean');
        assert.equal(typeof item.host_app_id, 'string');
        assert.equal(typeof item.available, 'boolean');
    }
});

test('各渠道 OAuth 参数符合渠道要求', () => {
    const gameassist = getChannel('gameassist').buildOAuth();
    const url = new URL(gameassist.url);
    assert.equal(url.searchParams.get('appid'), 'wxef99873dbfab493c');
    assert.match(url.searchParams.get('scope'), /snsapi_runtime_pcsdk/);
    assert.match(gameassist.state, /^\d+\.\d{14}$/, '手游助手 state 必须是官方数字浮点串');
    assert.match(url.searchParams.get('redirect_uri'), /syzslogin\/syzs_oauth/);
    assert.equal(gameassist.headers['User-Agent'], SYZS_CLIENT_UA);
    assert.match(SYZS_CLIENT_UA, /SYZSAppClient\/6\.10\.7710\.597/);
    assert.equal(gameassist.headers['Referer'], 'https://pcnew.syzs.qq.com/');
    assert.equal(gameassist.cookies.guid, getDeviceGuid(), '二维码/轮询/回调需带设备 guid Cookie');
    assert.equal(gameassist.cookies.appid, 'wxef99873dbfab493c');
    assert.equal(gameassist.cookies.androws_version, '6.10.7710.597');
    assert.deepEqual(gameassist.cookies, getGameassistDeviceCookies());

    const ldplayer = new URL(getChannel('ldplayer').buildOAuth().url);
    assert.equal(ldplayer.searchParams.get('appid'), 'wx56135c126042c9e7');
    assert.match(ldplayer.searchParams.get('redirect_uri'), /ldmnq\.com/);
    assert.match(ldplayer.searchParams.get('scope'), /snsapi_runtime_pcsdk/);

    const pcmgr = getChannel('pcmgr').buildOAuth();
    const pcmgrUrl = new URL(pcmgr.url);
    assert.equal(pcmgrUrl.searchParams.get('appid'), 'wx5cd60c5d4817a188');
    assert.equal(pcmgr.state, '233', '电脑管家 state 固定 233');
    assert.equal(pcmgrUrl.searchParams.get('redirect_uri'), 'https://security.guanjia.qq.com/login');
    assert.match(pcmgrUrl.searchParams.get('scope'), /snsapi_runtime_pcsdk/);
    assert.match(pcmgr.data.clientGuid, /^[0-9a-f]{32}$/, '每次扫码生成独立 clientGuid');

    const qb = getChannel('qbbrowser').buildOAuth();
    const qbUrl = new URL(qb.url);
    assert.equal(qbUrl.searchParams.get('appid'), 'wx0dbc1ae97f156c38');
    assert.equal(qbUrl.searchParams.get('redirect_uri'), 'https://go.browser.qq.com/wx-login.html');
    assert.match(qb.state, /^[0-9a-f]{32}$/);
    assert.match(qbUrl.searchParams.get('scope'), /snsapi_runtime_pcsdk/);
    assert.equal(qbUrl.searchParams.get('fast_login'), null, '电脑管家/QQ 浏览器都不带 fast_login');
});

test('应用宝：OAuth state 为设备 guid，并带整套设备 Cookie', async () => {
    const spec = await getChannel('appstore').buildOAuth();
    const url = new URL(spec.url);
    assert.match(url.hostname, /open\.weixin\.qq\.com$/);
    assert.equal(url.searchParams.get('appid'), 'wxd44977328b36e647');
    assert.match(url.searchParams.get('redirect_uri'), /pcyyb_oauth/);
    assert.equal(url.searchParams.get('state'), getDeviceGuid(), '应用宝扫码 state 必须等于设备 guid');
    assert.equal(spec.state, getDeviceGuid());
    assert.equal(url.searchParams.get('fast_login'), '1');
    assert.equal(url.searchParams.get('self_redirect'), 'true');
    assert.match(url.searchParams.get('href'), /^data:text\/css;base64,/, '二维码页需带官方内嵌样式');
    assert.equal(spec.headers['User-Agent'], YYB_CLIENT_UA);
    assert.equal(spec.headers['Referer'], YYB_QR_REFERER);
    assert.deepEqual(spec.cookies, getAppstoreDeviceCookies(), '需携带客户端 qq.com 设备身份 Cookie');
    assert.equal(spec.cookies.guid, spec.state, 'Cookie guid 必须与 state 一致');
    assert.match(spec.cookies.qimei36, /^[0-9a-f]{36}$/, 'qimei36 为本机随机生成的指纹字段');
    assert.equal(spec.cookies.appid, 'wxd44977328b36e647');
});

test('Cookie 罐按域隔离，父域 cookie 可被子域读取', () => {
    const jar = new CookieJar();
    const headers = {
        get: () => 'openid=oid; Path=/; Domain=.qq.com',
        getSetCookie: () => ['openid=oid; Path=/; Domain=.qq.com', 'scoped=value; Path=/'],
    };
    jar.absorb('https://yybadaccess.3g.qq.com/any', headers);
    assert.equal(jar.get('yybadaccess.3g.qq.com', 'openid'), 'oid');
    assert.equal(jar.get('other.qq.com', 'openid'), 'oid');
    assert.equal(jar.get('example.com', 'openid'), undefined);
    assert.equal(jar.get('yybadaccess.3g.qq.com', 'scoped'), 'value');
    assert.equal(jar.get('other.qq.com', 'scoped'), undefined);
    // clone 供回调多形态探测使用：每次尝试独立，不污染会话 Cookie 罐。
    const copy = jar.clone();
    copy.set('qq.com', 'openid', 'changed', 'qq.com');
    assert.equal(copy.get('yybadaccess.3g.qq.com', 'openid'), 'changed');
    assert.equal(jar.get('yybadaccess.3g.qq.com', 'openid'), 'oid');
});

test('loginBuffer 宿主 AppID 解析可用于渠道间防串用', () => {
    assert.equal(loginBufferHostAppId(makeLoginBuffer('wx56135c126042c9e7')), 'wx56135c126042c9e7');
    assert.equal(loginBufferHostAppId(makeLoginBuffer('wxd44977328b36e647')), 'wxd44977328b36e647');
    assert.equal(loginBufferHostAppId(''), '');
    assert.equal(loginBufferHostAppId('not-base64-protobuf'), '');
});

test('雷电模拟器：换票据直接产出 loginBuffer，无刷新能力', async () => {
    const buffer = makeLoginBuffer('wx56135c126042c9e7');
    await withFetch(
        async () => response(JSON.stringify({ code: 200, data: buffer })),
        async () => {
            const credential = await getChannel('ldplayer').exchange('code-value', { jar: new CookieJar(), state: 's' });
            assert.equal(credential.loginBuffer, buffer);
            assert.equal(credential.provider, 'ldplayer');
            assert.equal(credential.hostAppId, 'wx56135c126042c9e7');
            assert.equal(credential.refreshToken, '');
            assert.match(credential.openid, /^ld:[0-9a-f]{16}$/);
            assert.equal(getChannel('ldplayer').refresh, undefined);
        },
    );
});

test('雷电模拟器：票据宿主不一致时拒绝，业务码非 200 时拒绝', async () => {
    await withFetch(
        async () => response(JSON.stringify({ code: 200, data: makeLoginBuffer('wxd44977328b36e647') })),
        async () => assert.rejects(
            () => getChannel('ldplayer').exchange('c', { jar: new CookieJar(), state: 's' }),
            /unexpected host app id/,
        ),
    );
    await withFetch(
        async () => response(JSON.stringify({ code: 403, data: '' })),
        async () => assert.rejects(
            () => getChannel('ldplayer').exchange('c', { jar: new CookieJar(), state: 's' }),
            /credential response rejected/,
        ),
    );
});

test('腾讯手游助手：回调 JSON 解析并走 syzslogin_auth 取票据接口', async () => {
    const buffer = makeLoginBuffer('wxd44977328b36e647');
    const calls = [];
    await withFetch(
        async (url, init = {}) => {
            calls.push({ url: String(url), init });
            if (String(url).includes('syzs_oauth')) {
                return response(JSON.stringify({
                    openId: 'openid-syzs',
                    accessToken: 'access-syzs',
                    refreshToken: 'refresh-syzs',
                    scope: 'snsapi_login,snsapi_runtime_pcsdk',
                    login_type: 'wx',
                    expireTime: Math.floor(Date.now() / 1000) + 3600,
                }), [], 302);
            }
            return response(JSON.stringify({ code: 0, ext_info: { list_s: { login_buffer: { value: [buffer] } } } }));
        },
        async () => {
            const credential = await getChannel('gameassist').exchange('wx-code', { jar: new CookieJar(), state: '123' });
            assert.equal(credential.openid, 'openid-syzs');
            assert.equal(credential.refreshToken, 'refresh-syzs');
            assert.equal(credential.hostAppId, 'wxd44977328b36e647');
            assert.equal(credential.provider, 'gameassist');
            assert.ok(credential.expiresIn > 3000 && credential.expiresIn <= 3600);
            assert.equal(calls.length, 2, '302 回调不能被跟随到落地页');
            // 手游助手换票走独立的 v3 端点与 syzslogin_auth 业务，user_type=1。
            const bufferCall = calls[1];
            assert.match(bufferCall.url, /\/v3\/syzs_get_wx_login_buffer_auth/);
            const headers = bufferCall.init.headers;
            assert.equal(headers.get('Ual-Access-Businessid'), 'syzslogin_auth');
            assert.deepEqual(JSON.parse(String(bufferCall.init.body)).extInfo.listI.user_type.value, [1]);
            const signature = crypto.createHash('md5')
                .update(`${String(bufferCall.init.body)}${headers.get('Ual-Access-Timestamp')}b33c215aeed11ecafdd81f1aaafee732${headers.get('Ual-Access-Nonce')}`)
                .digest('hex');
            assert.equal(headers.get('Ual-Access-Signature'), signature);
            // 回调里的小写 wx 要归一化为网关要求的大写 WX。
            assert.equal(credential.loginType, 'WX');
            const callbackHeaders = calls[0].init.headers;
            assert.equal(callbackHeaders.get('User-Agent'), SYZS_CLIENT_UA);
            assert.equal(callbackHeaders.get('Referer'), 'https://open.weixin.qq.com/');
        },
    );
});

test('腾讯手游助手：回调只带短 scope 时不提前拒，由换票网关裁决并回报实际 scope', async () => {
    const calls = [];
    await withFetch(
        async (url) => {
            calls.push(String(url));
            if (String(url).includes('syzs_oauth'))
                return response(JSON.stringify({ openId: 'o', accessToken: 'a', scope: 'snsapi_login' }));
            return response(JSON.stringify({ code: 10002, msg: 'RC_NO_AUTH_ERR' }));
        },
        async () => assert.rejects(
            () => getChannel('gameassist').exchange('c', { jar: new CookieJar(), state: '1' }),
            /granted scope: snsapi_login/,
        ),
    );
    assert.ok(calls.some(url => url.includes('/v3/syzs_get_wx_login_buffer_auth')));
});

test('腾讯手游助手：回调 403 把网关业务码带进错误，不再只剩 HTTP 403', async () => {
    await withFetch(
        async () => response(JSON.stringify({ code: -107, msg: 'RC_NO_AUTH_ERR' }), [], 403),
        async () => assert.rejects(
            () => getChannel('gameassist').exchange('c', { jar: new CookieJar(), state: '1' }),
            /HTTP 403 code=-107 msg=RC_NO_AUTH_ERR/,
        ),
    );
});

test('service：应用宝扫码会话注入设备 Cookie（state=设备 guid），雷电不能走自动连回', async () => {
    const service = new WxLoginService();
    const originalFetch = global.fetch;
    const calls = [];
    // 二维码页 + 二维码图片。
    global.fetch = async (url, init = {}) => {
        calls.push({ url: String(url), init });
        if (String(url).includes('open.weixin.qq.com')) {
            return response('<img src="https://open.weixin.qq.com/connect/qrcode/uuid-value">', [], 200);
        }
        return response(Buffer.from([0x89, 0x50]), [], 200);
    };
    try {
        const value = await service.createQrSession('appstore');
        const session = value.session;
        assert.equal(session.channel, 'appstore');
        assert.equal(session.state, getDeviceGuid(), '应用宝扫码会话 state 必须是设备 guid');
        // 扫码页携带整套设备 Cookie 与官方 UA，否则回调侧会认为会话身份不一致。
        const pageCall = calls.find((call) => call.url.includes('/connect/qrconnect'));
        const cookieHeader = pageCall.init.headers.get('Cookie') || '';
        assert.match(cookieHeader, new RegExp(`guid=${getDeviceGuid()}`), '二维码页需带设备 guid Cookie');
        assert.match(cookieHeader, /qimei36=/, '二维码页需带 qimei 设备指纹 Cookie');
        assert.match(cookieHeader, /appid=wxd44977328b36e647/);
        assert.equal(pageCall.init.headers.get('User-Agent'), YYB_CLIENT_UA);
        assert.equal(session.jar.get('yybadaccess.3g.qq.com', 'guid'), getDeviceGuid());
    }
    finally {
        global.fetch = originalFetch;
    }
    await assert.rejects(() => service.refreshOAuthToken({
        openid: 'o', refreshtoken: 'r', accesstoken: 'a', provider: 'ldplayer',
    }), /一次性票据/);
});

test('guid 注册与 state 校验失败转成可操作的中文提示', () => {
    const channel = getChannel('appstore');
    const timedOut = new ChannelExchangeError('appstore', 'guid_register', 'WeChat client GUID registration timed out');
    assert.match(describeChannelError(channel, timedOut), /guid 激活超时/);
    const noPong = new ChannelExchangeError('appstore', 'guid_register', 'WeChat client GUID registration did not receive pong');
    assert.match(describeChannelError(channel, noPong), /guid 激活未收到网关应答/);
    const rejected = new ChannelExchangeError('appstore', 'oauth_callback', 'HTTP 403 code=-107', -107);
    assert.match(describeChannelError(channel, rejected), /微信授权被拒绝（-107）.*wx-import-identity\.cjs/);
    const badState = new ChannelExchangeError('appstore', 'oauth_callback', 'WeChat authorization state is invalid');
    assert.match(describeChannelError(channel, badState), /状态校验失败，请重新打开二维码/);
});

test('WebSocket 帧编码与 URL 解析', () => {
    // PING 控制帧：FIN|opcode=0x89，掩码位 + 负载长度，负载已按 RFC 6455 掩码。
    const frame = encodeClientFrame(0x9, Buffer.from('{"guid":"ab"}'));
    assert.equal(frame[0], 0x89);
    assert.equal(frame[1] & 0x80, 0x80, '客户端帧必须带掩码');
    assert.equal(frame[1] & 0x7f, 13);
    assert.equal(frame.length, 2 + 4 + 13);
    // 长负载走 16 位长度扩展。
    const long = encodeClientFrame(0x9, Buffer.alloc(300));
    assert.equal(long[1] & 0x7f, 126);
    assert.equal(long.readUInt16BE(2), 300);
    // URL 解析。subscribe 的 wss 主机是 yybadaccessuse（与 HTTP 的 yybadaccess 不同域）。
    const parsed = parseWsUrl('wss://yybadaccessuse.3g.qq.com/pcyyb/subscribe');
    assert.deepEqual(parsed, { host: 'yybadaccessuse.3g.qq.com', port: 443, path: '/pcyyb/subscribe', tls: true });
    assert.throws(() => parseWsUrl('http://example.com'), /unsupported WebSocket scheme/);
});

test('wsSendOnce：握手后发出一帧 TEXT 即可，不需要网关回包', async () => {
    const received = [];
    const server = net.createServer((socket) => {
        let buffer = Buffer.alloc(0);
        let upgraded = false;
        socket.on('data', (chunk) => {
            buffer = Buffer.concat([buffer, chunk]);
            if (!upgraded) {
                const end = buffer.indexOf('\r\n\r\n');
                if (end < 0) return;
                const key = /Sec-WebSocket-Key: (.+)\r\n/i.exec(buffer.subarray(0, end).toString('utf8'))[1].trim();
                socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${crypto.createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')}\r\n\r\n`);
                buffer = buffer.subarray(end + 4);
                upgraded = true;
            }
            if (buffer.length >= 2) {
                received.push(Buffer.from(buffer));
                socket.destroy();
            }
        });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    try {
        const started = Date.now();
        await wsSendOnce(`ws://127.0.0.1:${port}/pcyyb/subscribe`, 0x1, Buffer.from('{"guid":"ab","type":2}'), 3000);
        assert.ok(Date.now() - started < 2000, '发出即返回，不等回包');
        for (let i = 0; i < 50 && received.length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 10));
        assert.equal(received.length, 1);
        const frame = received[0];
        assert.equal(frame[0], 0x81, '必须是 TEXT 帧，不能用 PING');
        const length = frame[1] & 0x7f;
        const mask = frame.subarray(2, 6);
        const payload = Buffer.from(frame.subarray(6, 6 + length));
        for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
        assert.equal(payload.toString('utf8'), '{"guid":"ab","type":2}');
    }
    finally {
        await new Promise((resolve) => server.close(resolve));
    }
});

test('应用宝 guid 与常量形态', () => {
    assert.match(newAppStoreGuid(), /^[0-9a-f]{12}4[0-9a-f]{3}[89ab][0-9a-f]{15}$/);
    assert.notEqual(newAppStoreGuid(), newAppStoreGuid(), '每次扫码用新 guid');
    assert.match(newQimei36(), /^[0-9a-f]{36}$/);
    assert.notEqual(newQimei36(), newQimei36(), '每次扫码用新 qimei36');
    // 网关校验完整官方 UA：CefView 外壳 + YYBAppClient 客户端标识。
    assert.match(YYB_CLIENT_UA, /^Mozilla\/5\.0 .*CefView\/1\.0 .*YYBAppClient\/5\.10\.8100\.6910 Safari\/537\.36$/);
    assert.equal(WEIXIN_REFERER, 'https://open.weixin.qq.com/');
});

test('service：历史账号（无 provider）按应用宝端点续期，手游助手走 syzs', async () => {
    const service = new WxLoginService();
    const calls = [];
    await withFetch(
        async (url, init = {}) => {
            calls.push({ url: String(url), init });
            return response(JSON.stringify({
                code: 0,
                user_info: { access_token: 'new-access', refresh_token: 'new-refresh', expires_in: 7200 },
            }));
        },
        async () => {
            const legacy = await service.refreshOAuthToken({ openid: 'o', refreshtoken: 'r', accesstoken: 'a' });
            assert.equal(legacy.accesstoken, 'new-access');
            assert.equal(legacy.refreshtoken, 'new-refresh');
            assert.match(calls[0].url, /pcyyb_refresh_token_auth/);

            calls.length = 0;
            const current = await service.refreshOAuthToken({ openid: 'o', refreshtoken: 'r', accesstoken: 'a', provider: 'gameassist' });
            assert.equal(current.accesstoken, 'new-access');
            assert.match(calls[0].url, /syzs_refresh_token/);
            // syzs 侧用业务号本作签名口令。
            const headers = calls[0].init.headers;
            const signature = crypto.createHash('md5')
                .update(`${String(calls[0].init.body)}${headers.get('Ual-Access-Timestamp')}syzslogin${headers.get('Ual-Access-Nonce')}`)
                .digest('hex');
            assert.equal(headers.get('Ual-Access-Signature'), signature);
        },
    );
});

// ---- QQ 浏览器 / 电脑管家 -------------------------------------------------

function varintBytes(value) {
    let n = BigInt(value);
    const out = [];
    do {
        let byte = Number(n & 0x7fn);
        n >>= 7n;
        if (n > 0n) byte |= 0x80;
        out.push(byte);
    } while (n > 0n);
    return Buffer.from(out);
}
function fieldInt(field, value) {
    return Buffer.concat([varintBytes((field << 3) | 0), varintBytes(value)]);
}
function fieldBuf(field, value) {
    const body = Buffer.isBuffer(value) ? value : Buffer.from(String(value), 'utf8');
    return Buffer.concat([varintBytes((field << 3) | 2), varintBytes(body.length), body]);
}
function pbProxyReply(method, body) {
    const packet = Buffer.concat([
        fieldInt(1, 100),
        fieldBuf(2, 'trpc.mtt.wx_auth.wx_auth'),
        fieldBuf(3, method),
        fieldBuf(4, body),
        fieldInt(5, 0),
        fieldInt(7, 0),
    ]);
    const framed = Buffer.alloc(4 + packet.length);
    framed.writeUInt32BE(framed.length, 0);
    packet.copy(framed, 4);
    return framed;
}
function qbAuthBody({ code = 0, openid = 'openid-qb', refresh = 'refresh-qb', access = 'access-qb', expire = 2592000, unionid = 'union-qb' } = {}) {
    const header = Buffer.concat([fieldInt(1, code), fieldBuf(2, code === 0 ? '' : 'token invalid')]);
    return Buffer.concat([
        fieldBuf(1, header),
        fieldBuf(2, openid),
        fieldBuf(3, refresh),
        fieldBuf(4, access),
        fieldInt(5, expire),
        fieldBuf(7, unionid),
    ]);
}

test('QQ 浏览器：PBProxy WXAuth 换 token，再取 loginBuffer', async () => {
    const calls = [];
    await withFetch(
        async (url, init = {}) => {
            calls.push({ url: String(url), init });
            if (String(url).includes('pbprxpc.qq.com')) {
                const raw = Buffer.from(init.body);
                assert.equal(raw.readUInt32BE(0), raw.length, 'PBProxy 帧带 4 字节大端长度');
                return response(pbProxyReply('WXAuth', qbAuthBody()));
            }
            return response(JSON.stringify({ login_buffer: makeLoginBuffer('wx0dbc1ae97f156c38') }));
        },
        async () => {
            const credential = await getChannel('qbbrowser').exchange('qb-code', { jar: new CookieJar(), state: 's' });
            assert.equal(credential.provider, 'qbbrowser');
            assert.equal(credential.openid, 'openid-qb');
            assert.equal(credential.accessToken, 'access-qb');
            assert.equal(credential.refreshToken, 'refresh-qb');
            assert.equal(credential.unionid, 'union-qb');
            assert.equal(credential.expiresIn, 2592000);
            assert.equal(credential.hostAppId, 'wx0dbc1ae97f156c38');
            assert.equal(calls.length, 2);
            assert.equal(calls[0].init.headers.get('pb'), '1');
            assert.equal(calls[0].init.headers.get('is_auth'), '1');
            assert.match(calls[1].url, /GetWxLoginBuffer/);
            assert.deepEqual(JSON.parse(String(calls[1].init.body)), { access_token: 'access-qb', appid: 'wx0dbc1ae97f156c38' });
        },
    );
});

test('QQ 浏览器：授权码被拒时带回业务码；刷新走 RefreshToken 并换新票据', async () => {
    await withFetch(
        async () => response(pbProxyReply('WXAuth', qbAuthBody({ code: 40030, openid: '', refresh: '', access: '' }))),
        async () => assert.rejects(
            () => getChannel('qbbrowser').exchange('bad', { jar: new CookieJar(), state: 's' }),
            (error) => error.code === 40030 && /WXAuth rejected/.test(error.message),
        ),
    );

    const buffer = makeLoginBuffer('wx0dbc1ae97f156c38');
    const calls = [];
    const base = {
        provider: 'qbbrowser', openid: 'openid-qb', unionid: 'union-qb', nickname: '',
        loginBuffer: makeLoginBuffer('wx0dbc1ae97f156c38', 'old'), accessToken: 'access-qb',
        refreshToken: 'refresh-qb', loginType: 'WX', expiresIn: 100, expiresAt: 0, observedAt: 0,
        hostAppId: 'wx0dbc1ae97f156c38',
    };
    await withFetch(
        async (url, init = {}) => {
            calls.push({ url: String(url), init });
            if (String(url).includes('pbprxpc.qq.com'))
                return response(pbProxyReply('RefreshToken', qbAuthBody({ openid: 'openid-qb', refresh: 'refresh-qb2', access: 'access-qb2', expire: 3600 })));
            return response(JSON.stringify({ login_buffer: buffer }));
        },
        async () => {
            const tokenOnly = await getChannel('qbbrowser').refresh(base, { jar: new CookieJar(), state: '', tokenOnly: true });
            assert.equal(tokenOnly.accessToken, 'access-qb2');
            assert.equal(tokenOnly.refreshToken, 'refresh-qb2');
            assert.equal(tokenOnly.loginBuffer, base.loginBuffer, '只滚令牌时保留原票据');
            assert.equal(calls.length, 1);
            const full = await getChannel('qbbrowser').refresh(base, { jar: new CookieJar(), state: '' });
            assert.equal(full.loginBuffer, buffer);
            assert.equal(full.accessToken, 'access-qb2');
            assert.equal(full.expiresIn, 3600);
            assert.equal(calls.length, 3);
            // RefreshToken 请求体里带 refresh token 与 openid。
            const requestRaw = Buffer.from(calls[1].init.body);
            assert.ok(requestRaw.includes(Buffer.from('refresh-qb')));
            assert.ok(requestRaw.includes(Buffer.from('openid-qb')));
        },
    );
});

test('service：QQ 浏览器保活只滚令牌，不取 loginBuffer', async () => {
    const calls = [];
    await withFetch(
        async (url, init = {}) => {
            calls.push(String(url));
            return response(pbProxyReply('RefreshToken', qbAuthBody({ openid: 'openid-qb', refresh: 'refresh-qb2', access: 'access-qb2', expire: 3600 })));
        },
        async () => {
            const tokens = await new WxLoginService().refreshOAuthToken({
                provider: 'qbbrowser',
                openid: 'openid-qb',
                refreshtoken: 'refresh-qb',
                accesstoken: 'access-qb',
            });
            assert.equal(tokens.accesstoken, 'access-qb2');
            assert.equal(tokens.refreshtoken, 'refresh-qb2');
            assert.equal(tokens.openid, 'openid-qb');
            assert.equal(calls.length, 1, '保活不请求 GetWxLoginBuffer');
        },
    );
});

test('电脑管家：扫码会话带独立 clientGuid；换码被拒与凭证缺失可区分', async () => {
    const spec = getChannel('pcmgr').buildOAuth();
    assert.equal(spec.state, '233');
    assert.match(spec.data.clientGuid, /^[0-9a-f]{32}$/);

    await withFetch(
        async () => response(JSON.stringify({ ret: 0, data: { resp: { retCode: 7 } } })),
        async () => assert.rejects(
            () => getChannel('pcmgr').exchange('pcmgr-code', { jar: new CookieJar(), state: '233', data: spec.data }),
            (error) => error.code === 7 && /rejected/.test(error.message),
        ),
    );
    await withFetch(
        async () => response(JSON.stringify({ ret: 0, data: { resp: { retCode: 0, accountId: 10086, loginkey: 'key', wxscope: 'snsapi_login' } } })),
        async () => assert.rejects(
            () => getChannel('pcmgr').exchange('pcmgr-code', { jar: new CookieJar(), state: '233', data: spec.data }),
            /mini-program scope/,
        ),
    );
    await assert.rejects(
        () => getChannel('pcmgr').exchange('c', { jar: new CookieJar(), state: '233', data: { clientGuid: 'bad' } }),
        /invalid client guid/,
    );
    await assert.rejects(
        () => getChannel('pcmgr').refresh({ provider: 'pcmgr', openid: 'o', refreshToken: '', providerData: {} }, { jar: new CookieJar(), state: '' }),
        /incomplete credentials/,
    );
});

test('电脑管家：原生握手 → 取票据 → 续期协议往返', async () => {
    const nativeCrypto = require('node:crypto');
    const originalEncrypt = nativeCrypto.publicEncrypt;
    nativeCrypto.publicEncrypt = (_key, data) => data;

    const buffer = makeLoginBuffer('wx5cd60c5d4817a188');
    const sessionId = Buffer.from('12345678');
    let sessionKey = null;
    let sessionIv = null;

    const nonceOf = (iv, seq, isResponse) => {
        const nonce = Buffer.from(iv);
        const offset = isResponse ? 4 : 0;
        nonce.writeUInt32LE((nonce.readUInt32LE(offset) + (seq >>> 0)) >>> 0, offset);
        return nonce;
    };
    const seal = (key, iv, seq, isResponse, plain) => {
        const cipher = nativeCrypto.createCipheriv('aes-128-gcm', key, nonceOf(iv, seq, isResponse));
        return Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
    };
    const open = (key, iv, seq, isResponse, sealed) => {
        const decipher = nativeCrypto.createDecipheriv('aes-128-gcm', key, nonceOf(iv, seq, isResponse));
        decipher.setAuthTag(sealed.subarray(sealed.length - 16));
        return Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - 16)), decipher.final()]);
    };
    const buildPacket = (cmd, seq, key, iv, businessData, bootstrap) => {
        const inner = Buffer.alloc(64);
        inner.writeUInt16BE(11, 0);
        inner.writeUInt16BE(cmd, 2);
        inner.writeUInt32BE(seq >>> 0, 4);
        inner.writeUInt32BE(bootstrap ? 64 : 64 + businessData.length, 8);
        const sealed = seal(key, iv, seq, true, Buffer.concat([inner, businessData]));
        const ciphertext = sealed.subarray(0, sealed.length - 16);
        const tag = sealed.subarray(sealed.length - 16);
        const outer = Buffer.alloc(56);
        outer.writeUInt16BE(11, 0);
        outer.writeUInt16BE(cmd, 2);
        outer.writeUInt16BE(56, 4);
        outer.writeUInt16BE(0x5200, 6);
        outer.writeUInt32BE(56 + ciphertext.length, 8);
        outer.writeUInt32BE(seq >>> 0, 12);
        outer.writeUInt16BE(1, 40);
        sessionId.copy(outer, 16);
        tag.copy(outer, 24);
        return Buffer.concat([outer, ciphertext]);
    };
    const kvBody = (entries) => {
        const head = Buffer.alloc(4);
        head.writeUInt32BE(entries.length, 0);
        const parts = [head];
        for (const [name, kind, value] of entries) {
            const nameBuf = Buffer.from(name);
            const entryHead = Buffer.alloc(2 + nameBuf.length + 2);
            entryHead.writeUInt16BE(nameBuf.length, 0);
            nameBuf.copy(entryHead, 2);
            entryHead[2 + nameBuf.length] = kind;
            parts.push(entryHead);
            if (kind === 5) parts.push(value);
            else {
                const len = Buffer.alloc(4);
                len.writeUInt32BE(value.length, 0);
                parts.push(len, value);
            }
        }
        return Buffer.concat(parts);
    };
    // 取出引导请求里的会话密钥、iv 与 clientGuid（公钥加密被替换成原样返回）。
    const parseAuth = (body) => {
        let at = 4;
        let seq = 0;
        const kv = {};
        while (at < body.length) {
            const tag = body[at];
            if (body[at + 1] === 14 && body[at + 2] === 1) {
                const len = body.readUInt32BE(at + 3);
                kv[tag] = body.subarray(at + 7, at + 7 + len);
                at += 7 + len;
            }
            else if (tag === 3) {
                seq = body.readUInt32LE(at + 3);
                at += 7;
            }
            else if (tag === 4) {
                at += 11;
            }
            else throw new Error(`bad auth blob at ${at}`);
        }
        return { key: kv[1], iv: kv[2], guid: kv[5], seq };
    };

    const nativeCalls = [];
    let renewKey = 'login-key-2';
    try {
        await withFetch(
            async (url, init = {}) => {
                const target = String(url);
                if (target.includes('jprx.m.qq.com')) {
                    return response(JSON.stringify({
                        ret: 0,
                        data: {
                            resp: {
                                retCode: 0,
                                accountId: '10086',
                                loginkey: 'login-key-1',
                                renewalTime: '86400',
                                wxscope: 'snsapi_login,snsapi_runtime_pcsdk',
                                thirdPartyAccInfo: {
                                    bindAccount: 'oid-pcmgr',
                                    unionId: 'uid-pcmgr',
                                    nickName: '管家昵称',
                                    headUrl: 'https://avatar',
                                },
                            },
                        },
                    }));
                }
                const raw = Buffer.from(init.body);
                const cmd = raw.readUInt16BE(2);
                const seq = raw.readUInt32BE(12);
                nativeCalls.push(cmd);
                if (cmd === 395) {
                    const auth = parseAuth(raw.subarray(56));
                    sessionKey = auth.key;
                    sessionIv = auth.iv;
                    const bootstrapBody = kvBody([
                        ['ret', 5, Buffer.alloc(4)],
                        ['session_key', 14, sessionKey],
                        ['session_aes_iv', 14, sessionIv],
                        ['session_id', 14, sessionId],
                    ]);
                    return response(buildPacket(395, seq, sessionKey, sessionIv, bootstrapBody, true));
                }
                // 业务请求用协商好的会话密钥解出命令体。
                const plain = open(sessionKey, sessionIv, seq, false, Buffer.concat([raw.subarray(56), raw.subarray(24, 40)]));
                const body = plain.subarray(64);
                let answer;
                if (cmd === 20138) {
                    answer = Buffer.concat([fieldInt(1, 0), fieldBuf(3, buffer)]);
                }
                else if (cmd === 20042) {
                    answer = Buffer.concat([
                        fieldInt(1, 0),
                        fieldInt(2, 2),
                        fieldInt(3, 10086),
                        fieldBuf(4, renewKey),
                        fieldInt(5, 86400),
                    ]);
                }
                else throw new Error(`unexpected cmd ${cmd}`);
                const responseMessage = Buffer.concat([
                    fieldInt(1, seq),
                    fieldInt(2, 0),
                    fieldInt(3, 0),
                    fieldBuf(4, answer),
                ]);
                const envelope = Buffer.concat([
                    fieldInt(1, seq),
                    fieldInt(2, cmd),
                    fieldBuf(3, responseMessage),
                ]);
                return response(buildPacket(cmd, seq, sessionKey, sessionIv, envelope, false));
            },
            async () => {
                const spec = getChannel('pcmgr').buildOAuth();
                const credential = await getChannel('pcmgr').exchange('pcmgr-code', {
                    jar: new CookieJar(),
                    state: spec.state,
                    data: spec.data,
                });
                assert.deepEqual(nativeCalls, [395, 20138]);
                assert.equal(credential.provider, 'pcmgr');
                assert.equal(credential.openid, 'oid-pcmgr');
                assert.equal(credential.unionid, 'uid-pcmgr');
                assert.equal(credential.nickname, '管家昵称');
                assert.equal(credential.refreshToken, 'login-key-1');
                assert.equal(credential.loginBuffer, buffer);
                assert.equal(credential.expiresIn, 60, '小于 15 天的续期间隔按官方策略尽快复查');
                assert.equal(credential.hostAppId, 'wx5cd60c5d4817a188');
                assert.equal(credential.providerData.accountId, 10086);
                assert.equal(credential.providerData.clientGuid, spec.data.clientGuid);

                const rotated = await getChannel('pcmgr').refresh(credential, { jar: new CookieJar(), state: '' });
                assert.deepEqual(nativeCalls, [395, 20138, 395, 20042, 395, 20138], '每次业务命令前都重新引导会话');
                assert.equal(rotated.refreshToken, 'login-key-2');
                assert.equal(rotated.loginBuffer, buffer);
                assert.equal(rotated.providerData.renewInterval, 86400);
            },
        );
    }
    finally {
        nativeCrypto.publicEncrypt = originalEncrypt;
    }
});

test('设备身份：首次生成并持久化，重启复用，重新安装换新指纹', () => {
    const file = process.env.WX_DEVICE_IDENTITY_FILE;
    resetDeviceIdentityCache();
    fs.rmSync(file, { force: true });
    const first = getDeviceIdentity();
    assert.match(first.guid, /^[0-9a-f]{32}$/);
    assert.match(first.qimei36, /^[0-9a-f]{36}$/);
    assert.match(first.appstoreClientId, /^[0-9a-f-]{36}$/);
    assert.equal(first.guid, getDeviceGuid());
    assert.equal(fs.existsSync(file), true, '设备身份需落盘到本机数据文件');

    // 模拟重启：清空内存缓存后从文件读回同一份身份。
    resetDeviceIdentityCache();
    assert.deepEqual(getDeviceIdentity(), first);

    // 删除文件模拟全新安装：生成不一样的设备指纹，仓库里没有任何固定值。
    fs.rmSync(file, { force: true });
    resetDeviceIdentityCache();
    const second = getDeviceIdentity();
    assert.notEqual(second.guid, first.guid, '不同安装实例应生成不同 guid');
    assert.notEqual(second.qimei36, first.qimei36);

    // 文件损坏时重新生成，不把残缺身份发到网关。
    fs.writeFileSync(file, '{bad json');
    resetDeviceIdentityCache();
    assert.match(getDeviceIdentity().guid, /^[0-9a-f]{32}$/);
});
