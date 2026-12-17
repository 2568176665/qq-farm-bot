export {};

import crypto from 'node:crypto';
import { httpRequest, numericCode, parseJson } from './http';
import {
    AUTH_ACCESS_KEY,
    SYZS_CHECK_LOGIN_URL,
    YYB_CHECK_LOGIN_URL,
    YYB_REFRESH_TOKEN_URL,
    requestTokenRefresh,
} from './credentials';
import type { ChannelCredential, ChannelId, ExchangeContext, OAuthSpec, RefreshContext, ScanChannel } from './types';
import { ChannelExchangeError, loginBufferHostAppId } from './types';
import { wsSendOnce } from './ws';
import { probeCallback } from './callback-probe';
import { getAppstoreDeviceCookies, getDeviceGuid } from './device-identity';

/** 应用宝宿主与小游戏运行时身份。 */
export const APPSTORE_APP_ID = 'wxd44977328b36e647';
const YYB_HOST = 'https://yybadaccess.3g.qq.com';
const CALLBACK_URL = `${YYB_HOST}/pc_yyb/pcyyb_oauth`;
const LOGIN_BUFFER_URL = `${YYB_HOST}/pc_yyb_auth/pcyyb_get_wx_login_buffer_auth`;
const USER_INFO_URL = `${YYB_HOST}/pc_yyb/pcyyb_get_user_info`;
/** 桌面应用宝客户端的 WebSocket 激活端点：扫码前必须先注册 guid，否则 OAuth 回调 403。
 *  注意 wss 域名是 yybadaccessuse（多一个 use），与 HTTP 的 yybadaccess 不是同一个主机；
 *  实测连 yybadaccess 会被网关 404。 */
const SUBSCRIBE_URL = 'wss://yybadaccessuse.3g.qq.com/pcyyb/subscribe';
/**
 * 官方应用宝客户端请求头（来自 2026-12-15 应用宝扫码 HAR）。
 * 二维码页、轮询、OAuth 回调都使用同一串完整 CEF UA；只写短 UA 会让网关回调失败。
 */
export const YYB_CLIENT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0 CefView/1.0 (Windows; en-us) YYBAppClient/5.10.8100.6910 Safari/537.36';
/** 官方二维码 iframe 从应用宝个人页发起，回调则从微信授权页发起。 */
export const YYB_QR_REFERER = 'https://pc.yyb.qq.com/';
export const WEIXIN_REFERER = 'https://open.weixin.qq.com/';
/** 官方二维码页内嵌样式：隐藏标题与状态栏，纯展示用，不参与授权。 */
const QR_EMBED_HREF = 'data:text/css;base64,' + Buffer.from(
    '\n.impowerBox .qrcode {width: 160px;margin-top:25px}\n' +
    '.impowerBox .title {display: none;}\n' +
    '.impowerBox .info {width: 206px;}\n' +
    '.status_icon {display: none}\n' +
    '.impowerBox .status {text-align: center;}\n' +
    '.js_quick_login {margin-top: 20px}\n',
).toString('base64');

/** 36 位小写十六进制设备标识，回调时必须与 guid 一起作为 Cookie 上报。 */
export function newQimei36(): string {
    return crypto.randomBytes(18).toString('hex');
}
/** 官方网页脚本里的 Ual-Access 签名口令，非用户凭据。 */
const LOGIN_BUFFER_ACCESS_KEY = 'wgrdg373hy26ww2';
const DEFAULT_EXPIRES_IN_SECONDS = 7200;
const GUID_REGISTER_TIMEOUT_MS = 12_000;
/** 预热只用 8 秒：提前完成 DNS/TLS 握手，把连接留给紧随其后的 guid 激活与回调；失败不阻断主流程。 */
const WARMUP_TIMEOUT_MS = 8_000;

/** 32 位小写十六进制 guid（UUID v4 去横线），与桌面客户端形态一致。 */
export function newAppStoreGuid(): string {
    const bytes = crypto.randomBytes(16);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    return bytes.toString('hex');
}

