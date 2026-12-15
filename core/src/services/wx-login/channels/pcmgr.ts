export {};

import crypto from 'node:crypto';
import { httpRequest, parseJson } from './http';
import { decodeField, fieldBytes, fieldVarint } from './protobuf';
import type { ChannelCredential, ExchangeContext, OAuthSpec, RefreshContext, ScanChannel } from './types';
import { ChannelExchangeError, loginBufferHostAppId } from './types';

const HOST_APP_ID = 'wx5cd60c5d4817a188';
const REDIRECT_URI = 'https://security.guanjia.qq.com/login';
const EXCHANGE_URL = 'https://jprx.m.qq.com/data/3078/forward';
const NATIVE_URL = 'http://conna.gj.qq.com/';
const NATIVE_PUBLIC_KEY = 'MIGJAoGBAL6yyUhfCwUl37nvZ1Y3wqLxdIeuM1HegcWfoyWW9TJ3PF/Y8VSgdyuJjsN14F608TG5SlGagfT+i3j7JMqKI/Bq6F+nMISkgvMtrQ5NDsbGwerhop1R3MRxIjkNW4ZBtkElF3QbR41K1vpXRtl1goTbL1YTEm75EHNlFoDBIverAgMBAAE=';
const CMD_BOOTSTRAP = 395;
const CMD_GET_LOGIN_BUFFER = 20138;
const CMD_RENEW = 20042;
const PACKET_HEADER = 56;
const INNER_HEADER = 64;
const SERVICE = 'thisisjustatestaccount';
const PRODUCT_VERSION = 30865;
const DEFAULT_RENEW_INTERVAL = 86_400;

interface ProtoValue {
    wire: number;
    n?: bigint;
    b?: Buffer;
}

/** 解析 protobuf 消息；pcmgr 的协议不允许任何字段重复。 */
function parseMessage(raw: Buffer): Map<number, ProtoValue> {
    const fields = new Map<number, ProtoValue>();
    let offset = 0;
    while (offset < raw.length) {
        const entry = decodeField(raw, offset);
        offset = entry.next;
        if (fields.has(entry.field)) throw new Error('the PC Manager message repeats a field');
        fields.set(entry.field, { wire: entry.wire, n: entry.n, b: entry.b });
    }
    return fields;
}

function intOf(fields: Map<number, ProtoValue>, field: number): bigint {
    const value = fields.get(field);
    return value?.wire === 0 && value.n !== undefined ? value.n : 0n;
}

function blobOf(fields: Map<number, ProtoValue>, field: number): Buffer {
    const value = fields.get(field);
    return value?.wire === 2 && value.b ? value.b : Buffer.alloc(0);
}

/** 官方续期策略：未知间隔按每日检查，已知间隔取半，小于 15 天则 60 秒后复查。 */
function renewDelay(interval: number): number {
    if (!Number.isFinite(interval) || interval <= 0) return DEFAULT_RENEW_INTERVAL;
    if (interval < 15 * 86400) return 60;
    return Math.floor(interval / 2);
}

function packetHeader(cmd: number, seq: number, size: number): Buffer {
    const header = Buffer.alloc(PACKET_HEADER);
    header.writeUInt16BE(11, 0);
    header.writeUInt16BE(cmd, 2);
    header.writeUInt16BE(PACKET_HEADER, 4);
    header.writeUInt16BE(0x5200, 6);
    header.writeUInt32BE(size >>> 0, 8);
    header.writeUInt32BE(seq >>> 0, 12);
    header.writeUInt16BE(1, 40);
    return header;
}

function nonceFor(iv: Buffer, seq: number, response: boolean): Buffer {
    const nonce = Buffer.from(iv);
    const offset = response ? 4 : 0;
    const current = nonce.readUInt32LE(offset);
    nonce.writeUInt32LE((current + (seq >>> 0)) >>> 0, offset);
    return nonce;
}

