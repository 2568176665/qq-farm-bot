export {};

import crypto from 'node:crypto';
import { httpRequest, parseJson } from './http';
import { decodeField, fieldBytes, fieldVarint } from './protobuf';
import type { ExchangeContext, OAuthSpec, RefreshContext, ScanChannel, ChannelCredential } from './types';
import { ChannelExchangeError, loginBufferHostAppId } from './types';

const HOST_APP_ID = 'wx0dbc1ae97f156c38';
const REDIRECT_URI = 'https://go.browser.qq.com/wx-login.html';
const PROXY_URL = 'https://pbprxpc.qq.com/';
const SERVANT = 'trpc.mtt.wx_auth.wx_auth';
const BUFFER_URL = 'https://kde.qq.com/trpc.ad.wx_oauth_svr.WxOauthHttpSvr/GetWxLoginBuffer';
const CLIENT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36 Core/1.134.621.400 QQBrowser/22.4.7011.400';

interface ProtoMessage {
    fields: Map<number, { wire: number; n?: bigint; b?: Buffer }>;
}

/** 解析顶层字段；1..5、7 不允许重复，其它字段（地图/扩展）可重复、取最后一个即可。 */
function readMessage(raw: Buffer): ProtoMessage {
    const fields = new Map<number, { wire: number; n?: bigint; b?: Buffer }>();
    let offset = 0;
    while (offset < raw.length) {
        const entry = decodeField(raw, offset);
        offset = entry.next;
        if ((entry.field <= 5 || entry.field === 7) && fields.has(entry.field)) {
            throw new Error('duplicate protobuf field');
        }
        fields.set(entry.field, { wire: entry.wire, n: entry.n, b: entry.b });
    }
    return { fields };
}

function expectTypes(message: ProtoMessage, expected: Record<number, number>): boolean {
    for (const [rawField, wire] of Object.entries(expected)) {
        const field = message.fields.get(Number(rawField));
        if (field && field.wire !== wire) return false;
    }
    return true;
}

function bytesOf(message: ProtoMessage, field: number): Buffer | undefined {
    const value = message.fields.get(field);
    return value?.wire === 2 ? value.b : undefined;
}

function textOf(message: ProtoMessage, field: number): string {
    return bytesOf(message, field)?.toString('utf8') || '';
}

function varintOf(message: ProtoMessage, field: number): bigint {
    const value = message.fields.get(field);
    return value?.wire === 0 && value.n !== undefined ? value.n : 0n;
}

/** 调 PBProxy：4 字节大端长度 + protobuf 信封；回复用短方法名，返回业务 body。 */
async function callPb(method: string, body: Buffer, timeout: number): Promise<Buffer> {
    const packet = Buffer.concat([
        fieldVarint(1, 100),
        fieldBytes(2, SERVANT),
        fieldBytes(3, `/${SERVANT}/${method}`),
        fieldBytes(4, body),
    ]);
    const framed = Buffer.alloc(4 + packet.length);
    framed.writeUInt32BE(framed.length, 0);
    packet.copy(framed, 4);
    const response = await httpRequest(PROXY_URL, null, {
        method: 'POST',
        body: framed,
        timeout,
        followRedirects: false,
        headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'User-Agent': CLIENT_UA,
            'pb': '1',
            'is_auth': '1',
        },
    });
    if (response.status !== 200) throw new ChannelExchangeError('qbbrowser', 'transport', `HTTP ${response.status}`);
    const raw = response.body;
    if (raw.length < 5 || raw.length > 1_000_000 || raw.readUInt32BE(0) !== raw.length) {
        throw new ChannelExchangeError('qbbrowser', 'transport', 'invalid PBProxy frame');
    }
    let message: ProtoMessage;
    try {
        message = readMessage(raw.subarray(4));
    } catch {
        throw new ChannelExchangeError('qbbrowser', 'transport', 'invalid PBProxy reply');
    }
    if (!expectTypes(message, { 1: 0, 2: 2, 3: 2, 4: 2, 5: 0, 7: 0 })) {
        throw new ChannelExchangeError('qbbrowser', 'transport', 'invalid PBProxy reply');
    }
    if (textOf(message, 2) !== SERVANT || textOf(message, 3) !== method || varintOf(message, 5) !== 0n || varintOf(message, 7) !== 0n || !bytesOf(message, 4)?.length) {
        throw new ChannelExchangeError('qbbrowser', 'transport', 'PBProxy route or result mismatch');
    }
    return bytesOf(message, 4)!;
}