/**
 * 通过 subscribe 网关注册 guid：TLS WebSocket 发 TEXT 帧 {"guid":"<guid>","type":2} 即断开，
 * 网关不回包。未注册的 guid 在 OAuth 回调会被网关直接拒绝（403 / -107）。
 * 注意 PING 控制帧虽然能收到 PONG，但网关不会登记 guid，必须用 TEXT 帧。
 */
export async function registerAppStoreGuid(guid: string, timeoutMs = GUID_REGISTER_TIMEOUT_MS): Promise<void> {
    const payload = JSON.stringify({ guid, type: 2 });
    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            await wsSendOnce(SUBSCRIBE_URL, 0x1, Buffer.from(payload, 'utf8'), timeoutMs, YYB_CLIENT_UA);
            return;
        } catch (error) {
            lastError = error;
            if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 300));
        }
    }
    try {
        throw lastError;
    } catch (error: any) {
        // 归一成可归类文案；service 层会把超时转成可操作的中文提示。
        const reason = /timed out|timeout/i.test(String(error?.message || error))
            ? 'WeChat client GUID registration timed out'
            : `WeChat client GUID registration failed: ${String(error?.message || error).slice(0, 120)}`;
        throw new ChannelExchangeError('appstore', 'guid_register', reason);
    }
}

/**
 * 预热回调主机，把 TLS 握手与 DNS 解析挪到 guid 激活之前。
 * 网关激活窗口极短，冷连接首次请求会耗尽窗口导致回调 403；传入 null cookie jar 以免污染扫码会话。
 */
async function warmupCallbackHost(): Promise<void> {
    try {
        await httpRequest(`${YYB_HOST}/`, null, { timeout: WARMUP_TIMEOUT_MS });
    } catch {
        // 预热失败不阻断主流程：回调仍可自行建连尝试
    }
}

export const guidRegistrar: { current: (guid: string, timeoutMs?: number) => Promise<void> } = {
    current: (guid, timeoutMs) => registerAppStoreGuid(guid, timeoutMs),
};

export function buildOAuthUrl(appId: string, redirectUri: string, state: string, extra: Record<string, string> = {}): OAuthSpec {
    const params = new URLSearchParams({
        appid: appId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: 'snsapi_login,snsapi_runtime_pcsdk',
        state,
        ...extra,
    });
    return { url: `https://open.weixin.qq.com/connect/qrconnect?${params.toString()}`, state };
}

function accessSignature(payload: string, timestamp: string, nonce: string, key: string): string {
    return crypto.createHash('md5').update(`${payload}${timestamp}${key}${nonce}`).digest('hex');
}

function cookieHeaderValue(value: unknown): string {
    return String(value || '').replace(/[\r\n;]/g, '');
}

export interface LoginBufferIdentity {
    openid: string;
    accessToken: string;
    refreshToken?: string;
}

/** 各渠道换 buffer 的端点、业务号、签名口令与 user_type 都不同（手游助手走 syzs 那一套）。 */
export interface LoginBufferTarget {
    provider: ChannelId;
    url: string;
    businessId: string;
    accessKey: string;
    userType: number;
}

/** 应用宝（含历史账号）：pc_yyb_auth 业务，user_type=0。 */
export const APPSTORE_LOGIN_BUFFER_TARGET: LoginBufferTarget = {
    provider: 'appstore',
    url: LOGIN_BUFFER_URL,
    businessId: 'pc_yyb_auth',
    accessKey: LOGIN_BUFFER_ACCESS_KEY,
    userType: 0,
};

/**
 * 用 openid + access_token 换 loginBuffer。请求体与签名算法各渠道一致，
 * 差别在端点、业务号、签名口令与 user_type，由调用方传入 target。
 * 宿主 AppID 由凭据自身声明的宿主决定。
 */