function sealGcm(key: Buffer, iv: Buffer, seq: number, response: boolean, plain: Buffer): Buffer {
    const cipher = crypto.createCipheriv('aes-128-gcm', key, nonceFor(iv, seq, response));
    return Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
}

function openGcm(key: Buffer, iv: Buffer, seq: number, response: boolean, sealed: Buffer): Buffer {
    if (sealed.length < 16) throw new Error('the PC Manager answer is truncated');
    const decipher = crypto.createDecipheriv('aes-128-gcm', key, nonceFor(iv, seq, response));
    decipher.setAuthTag(sealed.subarray(sealed.length - 16));
    return Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - 16)), decipher.final()]);
}

/** 校验外层包头，解密并按内层 64 字节头校验命令/序号，返回业务体。 */
function openPacket(raw: Buffer, key: Buffer, iv: Buffer, cmd: number, seq: number): Buffer {
    if (raw.length < PACKET_HEADER || raw.length > 2_000_000) throw new Error('the PC Manager answer is not a packet');
    if (raw.readUInt16BE(0) !== 11 || raw.readUInt16BE(2) !== cmd || raw.readUInt16BE(4) !== PACKET_HEADER
        || raw.readUInt32BE(8) !== raw.length || raw.readUInt32BE(12) !== (seq >>> 0)) {
        throw new Error('the PC Manager answer does not match the request');
    }
    const sealed = Buffer.concat([raw.subarray(PACKET_HEADER), raw.subarray(24, 40)]);
    const plain = openGcm(key, iv, seq, true, sealed);
    if (plain.length < INNER_HEADER || plain.readUInt16BE(0) !== 11 || plain.readUInt16BE(2) !== cmd
        || plain.readUInt32BE(4) !== (seq >>> 0)) {
        throw new Error('the PC Manager answer is not the expected command');
    }
    const declared = plain.readUInt32BE(8);
    if (declared !== plain.length && !(cmd === CMD_BOOTSTRAP && declared === INNER_HEADER)) {
        throw new Error('the PC Manager answer has a bad length');
    }
    return plain.subarray(INNER_HEADER);
}

/** 引导请求里的键值条目：tag、kind=14（变长）、flag=1、u32 长度、值。 */
function putBlob(parts: Buffer[], tag: number, value: Buffer): void {
    const header = Buffer.alloc(7);
    header[0] = tag;
    header[1] = 14;
    header[2] = 1;
    header.writeUInt32BE(value.length, 3);
    parts.push(header, value);
}

/** 解析引导回复的键值表：u32 条数，每条 name、kind、flag、定长或定长前缀的值。 */
function parseKV(raw: Buffer): Map<string, Buffer> {
    if (raw.length < 4) throw new Error('the PC Manager bootstrap is truncated');
    const count = raw.readUInt32BE(0);
    if (count > 64) throw new Error('the PC Manager bootstrap is oversized');
    const widths = [0, 1, 1, 2, 2, 4, 4, 8, 8, 4, 8, 16, 20, -1, -1, -1, -1, 4, -1, 0];
    const values = new Map<string, Buffer>();
    let at = 4;
    const take = (length: number): Buffer => {
        if (length < 0 || at + length > raw.length) throw new Error('the PC Manager bootstrap value is truncated');
        const slice = raw.subarray(at, at + length);
        at += length;
        return slice;
    };
    for (let i = 0; i < count; i++) {
        const size = take(2).readUInt16BE(0);
        if (size < 1 || size > 128) throw new Error('the PC Manager bootstrap key is invalid');
        const name = take(size).toString('utf8').replace(/\0+$/, '');
        const kind = take(2)[0];
        const width = widths[kind];
        if (width === undefined) throw new Error('the PC Manager bootstrap has an invalid type');
        const length = width > 0 ? width : take(4).readUInt32BE(0);
        if (values.has(name)) throw new Error('the PC Manager bootstrap repeats a key');
        values.set(name, Buffer.from(take(length)));
    }
    if (at !== raw.length) throw new Error('the PC Manager bootstrap has trailing data');
    return values;
}

