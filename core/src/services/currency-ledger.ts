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

const RECENT_WINDOW_MS = 2000;
/** 只读/心跳/纯状态标记方法；不含 Refresh 一刀切（RefreshShopBuy 是真花钱购买），RefreshShopInfo 单独列出。 */
const READ_ONLY_METHOD = /^(Get|All|Query|List|Fetch|Load|Check|Heartbeat|Sync|Ping|Bag|ShopInfo|TaskInfo|CareerInfoGet|AntiData|Mark|Set|Clear|Report|ClientReport|Request)/;
const NON_MONETARY_REFRESH_METHODS = new Set(['RefreshShopInfo', 'RefreshVipInfo']);
const ASCII_IDENTIFIER = /^[A-Za-z][A-Za-z0-9_.]*$/;

/** 已登记的写方法（Service.Method → 稳定中文标签）；只放真实可能涉及货币变动的方法。 */
const METHOD_LABELS: Record<string, string> = {
    'PlantService.Harvest': '收获作物',
    'PlantService.Plant': '种植',
    'PlantService.Fertilize': '施肥',
    'PlantService.RemovePlant': '铲除作物',
    'PlantService.Reclaim': '开垦土地',
    'PlantService.UnlockLand': '解锁土地',
    'ShopService.BuyGoods': '商店购买',
    'ShopService.RefreshShopBuy': '稀有商店购买',
    'ShopService.RotationBuyGoods': '集市购买',
    'ShopService.RefreshVipBuy': '会员商店购买',
    'MallService.BuyGoods': '商城购买',
    'TaskService.ClaimTaskReward': '领取任务奖励',
    'TaskService.BatchClaimTaskReward': '批量领取任务奖励',
    'TaskService.ClaimAllRewards': '一键领取任务奖励',
    'IllustratedService.ClaimReward': '领取图鉴奖励',
    'IllustratedService.ClaimIllustratedReward': '领取图鉴奖励',
    'IllustratedService.ClaimAllRewards': '一键领取图鉴奖励',
    'CollectionService.UpgradeCollection': '藏品激活/升星',
    'CollectionService.ClaimCollectionReward': '领取藏品评分奖励',
    'CollectionService.SwitchSceneDisplay': '更换展台藏品',
    'ItemService.UseItem': '使用道具',
    'ItemService.SellItem': '出售物品',
    'ItemService.Sell': '出售物品',
    'ItemService.ExchangeItem': '道具兑换',
    'ItemService.BatchUseItem': '批量使用道具',
    'ItemService.ClaimWarehouseReward': '领取仓库奖励',
    'EmailService.ClaimAttachment': '领取邮件附件',
    'EmailService.ClaimAllAttachment': '一键领取邮件附件',
    'FriendService.SendGift': '赠送好友礼物',
    'FriendService.AcceptGift': '领取好友礼物',
    'InteractService.Steal': '偷菜收获',
    'CloseFriendService.ApplyCloseFriend': '申请密友关系',
    'CloseFriendService.AcceptCloseFriend': '接受密友申请',
    'CloseFriendService.ClaimCloseFriendReward': '领取密友奖励',
    'CloseFriendService.SendCloseFriendGift': '赠送密友礼物',
    'TravelService.BuyGoods': '购买行囊食物',
    'TravelService.PlaceItem': '宠物出发行囊',
    'TravelService.ClaimSettle': '领取游历结算',
    'TravelService.ClaimLetter': '领取宠物来信',
    'TravelService.ClaimInitialItem': '领取出行初始道具',
    'CardBookService.UnlockCardByFragment': '明信片碎片解锁',
    'CardBookService.GiftCard': '赠送明信片',
    'CardBookService.ClaimBookProgressReward': '领取明信片图鉴奖励',
    'CardBookService.ClaimCardGift': '收取好友赠卡',
    'DogService.ActivateDog': '激活宠物犬',
    'DogService.BuyFood': '购买狗粮',
    'DogService.AddFood': '投喂狗粮',
    'DogService.BuyDog': '购买宠物犬',
    'MysteryShopService.Buy': '神秘商人购买',
    'SkinService.BuySkin': '购买装扮',
    'SkinService.BuyDecor': '购买场景装扮',
    'SkinService.EquipSkin': '装备场景装扮',
    'AnimalService.BuyAnimal': '购买牧场幼崽',
    'AnimalService.SellAnimal': '出售牧场动物',
    'AnimalService.FeedAnimal': '喂养牧场动物',
    'AnimalService.BuyFeed': '购买动物饲料',
    'RanchService.BuyGoods': '牧场集市购买',
    'RanchDecorService.BuyGoods': '购买牧场装扮',
    'HomesteadService.BuildFacility': '家园设施建造',
    'HomesteadService.UpgradeFacility': '家园设施升级',
    'FeedMachineService.MakeFeed': '生产饲料',
    'PayService.ExchangeGoldBean': '金豆兑换',
    'QQVipService.ClaimReward': '领取会员奖励',
    'SeasonService.ClaimReward': '领取赛季奖励',
    'GiftCodeService.RedeemGiftCode': '兑换码领奖',
    'SolarTermsService.ClaimSolarTerms': '领取节气奖励',
    'SolarTermsV2Service.ClaimReward': '领取节气奖励',
    'MutantService.Cultivate': '变异培育',
    'MsgBoardService.PostMessage': '发表留言',
};