interface QbTokens {
    openid: string;
    accessToken: string;
    refreshToken: string;
    unionid: string;
    expiresIn: number;
}

async function wxAuth(method: 'WXAuth' | 'RefreshToken', body: Buffer, previousOpenid: string, timeout: number): Promise<QbTokens> {
    const data = await callPb(method, body, timeout);
    let message: ProtoMessage;
    try {
        message = readMessage(data);
    } catch {
        throw new ChannelExchangeError('qbbrowser', 'oauth_callback', 'invalid authentication response');
    }
    const headerRaw = bytesOf(message, 1);
    if (!headerRaw) throw new ChannelExchangeError('qbbrowser', 'oauth_callback', 'authentication header missing');
    let header: ProtoMessage;
    try {
        header = readMessage(headerRaw);
    } catch {
        throw new ChannelExchangeError('qbbrowser', 'oauth_callback', 'invalid authentication header');
    }
    if (!expectTypes(header, { 1: 0, 2: 2 })) {
        throw new ChannelExchangeError('qbbrowser', 'oauth_callback', 'invalid authentication header');
    }
    const code = Number(varintOf(header, 1));
    if (code !== 0) {
        const stage = method === 'WXAuth' ? 'oauth_callback' : 'refresh_token';
        throw new ChannelExchangeError('qbbrowser', stage, `${method} rejected`, code);
    }
    if (!expectTypes(message, { 2: 2, 3: 2, 4: 2, 5: 0, 6: 2 })) {
        throw new ChannelExchangeError('qbbrowser', 'oauth_callback', 'invalid token fields');
    }
    const openid = textOf(message, 2) || previousOpenid;
    const accessToken = textOf(message, 4);
    const refreshToken = textOf(message, 3);
    const unionid = method === 'WXAuth' ? textOf(message, 7) : '';
    const expire = Number(varintOf(message, 5));
    if (expire > 366 * 86400) throw new ChannelExchangeError('qbbrowser', 'oauth_callback', 'invalid token lifetime');
    if (!openid || !accessToken || !refreshToken || (previousOpenid && openid !== previousOpenid)) {
        throw new ChannelExchangeError('qbbrowser', 'oauth_callback', 'authentication identity or tokens missing');
    }
    return { openid, accessToken, refreshToken, unionid, expiresIn: expire };
}

/** 用浏览器的外层 access token 换 ilink loginBuffer，并校验票据里的宿主 AppID。 */
async function fetchBuffer(accessToken: string, timeout: number): Promise<{ loginBuffer: string; hostAppId: string }> {
    const body = JSON.stringify({ access_token: accessToken, appid: HOST_APP_ID });
    const response = await httpRequest(BUFFER_URL, null, {
        method: 'POST',
        body,
        timeout,
        headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Accept': 'application/json; charset=utf-8',
            'User-Agent': CLIENT_UA,
        },
    });
    if (response.status !== 200) throw new ChannelExchangeError('qbbrowser', 'login_buffer', `HTTP ${response.status}`);
    let data: any;
    try {
        data = parseJson(response.body);
    } catch {
        throw new ChannelExchangeError('qbbrowser', 'login_buffer', 'invalid JSON response');
    }
    if (data?.err_code !== undefined && data?.err_code !== null) {
        if (!Number.isInteger(data.err_code) || data.err_code !== 0) {
            throw new ChannelExchangeError('qbbrowser', 'login_buffer', 'credential response rejected', Number.isInteger(data.err_code) ? data.err_code : null);
        }
    }
    const loginBuffer = typeof data?.login_buffer === 'string' ? data.login_buffer.trim() : '';
    if (!loginBuffer) throw new ChannelExchangeError('qbbrowser', 'login_buffer', 'missing login buffer');
    const hostAppId = loginBufferHostAppId(loginBuffer);
    if (!hostAppId) throw new ChannelExchangeError('qbbrowser', 'login_buffer', 'unreadable login buffer');
    if (hostAppId !== HOST_APP_ID) throw new ChannelExchangeError('qbbrowser', 'login_buffer', 'unexpected host app id');
    return { loginBuffer, hostAppId };
}