async function postNative(packet: Buffer, timeout: number, stage: string): Promise<Buffer> {
    let response;
    try {
        response = await httpRequest(NATIVE_URL, null, {
            method: 'POST',
            body: packet,
            timeout,
            followRedirects: false,
            headers: { 'Content-Type': 'application/octet-stream' },
        });
    } catch (error: any) {
        throw new ChannelExchangeError('pcmgr', stage, `transport failed: ${String(error?.message || error).slice(0, 80)}`);
    }
    if (response.status !== 200) throw new ChannelExchangeError('pcmgr', stage, `HTTP ${response.status}`);
    if (response.body.length > 2_000_000) throw new ChannelExchangeError('pcmgr', stage, 'answer oversized');
    return response.body;
}

/** 一次业务调用：RSA 引导换会话密钥，再用 AES-GCM 包住业务请求。 */
async function callNative(cmd: number, guid: Buffer, request: Buffer, timeout: number, stage: string): Promise<Buffer> {
    if (guid.length !== 16 || request.length > 1_000_000) {
        throw new ChannelExchangeError('pcmgr', stage, 'malformed call');
    }
    const seed = crypto.randomBytes(48);
    const key = seed.subarray(0, 16);
    const iv = seed.subarray(16, 28);
    const seq = (seed.readUInt32LE(28) & 0x7ffffffe) >>> 0;

    const authParts: Buffer[] = [Buffer.from([0, 0, 0, 5])];
    putBlob(authParts, 1, key);
    putBlob(authParts, 2, iv);
    const seqBytes = Buffer.alloc(4);
    seqBytes.writeUInt32LE(seq, 0);
    authParts.push(Buffer.from([3, 6, 1]), seqBytes, Buffer.from([4, 8, 1]), Buffer.alloc(8));
    putBlob(authParts, 5, guid);
    const auth = Buffer.concat(authParts);

    let sealed: Buffer;
    try {
        const publicKey = crypto.createPublicKey({
            key: Buffer.from(NATIVE_PUBLIC_KEY, 'base64'),
            format: 'der',
            type: 'pkcs1',
        });
        sealed = crypto.publicEncrypt({ key: publicKey, padding: crypto.constants.RSA_PKCS1_PADDING }, auth);
    } catch {
        throw new ChannelExchangeError('pcmgr', stage, 'bootstrap encryption failed');
    }
    const bootstrapRaw = await postNative(Buffer.concat([packetHeader(CMD_BOOTSTRAP, seq, PACKET_HEADER + sealed.length), sealed]), timeout, stage);
    let bootstrapPlain: Buffer;
    try {
        bootstrapPlain = openPacket(bootstrapRaw, key, iv, CMD_BOOTSTRAP, seq);
    } catch (error: any) {
        throw new ChannelExchangeError('pcmgr', stage, String(error?.message || error));
    }
    let bootstrap: Map<string, Buffer>;
    try {
        bootstrap = parseKV(bootstrapPlain);
    } catch (error: any) {
        throw new ChannelExchangeError('pcmgr', stage, String(error?.message || error));
    }
    const ret = bootstrap.get('ret');
    if (!ret || ret.length !== 4 || ret.readUInt32LE(0) !== 0) {
        throw new ChannelExchangeError('pcmgr', stage, 'bootstrap rejected');
    }
    const sessionKey = bootstrap.get('session_key');
    const sessionIv = bootstrap.get('session_aes_iv');
    const sessionId = bootstrap.get('session_id');
    if (!sessionKey || sessionKey.length !== 16 || !sessionIv || sessionIv.length !== 12 || !sessionId || sessionId.length !== 8) {
        throw new ChannelExchangeError('pcmgr', stage, 'bootstrap missing session');
    }

    const nextSeq = (seq + 1) >>> 0;
    const head = Buffer.concat([
        fieldBytes(1, guid),
        fieldBytes(2, Buffer.alloc(0)),
        fieldBytes(3, SERVICE),
    ]);
    const body = Buffer.concat([
        fieldVarint(1, nextSeq),
        fieldVarint(2, cmd),
        fieldBytes(3, head),
        fieldBytes(4, request),
    ]);
    const inner = Buffer.alloc(INNER_HEADER);
    inner.writeUInt16BE(11, 0);
    inner.writeUInt16BE(cmd, 2);
    inner.writeUInt32BE(nextSeq, 4);
    inner.writeUInt32BE(INNER_HEADER + body.length, 8);
    inner.writeUInt32BE(2010, 12);
    inner.writeUInt32BE(nextSeq, 36);
    inner.writeUInt32BE(PRODUCT_VERSION, 40);
    inner.writeUInt16BE(1, 60);
    const fullSealed = sealGcm(sessionKey, sessionIv, nextSeq, false, Buffer.concat([inner, body]));
    const ciphertext = fullSealed.subarray(0, fullSealed.length - 16);
    const tag = fullSealed.subarray(fullSealed.length - 16);
    const outer = packetHeader(cmd, nextSeq, PACKET_HEADER + ciphertext.length);
    sessionId.copy(outer, 16);
    tag.copy(outer, 24);
    const raw = await postNative(Buffer.concat([outer, ciphertext]), timeout, stage);
    let plain: Buffer;
    try {
        plain = openPacket(raw, sessionKey, sessionIv, cmd, nextSeq);
    } catch (error: any) {
        throw new ChannelExchangeError('pcmgr', stage, String(error?.message || error));
    }
    let envelope: Map<number, ProtoValue>;
    let response: Map<number, ProtoValue>;
    try {
        envelope = parseMessage(plain);
        if (intOf(envelope, 2) !== BigInt(cmd)) throw new Error('the PC Manager answer is for another command');
        response = parseMessage(blobOf(envelope, 3));
    } catch (error: any) {
        throw new ChannelExchangeError('pcmgr', stage, String(error?.message || error));
    }
    if (intOf(response, 1) !== BigInt(nextSeq)) throw new ChannelExchangeError('pcmgr', stage, 'wrong sequence');
    const code2 = intOf(response, 2);
    const code3 = intOf(response, 3);
    if (code2 !== 0n || code3 !== 0n) {
        const code = Number(code2 !== 0n ? code2 : code3);
        throw new ChannelExchangeError('pcmgr', stage, `command ${cmd} rejected`, Number.isSafeInteger(code) ? code : null);
    }
    const data = blobOf(response, 4);
    if (!data.length) throw new ChannelExchangeError('pcmgr', stage, 'answer has no data');
    return data;
}