export async function requestLoginBuffer(
    identity: LoginBufferIdentity,
    timeoutMs: number,
    target: LoginBufferTarget = APPSTORE_LOGIN_BUFFER_TARGET,
): Promise<{ loginBuffer: string; hostAppId: string }> {
    const payload = JSON.stringify({
        extInfo: {
            listS: {
                unionid: { value: [identity.openid] },
                user_id: { value: [identity.openid] },
                access_token: { value: [identity.accessToken] },
            },
            listI: { user_type: { value: [target.userType] } },
        },
    });
    const timestamp = String(Date.now());
    const nonce = String(crypto.randomInt(1000, 10000));
    const response = await httpRequest(target.url, null, {
        method: 'POST',
        body: payload,
        timeout: timeoutMs,
        headers: {
            'Content-Type': 'application/json',
            'Ual-Access-Businessid': target.businessId,
            'Ual-Access-Timestamp': timestamp,
            'Ual-Access-Nonce': nonce,
            'Ual-Access-Signature': accessSignature(payload, timestamp, nonce, target.accessKey),
            'Cookie': `openid=${cookieHeaderValue(identity.openid)}; accesstoken=${cookieHeaderValue(identity.accessToken)}; refreshtoken=${cookieHeaderValue(identity.refreshToken || '')}`,
        },
    });
    if (response.status < 200 || response.status >= 300) {
        throw new ChannelExchangeError(target.provider, 'login_buffer', `HTTP ${response.status}`);
    }
    let data: any;
    try {
        data = parseJson(response.body);
    } catch {
        throw new ChannelExchangeError(target.provider, 'login_buffer', 'invalid JSON response');
    }
    const code = numericCode(data?.code);
    if (code !== 0) {
        throw new ChannelExchangeError(target.provider, 'login_buffer', `credential response rejected (code=${code})`, code);
    }
    const source = data || {};
    // 回包形状跟业务号走：pc_yyb_auth 是 snake，syzs 会把 listS 与 login_buffer 混用，四种组合都试。
    const candidates = [
        source?.ext_info?.list_s?.login_buffer?.value,
        source?.extInfo?.listS?.loginBuffer?.value,
        source?.extInfo?.listS?.login_buffer?.value,
        source?.extInfo?.list_s?.loginBuffer?.value,
    ];
    let loginBuffer = '';
    for (const candidate of candidates) {
        const raw = Array.isArray(candidate) ? candidate[0] : undefined;
        if (typeof raw === 'string' && raw.trim()) {
            loginBuffer = raw.trim();
            break;
        }
    }
    if (!loginBuffer) {
        // 只把结构（键名）带进错误里，不带任何凭据值。
        const ext = source?.extInfo || source?.ext_info || {};
        const shape = [...Object.keys(source), '>', ...Object.keys(ext)].join(',');
        throw new ChannelExchangeError(target.provider, 'login_buffer', `missing login buffer keys=${shape}`);
    }
    const hostAppId = loginBufferHostAppId(loginBuffer);
    if (!hostAppId) throw new ChannelExchangeError(target.provider, 'login_buffer', 'unreadable login buffer');
    return { loginBuffer, hostAppId };
}

export async function fetchNickname(openid: string, accessToken: string, guid: string, timeoutMs: number): Promise<string> {
    const timestamp = String(Date.now());
    const nonce = String(crypto.randomInt(0, 10000));
    const requestId = String(crypto.randomInt(1000, 10000));
    const signature = crypto.createHash('md5').update(`${timestamp}${nonce}`).digest('hex');
    try {
        const response = await httpRequest(USER_INFO_URL, null, {
            timeout: timeoutMs,
            headers: {
                'Ual-Access-Access-Token': accessToken,
                'Ual-Access-Login-Type': '2',
                'Ual-Access-Openid': openid,
                'Ual-Access-Businessid': 'pc_yyb',
                'Ual-Access-Guid': guid || 'web',
                'Ual-Access-Nonce': nonce,
                'Ual-Access-Requestid': requestId,
                'Ual-Access-Signature': signature,
                'Ual-Access-Timestamp': timestamp,
            },
        });
        if (response.status < 200 || response.status >= 300) return '';
        const data = parseJson(response.body);
        for (const key of ['nick_name', 'nickname', 'nickName']) {
            const value = data?.[key];
            if (typeof value === 'string' && value.trim()) return value.trim();
        }
    } catch {
        // 资料查询是 best effort，失败不影响取码。
    }
    return '';
}

