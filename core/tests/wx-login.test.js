const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const { WxLoginService } = require('../dist/services/wx-login/service');
const { CookieJar } = require('../dist/services/wx-login/channels/http');
const { YYB_CLIENT_UA } = require('../dist/services/wx-login/channels/appstore');

/** loginBuffer 是 base64 protobuf，field 3 声明宿主 AppID。 */
function makeLoginBuffer(hostAppId = 'wxd44977328b36e647') {
    const id = Buffer.from(hostAppId, 'utf8');
    return Buffer.concat([Buffer.from([0x1a, id.length]), id]).toString('base64');
}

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

test('扫码确认走渠道层：应用宝 guid 会话回调取 cookie → 换 loginBuffer → 取昵称', async () => {
    const originalFetch = global.fetch;
    const calls = [];
    const guid = 'a'.repeat(32);
    const responses = [
        reply('{}', [
            'openid=openid-value; Path=/',
            'accesstoken=access-token-value; Path=/',
            'refreshtoken=refresh-token-value; Path=/',
        ]),
        reply(JSON.stringify({ code: 0, ext_info: { list_s: { login_buffer: { value: [makeLoginBuffer()] } } } })),
        reply(JSON.stringify({ code: 0, nick_name: 'wechat-nickname', head_img_url: 'https://example.test/avatar.jpg' })),
    ];

    global.fetch = async (url, init = {}) => {
        calls.push({ url: String(url), init });
        const next = responses.shift();
        assert.notEqual(next, undefined);
        return next;
    };

    try {
        const session = {
            channel: 'appstore',
            state: guid,
            jar: new CookieJar(),
            uuid: 'uuid',
            oauthCode: 'oauth-code',
        };

        const result = await new WxLoginService().confirm(session);

        assert.deepEqual(calls.map(call => new URL(call.url).pathname), [
            '/pc_yyb/pcyyb_oauth',
            '/pc_yyb_auth/pcyyb_get_wx_login_buffer_auth',
            '/pc_yyb/pcyyb_get_user_info',
        ]);
        // OAuth 网关校验：官方 UA（CefView 外壳 + YYBAppClient）、微信 Referer、
        // 客户端身份 Cookie（yybClient-id/guid/qimei36/channel/版本）缺一不可。
        const callbackHeaders = calls[0].init.headers;
        assert.equal(callbackHeaders.get('User-Agent'), YYB_CLIENT_UA);
        assert.match(YYB_CLIENT_UA, /^Mozilla\/5\.0 .*CefView\/1\.0 .*YYBAppClient\/5\.10\.8200\.6949 Safari\/537\.36$/);
        assert.equal(callbackHeaders.get('Referer'), 'https://open.weixin.qq.com/');
        assert.equal(callbackHeaders.get('Ual-Access-Guid'), null, '回调不属于 Ual 签名接口，不带该头');
        const cookie = callbackHeaders.get('Cookie');
        assert.match(cookie, new RegExp(`(^|;\\s*)guid=${guid}`));
        assert.match(cookie, /(^|;\s*)qimei36=[0-9a-f]{36}(;|$)/);
        assert.match(cookie, /(^|;\s*)yybClient-id=[0-9a-f-]{36}(;|$)/);
        assert.match(cookie, /(^|;\s*)channel=2100100012(;|$)/);
        assert.match(cookie, /(^|;\s*)wx_sdk_version=5\.10\.8200\.431(;|$)/);
        assert.match(cookie, /(^|;\s*)appid=wxd44977328b36e647(;|$)/);
        assert.match(cookie, /(^|;\s*)login_method=fast_login(;|$)/);
        assert.match(String(calls[0].url), new RegExp(`[?&]state=${guid}$`));
        // guid 随凭据留痕，供账号审计与风控。
        assert.equal(session.providerData?.guid, guid);
        assert.equal(session.nickname, 'wechat-nickname');
        assert.equal(session.refreshtoken, 'refresh-token-value');
        assert.equal(result.credential.wxLoginProvider, 'appstore');
        assert.equal(result.credential.loginBuffer, session.loginBuffer);
        const infoHeaders = calls[2].init.headers;
        const timestamp = infoHeaders.get('Ual-Access-Timestamp');
        const nonce = infoHeaders.get('Ual-Access-Nonce');
        assert.equal(infoHeaders.get('Ual-Access-Access-Token'), 'access-token-value');
        assert.equal(infoHeaders.get('Ual-Access-Openid'), 'openid-value');
        assert.equal(
            infoHeaders.get('Ual-Access-Signature'),
            crypto.createHash('md5').update(`${timestamp}${nonce}`).digest('hex'),
        );
    }
    finally {
        global.fetch = originalFetch;
    }
});

test('授权回调 403 转成可操作的中文提示', async () => {
    const originalFetch = global.fetch;
    global.fetch = async () => reply('', [], 403);
    try {
        const session = {
            channel: 'appstore',
            state: 'b'.repeat(32),
            jar: new CookieJar(),
            uuid: 'uuid',
            oauthCode: 'oauth-code',
        };
        await assert.rejects(
            () => new WxLoginService().confirm(session),
            /应用宝微信授权回调失败/,
        );
    }
    finally {
        global.fetch = originalFetch;
    }
});
