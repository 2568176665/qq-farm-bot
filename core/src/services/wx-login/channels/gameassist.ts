export {};

import { httpRequest } from './http';
import { requestLoginBuffer } from './appstore';
import { SYZS_ACCESS_KEY, SYZS_AUTH_ACCESS_KEY, SYZS_AUTH_BUSINESS_ID, SYZS_BUSINESS_ID, SYZS_CHECK_LOGIN_URL, SYZS_LOGIN_BUFFER_URL, SYZS_REFRESH_URL, requestTokenRefresh } from './credentials';
import type { ChannelCredential, ExchangeContext, OAuthSpec, RefreshContext, ScanChannel } from './types';
import { ChannelExchangeError } from './types';

const OAUTH_APP_ID = 'wxef99873dbfab493c';
/** 手游助手是 Androws 重编译产物，宿主身份与应用宝相同，但换票走 syzslogin_auth 业务。 */
const HOST_APP_ID = 'wxd44977328b36e647';
const CALLBACK_URL = 'https://yybadaccess.3g.qq.com/syzslogin/syzs_oauth';
const SCOPE = 'snsapi_login,snsapi_runtime_pcsdk';
const DEFAULT_EXPIRES_IN_SECONDS = 30 * 86400;

interface CallbackCredential {
    openid: string;
    accessToken: string;
    refreshToken: string;
    loginType: string;
    scope: string;
    expiresIn: number;
    expiresAt: number;
    nickname: string;
}

function pick(source: any, ...keys: string[]): string {
    if (!source || typeof source !== 'object') return '';
    for (const key of keys) {
        const value = source[key];
        if (typeof value === 'string' && value.trim()) return value.trim();
    }
    return '';
}

function pickNumber(source: any, ...keys: string[]): number {
    if (!source || typeof source !== 'object') return 0;
    for (const key of keys) {
        const parsed = Number(source[key]);
        if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
    return 0;
}

/** expireTime 可能是绝对时间（秒/毫秒）或相对秒数，统一折算成相对秒。 */
function toRelativeSeconds(value: number, now: number): number {
    if (!value) return 0;
    if (value > 1e12) return Math.max(1, Math.round((value - now) / 1000));
    if (value > 1e9) return Math.max(1, Math.round(value - now / 1000));
    return Math.round(value);
}

function parseCookieText(raw: string): Map<string, string> {
    const out = new Map<string, string>();
    for (const piece of String(raw || '').split(';')) {
        const index = piece.indexOf('=');
        if (index <= 0) continue;
        out.set(piece.slice(0, index).trim().toLowerCase(), piece.slice(index + 1).trim());
    }
    return out;
}

/** 从页面内联脚本里抠出 document.cookie = "..." 的赋值，兼容单双引号。 */
function cookiesFromHtml(html: string): Map<string, string> {
    const out = new Map<string, string>();
    const pattern = /document\.cookie\s*=\s*["']([^"']+)["']/g;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(html)) !== null) {
        for (const [name, value] of parseCookieText(match[1])) out.set(name, value);
    }
    return out;
}

function buildCallbackCredential(source: Map<string, string>, json: any, now: number): CallbackCredential {
    const merged: Record<string, string> = {};
    for (const [key, value] of source) merged[key] = value;
    const read = (...keys: string[]) => pick(json, ...keys) || pick(merged, ...keys) || '';
    const expiresRaw = pickNumber(json, 'expireTime', 'expires_in', 'expiresIn')
        || Number(pick(merged, 'expiretime', 'expires_in') || 0);
    const expiresIn = toRelativeSeconds(expiresRaw, now) || DEFAULT_EXPIRES_IN_SECONDS;
    return {
        openid: read('openId', 'openid'),
        accessToken: read('accessToken', 'access_token', 'accesstoken'),
        refreshToken: read('refreshToken', 'refresh_token', 'refreshtoken'),
        loginType: (read('loginType', 'login_type', 'logintype') || 'WX').toUpperCase(),
        scope: read('scope'),
        expiresIn,
        expiresAt: now + expiresIn * 1000,
        nickname: read('nickName', 'nickname', 'nick_name'),
    };
}

function assertScope(scope: string): string {
    // 小程序运行时授权只在换票网关最终裁决，不能因为它缺失就提前判死：
    // 回调 Cookie 只带短形式 snsapi_login 时，envelope 里仍可能是完整授权。
    return scope || 'not reported';
}