/** 服务短名 → 中文业务名（未单列的写方法兜底为「XX操作」）。 */
const SERVICE_LABELS: Record<string, string> = {
    PlantService: '种植',
    ShopService: '商店',
    MallService: '商城',
    ActivityService: '活动',
    TaskService: '任务',
    IllustratedService: '图鉴',
    CollectionService: '藏品',
    ItemService: '道具',
    EmailService: '邮件',
    FriendService: '好友',
    InteractService: '好友互动',
    VisitorService: '访客',
    VisitService: '好友访问',
    CloseFriendService: '密友',
    TravelService: '宠物旅行',
    CardBookService: '明信片',
    DogService: '宠物犬',
    MysteryShopService: '神秘商人',
    SkinService: '装扮',
    AnimalService: '牧场',
    RanchService: '牧场',
    HomesteadService: '家园',
    FeedMachineService: '饲料机',
    RanchDecorService: '牧场装扮',
    RanchLabService: '牧场实验室',
    PayService: '充值',
    QQVipService: '会员',
    SeasonService: '赛季',
    GiftCodeService: '兑换码',
    SolarTermsService: '节气',
    SolarTermsV2Service: '节气',
    MutantService: '变异培育',
    CareerService: '生涯',
    ShareService: '分享',
    MsgBoardService: '留言板',
    WeatherService: '天气',
};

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

function serviceShortName(serviceName: unknown): string {
    return String(serviceName || '').split('.').pop() || '';
}

/** 只读查询、心跳、上报、标记已读等方法不可能解释货币变化；已登记写方法优先按写处理。 */
export function isNonMonetaryMethod(methodName: string, serviceName = ''): boolean {
    const name = String(methodName || '');
    if (!name) return false;
    const svc = serviceShortName(serviceName || (String(name).includes('.') ? name : ''));
    const shortMethod = String(name).split('.').pop() || name;
    if (svc && Object.hasOwn(METHOD_LABELS, `${svc}.${shortMethod}`)) return false;
    return NON_MONETARY_REFRESH_METHODS.has(shortMethod) || READ_ONLY_METHOD.test(shortMethod);
}

/**
 * 把请求来源转成稳定中文 reason（不含数量/价格，前端按 reason 聚合即成分类统计）：
 * 显式中文标签原样保留；RPC 来源先查 Service.Method 映射，再查服务中文名，绝不外露英文方法名。
 */
export function describeReason(source?: string): string {
    const raw = String(source || '').trim();
    if (!raw || raw === 'item_notify' || raw === 'basic_notify') return '余额推送';
    if (raw === 'login_sync') return '登录同步';
    if (!ASCII_IDENTIFIER.test(raw)) return raw;

    const parts = raw.split('.');
    const method = parts[parts.length - 1] || '';
    const svc = parts.length >= 2 ? parts[parts.length - 2] : '';
    const mapped = (svc && METHOD_LABELS[`${svc}.${method}`]) || METHOD_REASONS[method];
    if (mapped) return mapped;
    if (isNonMonetaryMethod(method, svc)) return '其他变动（未匹配到对应请求）';
    const service = SERVICE_LABELS[svc];
    if (service) return `${service}操作`;
    return '其他变动（未登记的请求）';
}

/**
 * 推送到达时从「在途请求」和「2 秒内最近完成请求」中选归因来源：
 * 在途显式写标签 > 最近显式写标签 > 在途写请求 > 最近写请求 > ''（调用方用推送兜底文案）。
 * 只读请求的显式标签（如活动 List 的「查询餐厅活动」）不会导致余额变化，不能抢占写请求归因。
 * 返回显式标签字符串或可用于 describeReason 的 serviceName.methodName。
 */
export function pickLedgerSourceFromTraces(pending: any[], recent: any[], nowMono: number): string {
    const hasLabel = (t: any) => t && String(t.ledgerLabel || '').trim().length > 0;
    const labelOf = (t: any) => String(t.ledgerLabel).trim();
    const newest = (a: any, b: any) => (Number(b.at) || 0) - (Number(a.at) || 0);
    const pend = (Array.isArray(pending) ? pending : []).filter(t => t && t.methodName);
    const rec = (Array.isArray(recent) ? recent : [])
        .filter(t => t && t.methodName && Number(nowMono) - (Number(t.at) || 0) <= RECENT_WINDOW_MS);

    const hasWriteLabel = (t: any) => hasLabel(t) && !isNonMonetaryMethod(t.methodName, t.serviceName || '');
    const pExp = pend.filter(hasWriteLabel).sort(newest);
    if (pExp.length) return labelOf(pExp[0]);
    const rExp = rec.filter(hasWriteLabel).sort(newest);
    if (rExp.length) return labelOf(rExp[0]);

    const writes = (list: any[]) => list
        .filter(t => !isNonMonetaryMethod(t.methodName, t.serviceName || ''))
        .slice()
        .sort(newest);
    const pWrites = writes(pend);
    const rWrites = writes(rec);
    const chosen = pWrites.length ? pWrites : rWrites;
    if (!chosen.length) return '';
    const first = chosen[0];
    return first.serviceName ? `${first.serviceName}.${first.methodName}` : String(first.methodName);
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
                    // 历史条目若曾把裸英文方法名存进 reason，读取时按完整 source 用当前映射重写。
                    const legacyReason = String(row.reason || '').trim();
                    let entry = row;
                    if (!legacyReason || ASCII_IDENTIFIER.test(legacyReason)) {
                        const from = String(row.source || '').includes('.') ? row.source : (legacyReason || row.source);
                        entry = { ...row, reason: describeReason(from) };
                    }
                    all.push(entry);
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
