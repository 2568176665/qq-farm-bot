export {};
const fs = require('node:fs');
const path = require('node:path');
const { sendMsgAsync } = require('../utils/network');
const { getDataDir } = require('../config/runtime-paths');

/**
 * 任意协议裸发探测（默认关闭，需在数据目录显式创建 debug_proto.on 开启）。
 */
function getSwitchFile(): string {
    return path.join(getDataDir(), 'debug_proto.on');
}

function isDebugProtoEnabled(): boolean {
    try {
        return fs.existsSync(getSwitchFile());
    } catch {
        return false;
    }
}

function normalizeHex(input: unknown): Buffer {
    const s = String(input || '').replace(/[^0-9a-fA-F]/g, '');
    if (s.length % 2 !== 0) throw new Error('payloadHex 长度必须是偶数');
    return Buffer.from(s, 'hex');
}

interface DebugProtoPayload {
    service?: string;
    method?: string;
    payloadHex?: string;
    timeoutMs?: number;
}

interface DebugProtoResult {
    service: string;
    method: string;
    sentLen: number;
    sentHex: string;
    replyLen: number;
    replyHex: string;
    replyB64: string;
    elapsedMs: number;
    serverErrorCode: number;
    serverErrorMessage: string;
}

async function sendRawProto(payload: DebugProtoPayload = {}): Promise<DebugProtoResult> {
    if (!isDebugProtoEnabled()) {
        const err: any = new Error('调试协议接口未开启（需在数据目录创建 debug_proto.on）');
        err.code = 'DEBUG_PROTO_DISABLED';
        throw err;
    }

    const service = String(payload.service || '').trim();
    const method = String(payload.method || '').trim();
    if (!service || !method) throw new Error('缺少 service 或 method');
    if (!/^[A-Za-z0-9_.]+$/.test(service) || !/^[A-Za-z0-9_]+$/.test(method)) {
        throw new Error('service / method 含非法字符');
    }

    const body = payload.payloadHex ? normalizeHex(payload.payloadHex) : Buffer.alloc(0);
    const timeoutMs = Math.min(Math.max(Number(payload.timeoutMs) || 20000, 1000), 60000);
    const started = Date.now();

    let reply = Buffer.alloc(0);
    let serverErrorCode = 0;
    let serverErrorMessage = '';
    try {
        const sent = await sendMsgAsync(service, method, body, timeoutMs);
        reply = Buffer.from(sent.body || []);
        serverErrorCode = Number((sent.meta && sent.meta.error_code) || 0);
    } catch (e: any) {
        if (e && e.name === 'GatewayError') {
            serverErrorCode = Number(e.code) || 0;
            serverErrorMessage = String(e.errorMessage || '');
        } else {
            throw e;
        }
    }

    return {
        service,
        method,
        sentLen: body.length,
        sentHex: body.toString('hex'),
        replyLen: reply.length,
        replyHex: reply.toString('hex'),
        replyB64: reply.toString('base64'),
        elapsedMs: Date.now() - started,
        serverErrorCode,
        serverErrorMessage,
    };
}

module.exports = { sendRawProto, isDebugProtoEnabled, getSwitchFile, normalizeHex };
