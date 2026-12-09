export {};
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { getDataDir } = require('../config/runtime-paths');
const { getSystemDateKey, logWarn } = require('../utils/utils');

function directory(accountId: string): string {
    return path.join(getDataDir(), 'operation-ledger', createHash('sha256').update(accountId).digest('hex'));
}

function recordLedger(space: 'farm' | 'ranch', action: string, label: string, details: any = {}): void {
    const accountId = String(process.env.FARM_ACCOUNT_ID || '').trim();
    if (!accountId) return;
    try {
        const now = Date.now();
        const dir = directory(accountId);
        fs.mkdirSync(dir, { recursive: true });
        fs.appendFileSync(path.join(dir, `${getSystemDateKey(now)}.ndjson`), `${JSON.stringify({ time: now, space, action, label, ...details })}\n`, 'utf8');
        const oldest = getSystemDateKey(now - 30 * 86400000);
        for (const name of fs.readdirSync(dir)) {
            if (/^\d{4}-\d{2}-\d{2}\.ndjson$/.test(name) && name.slice(0, 10) < oldest) fs.unlinkSync(path.join(dir, name));
        }
    } catch (error: any) {
        logWarn('流水', `操作记录写入失败：${error.message}`);
    }
}

function readLedger(accountId: string, space: string, days: number = 7, limit: number = 200): any[] {
    if (!accountId || !['farm', 'ranch'].includes(space)) throw new Error('流水查询参数无效');
    const dir = directory(accountId);
    if (!fs.existsSync(dir)) return [];
    const now = Date.now();
    const start = getSystemDateKey(now - (Math.min(30, Math.max(1, Math.floor(days) || 7)) - 1) * 86400000);
    const end = getSystemDateKey(now);
    const max = Math.min(500, Math.max(1, Math.floor(limit) || 200));
    const entries: any[] = [];
    const files = fs.readdirSync(dir).filter((name: string) => /^\d{4}-\d{2}-\d{2}\.ndjson$/.test(name) && name.slice(0, 10) >= start && name.slice(0, 10) <= end).sort().reverse();
    for (const name of files) {
        const lines = fs.readFileSync(path.join(dir, name), 'utf8').split('\n');
        for (let i = lines.length - 1; i >= 0 && entries.length < max; i--) {
            if (!lines[i]) continue;
            try {
                const entry = JSON.parse(lines[i]);
                if (entry.space === space) entries.push(entry);
            } catch { /* 忽略中断写入留下的不完整记录。 */ }
        }
        if (entries.length >= max) break;
    }
    return entries;
}

module.exports = { recordLedger, readLedger };
