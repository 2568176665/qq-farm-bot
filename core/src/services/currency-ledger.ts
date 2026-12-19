import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const { getDataDir } = require('../config/runtime-paths');
const { CONFIG } = require('../config/config');
const { readJsonFile, writeJsonFileAtomic } = require('./json-db');
const { formatDateKeyInTimeZone } = require('../utils/utils');

export type LedgerCurrency = 'gold' | 'coupon' | 'diamond' | 'goldBean';

export const CURRENCIES: LedgerCurrency[] = ['gold', 'coupon', 'diamond', 'goldBean'];
export const CURRENCY_LABELS: Record<LedgerCurrency, string> = {
    gold: '金币',
    coupon: '点券',
    diamond: '钻石',
    goldBean: '金豆',
};

const RETENTION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const DAY_FILE = /^(\d{4}-\d{2}-\d{2})\.ndjson$/;

export interface CurrencyLedgerEntry {
    time: number;
    currency: LedgerCurrency;
    delta: number;
    balance: number;
    reason: string;
    source: string;
}

const METHOD_REASONS: Record<string, string> = {
    Sell: '出售果实',
    Harvest: '收获作物',
    BuyGoods: '商城购买',
    BuySeed: '购买种子',
    Plant: '种植',
    ClaimTaskReward: '领取任务奖励',
    ClaimIllustratedReward: '领取图鉴奖励',
    ClaimAllRewards: '一键领取奖励',
    SendGift: '赠送礼物',
    AcceptGift: '领取礼物',
    Operate: '活动操作',
    ClaimSettle: '游历结算',
    RanchService: '牧场操作',
};

const lastPrunedDay = new Map<string, string>();

function accountKey(accountId: string): string {
    const id = String(accountId || '').trim();
    if (/^[A-Za-z0-9_-]{1,64}$/.test(id)) return id;
    return crypto.createHash('sha256').update(id).digest('hex').slice(0, 32);
}

function ledgerDir(accountId: string, baseDir = getDataDir()): string {
    return path.join(baseDir, 'currency-ledger', accountKey(accountId));
}

function stateFile(accountId: string, baseDir = getDataDir()): string {
    return path.join(ledgerDir(accountId, baseDir), 'state.json');
}

function dateKeyOf(ts: number): string {
    return formatDateKeyInTimeZone(ts, CONFIG.timeZone);
}

export function describeReason(source?: string): string {
    const raw = String(source || '').trim();
    if (!raw) return '余额变化';
    const method = raw.split('.').pop() || raw;
    if (METHOD_REASONS[method]) return METHOD_REASONS[method];
    if (/Ranch/i.test(raw)) return '牧场操作';
    if (/Travel/i.test(raw)) return '宠物旅行';
    if (/Activity/i.test(raw)) return '活动操作';
    if (/Mall|Shop/i.test(raw)) return '商城交易';
    if (raw === 'login_sync') return '登录同步';
    if (raw === 'item_notify' || raw === 'basic_notify') return '余额推送';
    return method;
}

function pruneOldFiles(dir: string, accountId: string, now: number): void {
    const today = dateKeyOf(now);
    if (lastPrunedDay.get(accountId) === today) return;
    lastPrunedDay.set(accountId, today);
    if (!fs.existsSync(dir)) return;
    const cutoff = dateKeyOf(now - RETENTION_DAYS * DAY_MS);
    for (const file of fs.readdirSync(dir)) {
        const match = DAY_FILE.exec(file);
        if (match && match[1] < cutoff) {
            try { fs.unlinkSync(path.join(dir, file)); } catch {}
        }
    }
}