function positiveSeconds(value: unknown, fallback = DEFAULT_EXPIRES_IN_SECONDS): number {
    const parsed = Number.parseInt(String(value ?? ''), 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * 应用宝渠道：OAuth state 用本机设备 guid（与 qq.com Cookie 里的 guid 同源），
 * 回调必须携带整套设备身份 Cookie；换 buffer、刷新与手游助手共用同一套接口。
 */
export const appstoreChannel: ScanChannel = {
    id: 'appstore',
    label: '应用宝',
    description: '微信扫码 · 需小游戏权限',
    hostAppId: APPSTORE_APP_ID,
    canRefresh: true,

    async buildOAuth(): Promise<OAuthSpec> {
        // state 用本机设备 guid：与 qq.com Cookie 里的 guid 同源，必须一致。
        const guid = getDeviceGuid();
        const params = new URLSearchParams({
            appid: APPSTORE_APP_ID,
            fast_login: '1',
            href: QR_EMBED_HREF,
            redirect_uri: `${CALLBACK_URL}?login_type=WX`,
            response_type: 'code',
            scope: 'snsapi_login,snsapi_runtime_pcsdk',
            self_redirect: 'true',
            state: guid,
        });
        return {
            url: `https://open.weixin.qq.com/connect/qrconnect?${params.toString()}`,
            state: guid,
            headers: {
                'User-Agent': YYB_CLIENT_UA,
                'Referer': YYB_QR_REFERER,
                'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7',
            },
            cookies: getAppstoreDeviceCookies(),
        };
    },

    async exchange(code: string, ctx: ExchangeContext): Promise<ChannelCredential> {
        const timeout = ctx.timeoutMs ?? 35_000;
        const guid = ctx.state;
        const host = new URL(YYB_HOST).hostname;
        const params = new URLSearchParams({ login_type: 'WX', code, state: guid });
        const callbackUrl = `${CALLBACK_URL}?${params.toString()}`;
        // 与官方 HAR 回调请求逐项一致（无 Ual-Access-* 请求头，身份靠 qq.com Cookie）。
        const officialHeaders: Record<string, string> = {
            'sec-ch-ua': '"Not(A:Brand";v="8", "Chromium";v="144"',
            'sec-ch-ua-mobile': '?0',
            'sec-ch-ua-platform': '"Windows"',
            'upgrade-insecure-requests': '1',
            'User-Agent': YYB_CLIENT_UA,
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7',
            'Referer': WEIXIN_REFERER,
            'Accept-Language': 'en-US,en;q=0.9',
            'Sec-Fetch-Site': 'same-site',
            'Sec-Fetch-Mode': 'navigate',
            'Sec-Fetch-Dest': 'iframe',
            'Priority': 'u=0, i',
        };
        const paramsNoState = new URLSearchParams({ login_type: 'WX', code });
        const attempts = [
            { name: 'app-official', headers: officialHeaders, followRedirects: false },
            { name: 'web-minimal', headers: { 'User-Agent': 'Mozilla/5.0' }, followRedirects: true },
            {
                name: 'web-referer',
                headers: { 'User-Agent': 'Mozilla/5.0', 'Referer': WEIXIN_REFERER },
                followRedirects: true,
            },
            { name: 'app-official-follow', headers: officialHeaders, followRedirects: true },
            {
                name: 'web-no-state',
                url: `${CALLBACK_URL}?${paramsNoState.toString()}`,
                headers: { 'User-Agent': 'Mozilla/5.0' },
                followRedirects: true,
            },
        ];
        const evaluateCallback = (_res: unknown, jar: NonNullable<ExchangeContext['jar']>) => {
            const openid = jar.get(host, 'openid') || '';
            const accessToken = jar.get(host, 'accesstoken') || '';
            if (!openid || !accessToken) return null;
            return {
                openid,
                accessToken,
                refreshToken: jar.get(host, 'refreshtoken') || '',
                loginType: jar.get(host, 'logintype') || 'WX',
                expiresIn: positiveSeconds(jar.get(host, 'expires_in')),
            };
        };
        // 顺序固定：预热建连 → 激活 guid → 立即回调；若 403 说明激活窗口过期或连接重建，重来一轮。
        await warmupCallbackHost();
        let outcome!: Awaited<ReturnType<typeof probeCallback<NonNullable<ReturnType<typeof evaluateCallback>>>>>;
        for (let attempt = 0; attempt < 2; attempt++) {
            if (attempt > 0) await warmupCallbackHost();
            if (guid && process.env.WX_APPSTORE_GUID_REGISTER !== '0') {
                await guidRegistrar.current(guid, Math.min(timeout, GUID_REGISTER_TIMEOUT_MS));
            }
            outcome = await probeCallback(
                'appstore',
                callbackUrl,
                timeout,
                attempts,
                evaluateCallback,
                ctx.jar,
            );
            if (outcome.ok && outcome.value) break;
            if (outcome.status !== 403) break;
        }
        if (!outcome.ok || !outcome.value) {
            const detail = [
                `HTTP ${outcome.status}`,
                outcome.code !== null && outcome.code !== undefined ? `code=${outcome.code}` : '',
                outcome.message ? `msg=${outcome.message}` : '',
            ].filter(Boolean).join(' ');
            throw new ChannelExchangeError(
                'appstore',
                'oauth_callback',
                detail,
                outcome.code ?? null,
            );
        }
        const { openid, accessToken, refreshToken, loginType, expiresIn } = outcome.value;
        const { loginBuffer, hostAppId } = await requestLoginBuffer({ openid, accessToken, refreshToken }, timeout);
        const nickname = await fetchNickname(openid, accessToken, guid, timeout);
        return {
            provider: 'appstore',
            openid,
            unionid: '',
            nickname,
            loginBuffer,
            accessToken,
            refreshToken,
            loginType,
            expiresAt: Date.now() + expiresIn * 1000,
            expiresIn,
            observedAt: Date.now(),
            hostAppId,
            providerData: { guid },
        };
    },

    async refresh(credential: ChannelCredential, ctx: RefreshContext): Promise<ChannelCredential> {
        if (!credential.refreshToken) {
            throw new ChannelExchangeError('appstore', 'refresh_token', 'empty token');
        }
        const timeout = ctx.timeoutMs ?? 35_000;
        const previous = {
            openid: credential.openid,
            accessToken: credential.accessToken,
            refreshToken: credential.refreshToken,
            loginType: credential.loginType,
        };
        let tokens = await requestTokenRefresh(previous, YYB_REFRESH_TOKEN_URL, 'pc_yyb_auth', AUTH_ACCESS_KEY, timeout);
        if (tokens.code === -109) {
            tokens = await requestTokenRefresh(previous, YYB_CHECK_LOGIN_URL, 'pc_yyb', '', timeout);
        }
        if (tokens.code === -109) {
            tokens = await requestTokenRefresh(previous, SYZS_CHECK_LOGIN_URL, 'syzslogin', '', timeout);
        }
        if (tokens.code !== 0) {
            throw new ChannelExchangeError('appstore', 'refresh_token', 'credential response rejected', tokens.code);
        }
        const accessToken = tokens.accessToken || credential.accessToken;
        const refreshToken = tokens.refreshToken || credential.refreshToken;
        if (!accessToken) throw new ChannelExchangeError('appstore', 'refresh_token', 'response missing access_token');
        const rotated: ChannelCredential = {
            ...credential,
            accessToken,
            refreshToken,
            expiresIn: tokens.expiresIn,
            expiresAt: Date.now() + tokens.expiresIn * 1000,
            observedAt: Date.now(),
        };
        if (ctx.onRotated) await ctx.onRotated(rotated);
        const { loginBuffer, hostAppId } = await requestLoginBuffer({ openid: rotated.openid, accessToken, refreshToken }, timeout);
        return { ...rotated, loginBuffer, hostAppId };
    },
};