function guidBuffer(clientGuid: string): Buffer {
    if (!/^[0-9a-f]{32}$/.test(clientGuid)) throw new ChannelExchangeError('pcmgr', 'oauth_callback', 'invalid client guid');
    return Buffer.from(clientGuid, 'hex');
}

interface PcmgrCredentialData {
    accountId: number;
    clientGuid: string;
    renewInterval: number;
}

function credentialData(providerData: Record<string, any> | undefined, refreshToken: string, guidFallback: string): PcmgrCredentialData {
    const accountId = Number(providerData?.accountId);
    const clientGuid = String(providerData?.clientGuid || guidFallback || '').trim().toLowerCase();
    const renewInterval = Number(providerData?.renewInterval) || 0;
    if (!Number.isSafeInteger(accountId) || accountId <= 0 || !refreshToken || refreshToken.length > 1024 || !/^[0-9a-f]{32}$/.test(clientGuid)) {
        throw new ChannelExchangeError('pcmgr', 'refresh_token', 'incomplete credentials');
    }
    return { accountId, clientGuid, renewInterval };
}

async function fetchLoginBuffer(accountId: number, loginKey: string, clientGuid: string, timeout: number): Promise<{ loginBuffer: string; hostAppId: string }> {
    const request = Buffer.concat([
        fieldVarint(1, accountId),
        fieldBytes(2, loginKey),
        fieldBytes(3, clientGuid),
    ]);
    const raw = await callNative(CMD_GET_LOGIN_BUFFER, guidBuffer(clientGuid), request, timeout, 'login_buffer');
    let answer: Map<number, ProtoValue>;
    try {
        answer = parseMessage(raw);
    } catch (error: any) {
        throw new ChannelExchangeError('pcmgr', 'login_buffer', String(error?.message || error));
    }
    const code = intOf(answer, 1);
    if (code !== 0n) {
        throw new ChannelExchangeError('pcmgr', 'login_buffer', 'credential response rejected', Number(code));
    }
    const loginBuffer = blobOf(answer, 3).toString('utf8').trim();
    if (!loginBuffer) throw new ChannelExchangeError('pcmgr', 'login_buffer', 'missing login buffer');
    const hostAppId = loginBufferHostAppId(loginBuffer);
    if (!hostAppId) throw new ChannelExchangeError('pcmgr', 'login_buffer', 'unreadable login buffer');
    if (hostAppId !== HOST_APP_ID) throw new ChannelExchangeError('pcmgr', 'login_buffer', 'unexpected host app id');
    return { loginBuffer, hostAppId };
}