export function observeBalance(
    accountId: string | undefined,
    currency: LedgerCurrency,
    nextBalance: number,
    source = '',
    options: { baseDir?: string; now?: number; recordInitial?: boolean } = {},
): CurrencyLedgerEntry | null {
    const id = String(accountId || '').trim();
    if (!id || !CURRENCIES.includes(currency)) return null;
    if (!Number.isFinite(nextBalance) || nextBalance < 0) return null;

    const baseDir = options.baseDir || getDataDir();
    const now = options.now ?? Date.now();
    const dir = ledgerDir(id, baseDir);
    const sFile = stateFile(id, baseDir);
    const state: Record<string, number> = readJsonFile(sFile, () => ({})) || {};
    const hasPrev = Object.prototype.hasOwnProperty.call(state, currency) && Number.isFinite(state[currency]);
    const prev = hasPrev ? Number(state[currency]) : undefined;
    const balance = Math.round(nextBalance);

    if (prev === balance) return null;

    state[currency] = balance;
    try {
        writeJsonFileAtomic(sFile, state, 0, 0o600);
    } catch {
        return null;
    }

    if (prev === undefined && !options.recordInitial) return null;
    const delta = prev === undefined ? balance : balance - prev;
    if (delta === 0) return null;

    const entry: CurrencyLedgerEntry = {
        time: now,
        currency,
        delta,
        balance,
        reason: describeReason(source),
        source: String(source || ''),
    };
    try {
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        fs.appendFileSync(path.join(dir, `${dateKeyOf(now)}.ndjson`), `${JSON.stringify(entry)}\n`, { encoding: 'utf8', mode: 0o600 });
        pruneOldFiles(dir, id, now);
    } catch {}
    return entry;
}

export function readCurrencyLedger(
    accountId: string,
    options: { currency?: string; days?: number; limit?: number; baseDir?: string; now?: number } = {},
) {
    const now = options.now ?? Date.now();
    const days = Math.max(1, Math.min(RETENTION_DAYS, Math.floor(Number(options.days) || 7)));
    const limit = Math.max(1, Math.min(500, Math.floor(Number(options.limit) || 200)));
    const filterCurrency = CURRENCIES.includes(options.currency as LedgerCurrency) ? (options.currency as LedgerCurrency) : '';
    const dir = ledgerDir(accountId, options.baseDir || getDataDir());
    const startKey = dateKeyOf(now - (days - 1) * DAY_MS);

    const all: CurrencyLedgerEntry[] = [];
    if (fs.existsSync(dir)) {
        const files = fs.readdirSync(dir)
            .filter(file => {
                const match = DAY_FILE.exec(file);
                return match && match[1] >= startKey;
            })
            .sort()
            .reverse();
        for (const file of files) {
            let content = '';
            try { content = fs.readFileSync(path.join(dir, file), 'utf8'); } catch { continue; }
            for (const line of content.split('\n')) {
                if (!line.trim()) continue;
                try {
                    const row = JSON.parse(line);
                    if (!row || !CURRENCIES.includes(row.currency) || !Number.isFinite(row.delta)) continue;
                    all.push(row);
                } catch {}
            }
        }
    }

    all.sort((a, b) => Number(b.time || 0) - Number(a.time || 0));
    const filtered = filterCurrency ? all.filter(row => row.currency === filterCurrency) : all;

    const summary: Record<LedgerCurrency, { income: number; expense: number; net: number; count: number }> = {
        gold: { income: 0, expense: 0, net: 0, count: 0 },
        coupon: { income: 0, expense: 0, net: 0, count: 0 },
        diamond: { income: 0, expense: 0, net: 0, count: 0 },
        goldBean: { income: 0, expense: 0, net: 0, count: 0 },
    };
    for (const row of all) {
        const bucket = summary[row.currency];
        if (!bucket) continue;
        if (row.delta > 0) bucket.income += row.delta;
        else bucket.expense += Math.abs(row.delta);
        bucket.net += row.delta;
        bucket.count += 1;
    }

    const latestBalances: Record<string, number> = readJsonFile(stateFile(accountId, options.baseDir || getDataDir()), () => ({})) || {};

    return {
        entries: filtered.slice(0, limit),
        total: filtered.length,
        summary,
        balances: latestBalances,
    };
}