/** 腾讯手游助手：当前默认且可用的扫码渠道，支持自动连回。 */
export const gameassistChannel: ScanChannel = {
    id: 'gameassist',
    label: '腾讯手游助手',
    description: '微信扫码 · 支持自动连回',
    hostAppId: HOST_APP_ID,
    canRefresh: true,

    buildOAuth(): OAuthSpec {
        // 该渠道的 state 只接受数字，否则回调页直接报参数错误。
        const state = String(Math.floor(Math.random() * 9e15) + 1e15);
        const redirect = `${CALLBACK_URL}?login_type=wx&domain=1&syzs_prefix=`;
        const params = new URLSearchParams({
            appid: OAUTH_APP_ID,
            redirect_uri: redirect,
            response_type: 'code',
            scope: SCOPE,
            state,
            fast_login: '1',
            self_redirect: 'true',
            style: 'black',
        });
        return { url: `https://open.weixin.qq.com/connect/qrconnect?${params.toString()}`, state };
    },

    async exchange(code: string, ctx: ExchangeContext): Promise<ChannelCredential> {
        const timeout = ctx.timeoutMs ?? 35_000;
        const params = new URLSearchParams({
            login_type: 'wx',
            domain: '1',
            syzs_prefix: '',
            code,
            state: ctx.state,
        });
        const response = await httpRequest(`${CALLBACK_URL}?${params.toString()}`, ctx.jar, {
            timeout,
            headers: {
                Accept: 'text/html,application/json',
                Referer: 'https://open.weixin.qq.com/',
            },
        });
        const text = response.body.toString('utf8');
        if (response.status < 200 || response.status >= 400) {
            // 把网关业务码带进错误里（只取 code/msg，不回显 token），否则只剩 HTTP 403 无从定位。
            let detail = '';
            let parsed: any = null;
            try {
                parsed = JSON.parse(text);
            } catch {
                parsed = null;
            }
            if (parsed && (parsed.code !== undefined || parsed.msg)) {
                detail = ` code=${parsed.code} msg=${parsed.msg}`;
            } else if (text.trim()) {
                detail = ` body=${text.trim().slice(0, 120)}`;
            }
            const where = response.url && response.url !== `${CALLBACK_URL}?${params.toString()}`
                ? ` at ${response.url.split('?')[0]}`
                : '';
            throw new ChannelExchangeError('gameassist', 'oauth_callback', `HTTP ${response.status}${where}${detail}`);
        }
        let json: any = null;
        if (text.trim().startsWith('{')) {
            try {
                json = JSON.parse(text);
            } catch {
                json = null;
            }
        }
        const fromHtml = json ? new Map<string, string>() : cookiesFromHtml(text);
        const host = new URL(CALLBACK_URL).hostname;
        const fromJar = ctx.jar.entries(host);
        const credential = buildCallbackCredential(
            new Map([...fromHtml, ...fromJar]),
            json,
            Date.now(),
        );
        if (!credential.openid) throw new ChannelExchangeError('gameassist', 'oauth_callback', 'callback did not provide openid');
        if (!credential.accessToken) throw new ChannelExchangeError('gameassist', 'oauth_callback', 'callback did not provide access token');
        const grantedScope = assertScope(credential.scope);
        let loginBuffer = '';
        let hostAppId = '';
        try {
            ({ loginBuffer, hostAppId } = await requestLoginBuffer(
                { openid: credential.openid, accessToken: credential.accessToken, refreshToken: credential.refreshToken },
                timeout,
                {
                    provider: 'gameassist',
                    url: SYZS_LOGIN_BUFFER_URL,
                    businessId: SYZS_AUTH_BUSINESS_ID,
                    accessKey: SYZS_AUTH_ACCESS_KEY,
                    userType: 1,
                },
            ));
        } catch (error: any) {
            if (error instanceof ChannelExchangeError) {
                error.message = `${error.message}; granted scope: ${grantedScope}`;
                throw error;
            }
            throw new ChannelExchangeError(
                'gameassist',
                'login_buffer',
                `${error?.message || error}; granted scope: ${grantedScope}`,
                error?.code ?? null,
            );
        }
        return {
            provider: 'gameassist',
            openid: credential.openid,
            unionid: '',
            nickname: credential.nickname,
            loginBuffer,
            accessToken: credential.accessToken,
            refreshToken: credential.refreshToken,
            loginType: credential.loginType,
            expiresAt: credential.expiresAt,
            expiresIn: credential.expiresIn,
            observedAt: Date.now(),
            hostAppId,
            providerData: { scope: credential.scope },
        };
    },

    async refresh(credential: ChannelCredential, ctx: RefreshContext): Promise<ChannelCredential> {
        if (!credential.refreshToken) {
            throw new ChannelExchangeError('gameassist', 'refresh_token', 'empty token');
        }
        const timeout = ctx.timeoutMs ?? 35_000;
        let tokens = await requestTokenRefresh(credential, SYZS_REFRESH_URL, SYZS_BUSINESS_ID, SYZS_ACCESS_KEY, timeout);
        if (tokens.code === -109) {
            // -109 只是外层包装，check_login 可能拿到真实结论或直接轮换成功。
            tokens = await requestTokenRefresh(credential, SYZS_CHECK_LOGIN_URL, SYZS_BUSINESS_ID, SYZS_ACCESS_KEY, timeout);
        }
        if (tokens.code !== 0) {
            throw new ChannelExchangeError('gameassist', 'refresh_token', 'credential response rejected', tokens.code);
        }
        // 官方客户端在 syzs 刷新时只推进过期时间并保留原 token。
        const accessToken = tokens.accessToken || credential.accessToken;
        const refreshToken = tokens.refreshToken || credential.refreshToken;
        const rotated: ChannelCredential = {
            ...credential,
            accessToken,
            refreshToken,
            // 网关按大写校验 loginType，回调里可能带来小写的 wx。
            loginType: String(credential.loginType || 'WX').toUpperCase(),
            expiresIn: tokens.expiresIn,
            expiresAt: Date.now() + tokens.expiresIn * 1000,
            observedAt: Date.now(),
            providerData: { ...(credential.providerData || {}), refreshBusiness: SYZS_BUSINESS_ID },
        };
        if (ctx.onRotated) await ctx.onRotated(rotated);
        const { loginBuffer, hostAppId } = await requestLoginBuffer({ openid: rotated.openid, accessToken, refreshToken }, timeout, {
            provider: 'gameassist',
            url: SYZS_LOGIN_BUFFER_URL,
            businessId: SYZS_AUTH_BUSINESS_ID,
            accessKey: SYZS_AUTH_ACCESS_KEY,
            userType: 1,
        });
        return { ...rotated, loginBuffer, hostAppId };
    },
};