function buildCredential(tokens: QbTokens, loginBuffer: string, hostAppId: string, observedAt: number): ChannelCredential {
    const ttl = tokens.expiresIn > 0 ? tokens.expiresIn : 7200;
    return {
        provider: 'qbbrowser',
        openid: tokens.openid,
        unionid: tokens.unionid,
        nickname: '',
        loginBuffer,
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        loginType: 'WX',
        expiresIn: ttl,
        expiresAt: observedAt + ttl * 1000,
        observedAt,
        hostAppId,
        providerData: { upstreamExpire: tokens.expiresIn },
    };
}

export const qbbrowserChannel: ScanChannel = {
    id: 'qbbrowser',
    label: 'QQ 浏览器',
    description: '微信扫码 · 支持微信续期',
    hostAppId: HOST_APP_ID,
    canRefresh: true,

    buildOAuth(): OAuthSpec {
        const state = crypto.randomBytes(16).toString('hex');
        const params = new URLSearchParams({
            appid: HOST_APP_ID,
            redirect_uri: REDIRECT_URI,
            response_type: 'code',
            scope: 'snsapi_login,snsapi_runtime_pcsdk',
            state,
            self_redirect: 'true',
        });
        return { url: `https://open.weixin.qq.com/connect/qrconnect?${params.toString()}`, state };
    },

    async exchange(code: string, ctx: ExchangeContext): Promise<ChannelCredential> {
        const timeout = ctx.timeoutMs ?? 35_000;
        if (!code || code.length > 4096) throw new ChannelExchangeError('qbbrowser', 'oauth_callback', 'invalid authorization code');
        const body = Buffer.concat([
            fieldBytes(2, fieldBytes(1, 'qb')),
            fieldBytes(3, code),
            fieldBytes(4, HOST_APP_ID),
        ]);
        const tokens = await wxAuth('WXAuth', body, '', timeout);
        const { loginBuffer, hostAppId } = await fetchBuffer(tokens.accessToken, timeout);
        return buildCredential(tokens, loginBuffer, hostAppId, Date.now());
    },

    async refresh(credential: ChannelCredential, ctx: RefreshContext): Promise<ChannelCredential> {
        const timeout = ctx.timeoutMs ?? 35_000;
        if (!credential.openid || !credential.refreshToken) {
            throw new ChannelExchangeError('qbbrowser', 'refresh_token', 'empty token');
        }
        const body = Buffer.concat([
            fieldBytes(2, fieldBytes(1, 'qb')),
            fieldBytes(3, credential.refreshToken),
            fieldBytes(4, HOST_APP_ID),
            fieldBytes(5, credential.openid),
        ]);
        const tokens = await wxAuth('RefreshToken', body, credential.openid, timeout);
        if (ctx.tokenOnly) {
            return { ...buildCredential(tokens, credential.loginBuffer, credential.hostAppId, Date.now()), unionid: credential.unionid };
        }
        const { loginBuffer, hostAppId } = await fetchBuffer(tokens.accessToken, timeout);
        return { ...buildCredential(tokens, loginBuffer, hostAppId, Date.now()), unionid: credential.unionid };
    },
};
