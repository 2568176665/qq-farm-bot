const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const { getChannel, listChannels, defaultChannel, CHANNELS, isChannelAvailable } = require('../dist/services/wx-login/channels/registry');
const { CookieJar } = require('../dist/services/wx-login/channels/http');
const { loginBufferHostAppId } = require('../dist/services/wx-login/channels/types');
const { guidRegistrar, newAppStoreGuid, newQimei36, newYybClientId, YYB_CLIENT_UA, WEIXIN_REFERER } = require('../dist/services/wx-login/channels/appstore');
const { encodeClientFrame, parseWsUrl, wsSendOnce } = require('../dist/services/wx-login/channels/ws');
const net = require('node:net');
const { ChannelExchangeError } = require('../dist/services/wx-login/channels/types');
const { WxLoginService, describeChannelError } = require('../dist/services/wx-login/service');

/** 替换 guid 注册入口为桩，测试不连真实 WebSocket 网关。 */
function stubGuidRegistrar(task) {
    const original = guidRegistrar.current;
    const registered = [];
    guidRegistrar.current = async (guid) => { registered.push(guid); };
    return Promise.resolve(task()).finally(() => {
        guidRegistrar.current = original;
    }).then((value) => ({ value, registered }));
}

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

test('渠道注册表：应用宝(默认) → 手游助手 → 雷电', () => {
    assert.deepEqual(listChannels().map(item => item.id), ['appstore', 'gameassist', 'ldplayer']);
    assert.equal(defaultChannel(), 'appstore');
    assert.equal(getChannel().id, 'appstore');
    assert.equal(getChannel('ldplayer').canRefresh, false);
    assert.equal(getChannel('gameassist').canRefresh, true);
    assert.equal(getChannel('appstore').canRefresh, true);
    assert.deepEqual(
        Object.fromEntries(listChannels().map(item => [item.id, item.available])),
        { gameassist: true, ldplayer: true, appstore: true },
    );
    assert.equal(isChannelAvailable('gameassist'), true);
    assert.equal(isChannelAvailable('ldplayer'), true);
    assert.equal(isChannelAvailable('appstore'), true);
    assert.equal(isChannelAvailable('unknown'), false);
    // 显式传未知渠道回落默认，避免旧账号/脏参数把扫码打挂。
    assert.equal(getChannel('unknown').id, 'appstore');
    assert.equal(CHANNELS.gameassist.label, '腾讯手游助手');
    assert.equal(CHANNELS.ldplayer.label, '雷电模拟器');
    assert.equal(CHANNELS.appstore.label, '应用宝');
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
    assert.match(gameassist.state, /^\d+$/, '手游助手 state 必须是数字');
    assert.match(url.searchParams.get('redirect_uri'), /syzslogin\/syzs_oauth/);

    const ldplayer = new URL(getChannel('ldplayer').buildOAuth().url);
    assert.equal(ldplayer.searchParams.get('appid'), 'wx56135c126042c9e7');
    assert.match(ldplayer.searchParams.get('redirect_uri'), /ldmnq\.com/);
    assert.match(ldplayer.searchParams.get('scope'), /snsapi_runtime_pcsdk/);
});

test('应用宝：默认先注册 guid 再进 OAuth 地址，WX_APPSTORE_GUID_REGISTER=0 才跳过', async () => {
    const { value: spec, registered } = await stubGuidRegistrar(async () => getChannel('appstore').buildOAuth());
    assert.equal(registered.length, 1);
    assert.match(registered[0], /^[0-9a-f]{32}$/);
    const url = new URL(spec.url);
    assert.equal(url.searchParams.get('appid'), 'wxd44977328b36e647');
    assert.match(url.searchParams.get('redirect_uri'), /pcyyb_oauth/);
    assert.equal(url.searchParams.get('state'), registered[0], 'OAuth state 等于注册的 guid');
    assert.equal(spec.state, registered[0]);

    process.env.WX_APPSTORE_GUID_REGISTER = '0';
    try {
        const { value: plain, registered: skipped } = await stubGuidRegistrar(async () => getChannel('appstore').buildOAuth());
        assert.equal(skipped.length, 0, '置 0 时不碰 WSS');
        assert.match(plain.state, /^[0-9a-f]{32}$/);
        assert.equal(new URL(plain.url).searchParams.get('state'), plain.state);
    }
    finally {
        delete process.env.WX_APPSTORE_GUID_REGISTER;
    }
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
                }));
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

test('service：应用宝可创建扫码会话（guid 注册桩），雷电不能走自动连回', async () => {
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
        const { value, registered } = await stubGuidRegistrar(() => service.createQrSession('appstore'));
        const session = value.session;
        assert.equal(session.channel, 'appstore');
        assert.equal(session.state, registered[0], '会话 state 即注册的 guid');
        assert.equal(registered[0].length, 32);
        // 扫码页按官方客户端 UA 拉取，否则回调侧会认为会话身份不一致。
        const pageCall = calls.find((call) => call.url.includes('/connect/qrconnect'));
        assert.equal(pageCall.init.headers.get('User-Agent'), YYB_CLIENT_UA);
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
    assert.match(newYybClientId(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    // 网关校验完整官方 UA：CefView 外壳 + YYBAppClient 客户端标识。
    assert.match(YYB_CLIENT_UA, /^Mozilla\/5\.0 .*CefView\/1\.0 .*YYBAppClient\/5\.10\.8200\.6949 Safari\/537\.36$/);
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
