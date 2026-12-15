export {};

import type { ChannelId } from './channels/types';
import { ChannelExchangeError } from './channels/types';

/**
 * 扫码渠道健康状态：某个渠道一旦被微信授权网关明确拒绝（403/-107 等），
 * 在冷却期内不再作为默认渠道、自动回退时也会跳过，避免用户反复扫到必然失败的二维码。
 * 状态落盘到 data/wx-channel-health.json，容器重启后冷却期仍然生效。
 */

const COOLDOWN_MS = 30 * 60 * 1000;
const { ensureDataDir, getDataFile } = require('../../config/runtime-paths');
const { readJsonFile, writeJsonFileAtomic } = require('../json-db');

interface FailureRecord {
    until: number;
    reason: string;
    failures: number;
    at: number;
}

let cache: Record<string, FailureRecord> | null = null;

function filePath(): string {
    return getDataFile('wx-channel-health.json');
}

function load(): Record<string, FailureRecord> {
    if (cache) return cache;
    const raw = readJsonFile(filePath(), () => ({ channels: {} }));
    const channels = raw && typeof raw === 'object' && raw.channels && typeof raw.channels === 'object' ? raw.channels : {};
    const now = Date.now();
    const loaded: Record<string, FailureRecord> = {};
    for (const [id, value] of Object.entries(channels as Record<string, any>)) {
        const until = Number(value?.until);
        if (!Number.isFinite(until) || until <= now) continue;
        loaded[id] = {
            until,
            reason: String(value?.reason || '微信授权被拒绝'),
            failures: Number(value?.failures) || 1,
            at: Number(value?.at) || now,
        };
    }
    cache = loaded;
    return cache;
}

function save(): void {
    try {
        ensureDataDir();
        writeJsonFileAtomic(filePath(), { channels: cache || {} });
    } catch {
        // 健康状态只是加速恢复的缓存，写盘失败不影响本次流程。
    }
}

/** 渠道层「账号/入口被微信拒绝」类失败：不是参数写错，换时间或换渠道才有用。 */
export function isChannelRejection(error: unknown): boolean {
    if (!(error instanceof ChannelExchangeError)) return false;
    if (error.stage !== 'oauth_callback') return false;
    if (error.code === -107 || error.code === -109) return true;
    return /HTTP 403/.test(error.message);
}

export interface ChannelHealth {
    healthy: boolean;
    reason: string;
    retryAt: number;
    failures: number;
}

export function channelHealth(channelId: ChannelId | string, now = Date.now()): ChannelHealth {
    const records = load();
    const record = records[String(channelId)];
    if (!record) return { healthy: true, reason: '', retryAt: 0, failures: 0 };
    if (record.until <= now) {
        delete records[String(channelId)];
        save();
        return { healthy: true, reason: '', retryAt: 0, failures: 0 };
    }
    return { healthy: false, reason: record.reason, retryAt: record.until, failures: record.failures };
}

export function isChannelHealthy(channelId: ChannelId | string, now = Date.now()): boolean {
    return channelHealth(channelId, now).healthy;
}

export function markChannelFailure(channelId: ChannelId | string, reason = '微信授权被拒绝'): ChannelHealth {
    const records = load();
    const key = String(channelId);
    const now = Date.now();
    const previous = records[key];
    const record: FailureRecord = {
        until: now + COOLDOWN_MS,
        reason: String(reason || '微信授权被拒绝').slice(0, 120),
        failures: (previous ? previous.failures : 0) + 1,
        at: now,
    };
    records[key] = record;
    save();
    return { healthy: false, reason: record.reason, retryAt: record.until, failures: record.failures };
}

export function markChannelSuccess(channelId: ChannelId | string): void {
    const records = load();
    if (!records[String(channelId)]) return;
    delete records[String(channelId)];
    save();
}

/** 测试用：清空内存缓存（可选删除落盘文件）。 */
export function resetChannelHealthCache(): void {
    cache = null;
}