function numberFromJson(value: unknown): number {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) return Number(value.trim());
    return 0;
}

function scopeAllows(raw: unknown): boolean {
    if (typeof raw === 'string') return raw.split(',').some(part => part.trim() === 'snsapi_runtime_pcsdk');
    if (Array.isArray(raw)) return raw.some(part => typeof part === 'string' && part.trim() === 'snsapi_runtime_pcsdk');
    return false;
}

export const pcmgrChannel: ScanChannel = {
    id: 'pcmgr',
    label: '电脑管家',
    description: '微信扫码 · 支持原生续期',
    hostAppId: HOST_APP_ID,
    canRefresh: true,

    buildOAuth(): OAuthSpec {
        const clientGuid = crypto.randomBytes(16).toString('hex');
        const params = new URLSearchParams({
            appid: HOST_APP_ID,
            redirect_uri: REDIRECT_URI,
            response_type: 'code',
            scope: 'snsapi_login,snsapi_runtime_pcsdk',
            state: '233',
            self_redirect: 'true',
        });
        return { url: `https://open.weixin.qq.com/connect/qrconnect?${params.toString()}`, state: '233', data: { clientGuid } };
    },

    async exchange(code: string, ctx: ExchangeContext): Promise<ChannelCredential> {
        const timeout = ctx.timeoutMs ?? 35_000;
        const clientGuid = String(ctx.data?.clientGuid || '').trim().toLowerCase();
        if (!code || !code.trim()) throw new ChannelExchangeError('pcmgr', 'oauth_callback', 'authorization code missing');
        if (!/^[0-9a-f]{32}$/.test(clientGuid)) throw new ChannelExchangeError('pcmgr', 'oauth_callback', 'invalid client guid');
        const body = JSON.stringify({ req: { platType: 3, loginAccType: 32, authCode: code, clientGuid } });
        const response = await httpRequest(EXCHANGE_URL, null, {
            method: 'POST',
            body,
            timeout,
            headers: { 'Content-Type': 'application/json' },
        });
        if (response.status !== 200) throw new ChannelExchangeError('pcmgr', 'oauth_callback', `HTTP ${response.status}`);
        let data: any;
        try {
            data = parseJson(response.body);
        } catch {
            throw new ChannelExchangeError('pcmgr', 'oauth_callback', 'invalid JSON response');
        }
        const gateway = data?.ret;
        const resp = data?.data?.resp;
        const business = resp?.retCode;
        if (gateway === undefined || business === undefined) throw new ChannelExchangeError('pcmgr', 'oauth_callback', 'missing result');
        if (numberFromJson(gateway) !== 0 || numberFromJson(business) !== 0) {
            throw new ChannelExchangeError('pcmgr', 'oauth_callback', `rejected gateway=${numberFromJson(gateway)} business=${numberFromJson(business)}`, numberFromJson(business));
        }
        if (!scopeAllows(resp?.wxscope)) throw new ChannelExchangeError('pcmgr', 'oauth_callback', 'authorization missing mini-program scope');
        const accountId = numberFromJson(resp?.accountId);
        const loginKey = String(resp?.loginkey || '');
        let renewInterval = numberFromJson(resp?.renewalTime);
        if (!Number.isFinite(renewInterval) || renewInterval < 0 || renewInterval > 365 * 86400) renewInterval = 0;
        if (!Number.isSafeInteger(accountId) || accountId <= 0 || !loginKey || loginKey.length > 1024) {
            throw new ChannelExchangeError('pcmgr', 'oauth_callback', 'unusable credentials');
        }
        const third = resp?.thirdPartyAccInfo || {};
        const openid = String(third.bindAccount || '').trim() || `pcmgr:${accountId}`;
        const timeoutMs = timeout;
        const { loginBuffer, hostAppId } = await fetchLoginBuffer(accountId, loginKey, clientGuid, timeoutMs);
        const now = Date.now();
        const ttl = renewDelay(renewInterval);
        return {
            provider: 'pcmgr',
            openid,
            unionid: String(third.unionId || ''),
            nickname: String(third.nickName || ''),
            loginBuffer,
            accessToken: '',
            refreshToken: loginKey,
            loginType: 'WX',
            expiresIn: ttl,
            expiresAt: now + ttl * 1000,
            observedAt: now,
            hostAppId,
            providerData: { accountId, clientGuid, renewInterval, avatar: String(third.headUrl || '') },
        };
    },

    async refresh(credential: ChannelCredential, ctx: RefreshContext): Promise<ChannelCredential> {
        const timeout = ctx.timeoutMs ?? 35_000;
        const data = credentialData(credential.providerData, credential.refreshToken, '');
        const request = Buffer.concat([
            fieldVarint(1, 2),
            fieldVarint(2, data.accountId),
            fieldBytes(3, credential.refreshToken),
            fieldBytes(4, data.clientGuid),
        ]);
        const raw = await callNative(CMD_RENEW, guidBuffer(data.clientGuid), request, timeout, 'refresh_token');
        let answer: Map<number, ProtoValue>;
        try {
            answer = parseMessage(raw);
        } catch (error: any) {
            throw new ChannelExchangeError('pcmgr', 'refresh_token', String(error?.message || error));
        }
        const code = intOf(answer, 1);
        if (code !== 0n) throw new ChannelExchangeError('pcmgr', 'refresh_token', 'renewal rejected', Number(code));
        if (intOf(answer, 2) !== 2n || Number(intOf(answer, 3)) !== data.accountId) {
            throw new ChannelExchangeError('pcmgr', 'refresh_token', 'renewal identity mismatch');
        }
        const newKey = blobOf(answer, 4).toString('utf8');
        const intervalRaw = Number(intOf(answer, 5));
        const renewInterval = Number.isFinite(intervalRaw) && intervalRaw >= 0 && intervalRaw <= 365 * 86400 ? intervalRaw : 0;
        if (!newKey || newKey.length > 1024) throw new ChannelExchangeError('pcmgr', 'refresh_token', 'renewal missing key');
        const now = Date.now();
        const ttl = renewDelay(renewInterval);
        const rotated: ChannelCredential = {
            ...credential,
            refreshToken: newKey,
            expiresIn: ttl,
            expiresAt: now + ttl * 1000,
            observedAt: now,
            providerData: { ...(credential.providerData || {}), accountId: data.accountId, clientGuid: data.clientGuid, renewInterval },
        };
        if (ctx.onRotated) await ctx.onRotated(rotated);
        if (ctx.tokenOnly) return rotated;
        try {
            const { loginBuffer, hostAppId } = await fetchLoginBuffer(data.accountId, newKey, data.clientGuid, timeout);
            return { ...rotated, loginBuffer, hostAppId };
        } catch (error: any) {
            // 续期已轮换 loginKey：即使后续取票据失败，也必须让调用方把新 key 落盘。
            error.rotated = rotated;
            throw error;
        }
    },
};
