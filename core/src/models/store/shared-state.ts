import type { AccountConfig, AutomationConfig, BagSeedFallbackStrategy, FertilizerLandType, FertilizerMode, GlobalConfig, IntervalConfig, LoginSettings, OfflineReminder, PlantingStrategy, QqBotPushConfig, QuietHoursConfig } from '../../types/config';
import { normalizeNotificationTypes } from '../../config/notification-types';
import { PUSHOO_CHANNELS } from '../../config/push-channels';
import { defaultQqBotPushConfig } from '../../config/qq-bot-push';
export {};

const { DEFAULT_TIME_ZONE, normalizeAutoCodeRefresh, normalizeTimeZone, resolveClientVersion } = require('../../config/config');
const { getDataFile, ensureDataDir } = require('../../config/runtime-paths');
const { createConfigStorage } = require('./config-storage');
const { storageError } = require('../../services/json-db');
const { parseHourOfDay } = require('../../utils/hour-of-day');
const { RANCH_AUTOMATION_DEFAULTS, normalizeRanchSetting, migrateRanchMarketAutomation, migrateRanchFriendMasterAutomation } = require('../../config/ranch-automation');
const {
    MYSTERY_SHOP_BUY_TYPES,
    MYSTERY_SHOP_SEED_TIERS,
    normalizeMysteryShopBuyTypes,
    normalizeMysteryShopSeedTiers,
    normalizeMysteryShopSeedIds,
} = require('../../config/mystery-shop-policy');
const { normalizeTravelSwitches } = require('../../config/travel-activity-window');
const { normalizeQingMeiSwitches } = require('../../config/qingmei-activity-window');
const { normalizeSnowWishSwitches } = require('../../config/snow-wish-activity-window');

const STORE_FILE: string = getDataFile('store.json');
const ACCOUNTS_FILE: string = getDataFile('accounts.json');
const configStorage = createConfigStorage(STORE_FILE);
const KNOWN_FRIEND_GIDS_DIR: string = getDataFile('known_friend_gids');
// 以薯换福的「好友铺子分享标识」按 gid 一文件存放：每个账号进程只写自己那一个，
// 别的账号进程只读，避免多进程同时改同一个 JSON 互相覆盖。
const YISHU_SHARE_KEYS_DIR: string = getDataFile('yishu_share_keys');

const ALLOWED_PLANTING_STRATEGIES: PlantingStrategy[] = ['preferred', 'level', 'max_exp', 'max_fert_exp', 'max_profit', 'max_fert_profit', 'bag_priority', 'bag_smart'];
const ALLOWED_BAG_SEED_FALLBACK_STRATEGIES: BagSeedFallbackStrategy[] = ALLOWED_PLANTING_STRATEGIES.filter((s): s is BagSeedFallbackStrategy => s !== 'bag_priority' && s !== 'bag_smart');
const DEFAULT_FERTILIZER_LAND_TYPES: FertilizerLandType[] = ['purple-gold', 'gold', 'black', 'red', 'normal'];
const FERTILIZER_MODES = new Set<FertilizerMode>(['both', 'normal', 'organic', 'smart', 'none', 'normal_ripen', 'organic_ripen']);
const ALL_FERTILIZER_LAND_TYPES: FertilizerLandType[] = ['blue-crystal', ...DEFAULT_FERTILIZER_LAND_TYPES];
const FERTILIZER_LAND_TYPE_SET: Set<string> = new Set(ALL_FERTILIZER_LAND_TYPES);
const INTERVAL_MAX_SEC: number = 86400;
const DEFAULT_KNOWN_FRIEND_GID_SYNC_COOLDOWN_SEC: number = 300;
const DEFAULT_FRIENDS_LIST_CACHE_TTL_SEC: number = 60;
let systemConfigMigrated: boolean = false;
let accountFallbackConfig: AccountConfig;

const DEFAULT_OFFLINE_REMINDER: OfflineReminder = {
    notificationTypes: normalizeNotificationTypes(),
    channels: [],
    channel: 'webhook',
    endpoint: '',
    token: '',
    secret: '',
    title: '账号下线提醒',
    msg: '账号下线',
    offlineDeleteSec: 0,
};

const DEFAULT_QQ_BOT_PUSH: QqBotPushConfig = defaultQqBotPushConfig();

const DEFAULT_LOGIN_SETTINGS: LoginSettings = {
    wechatQrLogin: true,
    qqQrLogin: false,
    napCatEndpoint: '',
    napCatSignature: '',
};

const DEFAULT_ACCOUNT_CONFIG: AccountConfig = {
    automation: {
        ...RANCH_AUTOMATION_DEFAULTS,
        farm: true,
        farm_harvest_tiangong: true,
        farm_push: true,
        farm_illustrated: true,
        solar_calendar_claim_events: true,
        solar_calendar_claim_seasons: true,
        solar_calendar_answer_quiz: true,
        /** 琼酿换万金自动任务默认关闭，避免未确认时自动动用背包黑布林酿造出售 */
        qingmei_auto_claim_seed: false,
        qingmei_seed_priority: false,
        qingmei_auto_brew_sell: false,
        land_upgrade: true,
        friend: true,
        friend_auto_accept: true,
        friend_help_exp_limit: true,
        friend_steal: true,
        friend_help: true,
        friend_bad: true,
        friend_help_protect_dog_ignore_exp_limit: true,
        // 密友 4 级帮收/帮种：默认关闭（安全），开启后仍需服务端 CheckCanHelp 确认资格
        friend_close_help_harvest: false,
        friend_close_help_plant: false,
        pet_food_auto_buy: false,
        pet_food_auto_feed: false,
        friend_item_auto_place: false,
        close_friend_auto_reward: false,
        // 好友互动自动化（密友玩法）：主开关默认关；即便开启，也只对显式勾选的好友放道具。
        close_friend_auto_enabled: false,
        close_friend_auto_interval_minutes: 30,
        close_friend_auto_place_item: true,
        close_friend_auto_claim_reward: true,
        close_friend_auto_gids: [],
        // 宠物旅行自动化：常驻玩法，功能开关默认全开；
        // 买食物默认只花金币，点券 / 钻石要用户显式打开（1001/1002/1004）。
        travel_auto_enabled: true,
        travel_auto_claim_letter: true,
        travel_auto_claim_settle: true,
        travel_auto_claim_pass: true,
        // 出行初始道具（见面礼）：幂等领取，默认开
        travel_auto_claim_initial: true,
        // 旧字段保留给已有配置；自动出游现在只由 travel_auto_enabled 控制
        travel_auto_start_trip: true,
        travel_auto_buy_food: true,
        travel_auto_buy_allow_gold: true,
        travel_auto_buy_allow_coupon: false,
        travel_auto_buy_allow_diamond: false,
        /** 高加点狗在看守时先收回，出发后让另一条狗接替看护 */
        travel_auto_guard_swap: true,
        travel_auto_dog_strategy: 'fastest',
        /** 收件箱里的好友赠卡（含重复卡折成的碎片）默认自动收下 */
        travel_auto_claim_card: true,
        /** 图鉴进度达标就自动领取对应档位奖励（幂等，已领的不会重复发） */
        travel_auto_claim_book_progress: true,
        /** 文创藏品收集到后自动激活（0→1 星，只激活不额外升星） */
        travel_auto_activate_collection: true,
        /** 藏品评分达标后自动领取档位奖励（一次打包领所有达标档） */
        travel_auto_claim_collection_score: true,
        /** 同游邀请 / 接受默认关：必须先勾白名单，否则等于给全部好友发邀请 */
        travel_auto_invite: false,
        travel_auto_accept_invite: false,
        travel_auto_invite_uids: [],
        travel_auto_accept_uids: [],
        task: true,
        fertilizer_gift: false,
        // 每日自动打开同气连枝礼包（101351）：当天开过就不再查背包，未开箱时按冷却限频检查。
        open_companion_gift: true,
        fertilizer_buy_organic: false,
        fertilizer_buy_normal: false,
        mystery_shop_auto_buy: false,
        mystery_shop_buy_types: [...MYSTERY_SHOP_BUY_TYPES],
        mystery_shop_seed_tiers: [...MYSTERY_SHOP_SEED_TIERS],
        mystery_shop_seed_ids: [],
        mystery_shop_allow_gold: true,
        mystery_shop_allow_coupon: false,
        mystery_shop_allow_gold_bean: false,
        // 保留字段仅兼容旧配置；自动购买已不允许钻石，见 mystery-shop-policy。
        mystery_shop_allow_diamond: false,
        mystery_shop_arrival_notify: false,
        mystery_shop_purchase_notify: false,
        rare_shop_auto_refresh: false,
        rare_shop_allow_gold: false,
        rare_shop_purchase_notify: false,
        rare_shop_execute_time: '',
        rare_shop_stagger_minutes: 0,
        rare_shop_only_missing_illustrated: false,
        sell: true,
        fertilizer: 'none',
        fertilizer_multi_season: true,
        fertilizer_land_types: [...DEFAULT_FERTILIZER_LAND_TYPES],
        fertilizer_smart_seconds: 300,
        // 正向开关（开启 = 自动执行）：巡田自动一键务农，默认开启。
        auto_weed_bug: true,
        // 正向开关（开启 = 自动清理）：巡田顺手清理烟花/小兔子/大葱等放置道具，默认开启。
        auto_clean_social_cleanup: true,
        show_manual_fertilizer: true,
        // 宠物看护：看护剩余时长不足目标天数时自动买狗粮并喂食；默认只花金币，点券需另开开关，钻石永不自动花。
        pet_auto_feed: true,
        pet_auto_feed_target_days: 3,
        pet_auto_feed_use_coupon: false,
        /** 琼酿换万金：自动用点券买特惠商城每日限购黑布林礼包（涉及付费货币，默认关） */
        qingmei_auto_buy_coupon: false,
        /** 琼酿换万金：自动用钻石买特惠商城永久限购黑布林礼包（涉及付费货币，默认关） */
        qingmei_auto_buy_diamond: false,
        /** 雪乡围炉：每日领免费祈愿券（商城 1065，0 元，不消耗货币） */
        snow_wish_auto_claim_ticket: true,
        /** 雪乡围炉：有福同享分享/每日快乐值/档位奖励（免费动作） */
        snow_wish_auto_share_reward: true,
        /** 雪乡围炉：攒够 10 张券自动单抽（真实消耗券，默认关） */
        snow_wish_auto_wish: false,
        /** 餐厅经营自动化（默认关；开启后只做已抓包验证的写操作，补货受餐厅金币保底保护） */
        restaurant_auto_enabled: false,
        restaurant_auto_interval_minutes: 3,
        restaurant_auto_settle_orders: true,
        restaurant_auto_create_orders: true,
        restaurant_auto_restock: true,
        restaurant_auto_min_gold: 2000,
        restaurant_auto_clean_self_trash: true,
        restaurant_auto_claim_open_tasks: true,
        restaurant_auto_claim_boom_tiers: true,
        restaurant_auto_place_furniture: true,
        restaurant_auto_visit_friends: false,
        restaurant_auto_research: false,
        restaurant_auto_replace_dish: false,
        restaurant_auto_use_takeout: false,
        restaurant_auto_recall_study: true,
        restaurant_auto_mooch: false,
        restaurant_auto_claim_wage: true,
        restaurant_auto_clean_social_items: true,
        restaurant_auto_claim_open_milestones: false,
        restaurant_auto_reunion_invite_claim: false,
    },
    plantingStrategy: 'max_exp',
    preferredSeedId: 0,
    intervals: {
        farm: 2,
        farmMin: 20,
        farmMax: 25,
        friendMin: 20,
        friendMax: 25,
        helpMin: 20,
        helpMax: 25,
        stealMin: 20,
        stealMax: 25,
    },
    friendQuietHours: {
        enabled: false,
        start: '01:00',
        end: '07:30',
        continueFarm: true,
    },
    friendStealQuietHours: {
        enabled: false,
        start: '23:00',
        end: '07:00',
        continueFarm: true,
    },
    knownFriendGids: [],
    knownFriendGidSyncCooldownSec: DEFAULT_KNOWN_FRIEND_GID_SYNC_COOLDOWN_SEC,
    friendsListCacheTtlSec: DEFAULT_FRIENDS_LIST_CACHE_TTL_SEC,
    friendBlacklist: [],
    friendItemAutoPlaceGids: [],
    friendItemAutoPlaceItemIds: [],
    friendItemAutoPlaceIntervalMinutes: 30,
    ranchFriendBlacklist: [],
    plantBlacklist: [
        20002,
        20003,
        20059,
        20065,
        20064,
        20060,
        20061,
    ],
    stealDelaySeconds: 1,
    stealBlacklist: [],
    stealMatureDelayMinutes: 0,
    plantOrderRandom: true,
    plantDelaySeconds: 2,
    fertilizerBuyOrganicCount: 1,
    fertilizerBuyOrganicThresholdHours: 10,
    fertilizerBuyNormalCount: 1,
    fertilizerBuyNormalThresholdHours: 10,
    fertilizerBuyCheckIntervalMinutes: 60,
    emailClaimHour: 10,
    bagSeedPriority: [],
    bagSeedMultiLandReservationEnabled: false,
    bagSeedLandTypes: {},
    bagSeedDefaultLandTypes: [],
    bagSeedFallbackStrategy: 'level',
    plantingLandOverrides: {},
    twoByTwoRegion: { enabled: false, landIds: [] },
    autoAcceptFriendMinLevel: 0,
    autoAcceptRequireOwnLevel: false,
    autoAcceptHarvestStealEnabled: true,
    autoAcceptHarvestStealHarvest: 8,
    autoAcceptHarvestStealSteal: 1,
    kickoutRelogin: true,
    kickoutDelayMinutes: null,
};

const ALLOWED_AUTOMATION_KEYS: Set<string> = new Set(Object.keys(DEFAULT_ACCOUNT_CONFIG.automation));

// ============ Normalization Helpers ============

function normalizeKnownFriendGids(input: unknown, fallback: number[] = []): number[] {
    const source: unknown[] = Array.isArray(input) ? input : fallback;
    const normalized: number[] = [];
    for (const item of source) {
        const value = Number.parseInt(item as string, 10);
        if (!Number.isFinite(value) || value <= 0) continue;
        if (normalized.includes(value)) continue;
        normalized.push(value);
    }
    return normalized;
}

function normalizeKnownFriendGidSyncCooldownSec(input: unknown, fallback: number = DEFAULT_KNOWN_FRIEND_GID_SYNC_COOLDOWN_SEC): number {
    const value = Number.parseInt(input as string, 10);
    const base = Number.isFinite(value) ? value : fallback;
    return Math.max(30, Math.min(INTERVAL_MAX_SEC, base));
}

function normalizeFriendsListCacheTtlSec(input: unknown, fallback: number = DEFAULT_FRIENDS_LIST_CACHE_TTL_SEC): number {
    const value = Number.parseInt(input as string, 10);
    const base = Number.isFinite(value) ? value : fallback;
    return Math.max(10, Math.min(INTERVAL_MAX_SEC, base));
}

function normalizeFriendItemAutoPlaceIntervalMinutes(input: unknown, fallback: number = DEFAULT_ACCOUNT_CONFIG.friendItemAutoPlaceIntervalMinutes): number {
    const value = Number.parseInt(input as string, 10);
    const base = Number.isFinite(value) ? value : fallback;
    return Math.max(1, Math.min(1440, base));
}

function normalizeEmailClaimHour(input: unknown, fallback: number = DEFAULT_ACCOUNT_CONFIG.emailClaimHour): number {
    return parseHourOfDay(input) ?? parseHourOfDay(fallback) ?? DEFAULT_ACCOUNT_CONFIG.emailClaimHour;
}

function normalizeAutoAcceptFriendMinLevel(input: unknown, fallback: number = 0): number {
    const value = Number.parseInt(input as string, 10);
    const base = Number.isFinite(value) ? value : fallback;
    return Math.max(0, Math.min(200, base));
}

function normalizeAutoAcceptHarvestStealHarvest(input: unknown, fallback: number = 8): number {
    const value = Number.parseInt(input as string, 10);
    const base = Number.isFinite(value) ? value : fallback;
    return Math.max(0, Math.min(9999, base));
}

function normalizeAutoAcceptHarvestStealSteal(input: unknown, fallback: number = 1): number {
    const value = Number.parseInt(input as string, 10);
    const base = Number.isFinite(value) ? value : fallback;
    return Math.max(1, Math.min(9999, base));
}

function normalizeBagSeedPriority(input: unknown): number[] {
    if (!Array.isArray(input)) return [];
    const normalized: number[] = [];
    for (const item of input) {
        const value = Number.parseInt(item as string, 10);
        if (!Number.isFinite(value) || value <= 0) continue;
        if (normalized.includes(value)) continue;
        normalized.push(value);
    }
    return normalized;
}

/**
 * seedId -> 允许的土地类型。缺 key、空数组、全类型三者等价于不限制，统一省略该 key。
 */
function normalizeBagSeedLandTypes(input: unknown): Record<string, FertilizerLandType[]> {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
    const normalized: Record<string, FertilizerLandType[]> = {};
    for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
        const seedId = Number.parseInt(key, 10);
        if (!Number.isFinite(seedId) || seedId <= 0) continue;
        if (!Array.isArray(value)) continue;
        const types: FertilizerLandType[] = [];
        for (const item of value) {
            const type = String(item || '').trim().toLowerCase();
            if (!FERTILIZER_LAND_TYPE_SET.has(type)) continue;
            if (types.includes(type as FertilizerLandType)) continue;
            types.push(type as FertilizerLandType);
        }
        if (types.length === 0 || types.length === ALL_FERTILIZER_LAND_TYPES.length) continue;
        normalized[String(seedId)] = types;
    }
    return normalized;
}

/** 默认土地类型：空数组或勾满全部类型都等价于不限制。 */
function normalizeBagSeedDefaultLandTypes(input: unknown): FertilizerLandType[] {
    const types = normalizeFertilizerLandTypes(input, []);
    return types.length === ALL_FERTILIZER_LAND_TYPES.length ? [] : types;
}

function normalizeBagSeedFallbackStrategy(input: unknown, fallback: BagSeedFallbackStrategy = 'level'): BagSeedFallbackStrategy {
    const strategy = String(input || '').trim();
    if (ALLOWED_BAG_SEED_FALLBACK_STRATEGIES.includes(strategy as BagSeedFallbackStrategy)) return strategy as BagSeedFallbackStrategy;
    return fallback;
}

const PLANTING_LAND_TYPE_ALIASES: Record<string, FertilizerLandType> = {
    blue: 'blue-crystal',
    purple: 'purple-gold',
};

function normalizePlantingLandOverrides(input: unknown): Partial<Record<FertilizerLandType, { seedId: number }>> {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
    const normalized: Partial<Record<FertilizerLandType, { seedId: number }>> = {};
    for (const [rawType, rawRule] of Object.entries(input as Record<string, unknown>)) {
        const mapped = String(rawType || '').trim().toLowerCase();
        const landType = (PLANTING_LAND_TYPE_ALIASES[mapped] || mapped) as FertilizerLandType;
        if (!FERTILIZER_LAND_TYPE_SET.has(landType)) continue;
        const rule = rawRule && typeof rawRule === 'object' ? (rawRule as Record<string, unknown>) : {};
        const seedId = Math.max(0, Math.floor(Number(rule.seedId) || 0));
        if (!seedId) continue;
        normalized[landType] = { seedId };
    }
    return normalized;
}

function normalizeKickoutRelogin(input: unknown): boolean {
    return input !== false;
}

function normalizeKickoutDelayMinutes(input: unknown): number | null {
    if (input === undefined || input === null || String(input).trim() === '') return null;
    const value = Number(input);
    if (!Number.isFinite(value)) return null;
    return Math.max(0, Math.min(120, Math.round(value)));
}

function normalizeTwoByTwoRegion(input: unknown): { enabled: boolean; landIds: number[] } {
    const source = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
    const landIds: number[] = [];
    for (const item of Array.isArray(source.landIds) ? source.landIds : []) {
        const landId = Number.parseInt(item as string, 10);
        if (!Number.isFinite(landId) || landId < 1 || landId > 24 || landIds.includes(landId)) continue;
        landIds.push(landId);
    }
    landIds.sort((a, b) => a - b);
    return { enabled: Boolean(source.enabled), landIds };
}

function normalizeFertilizerLandTypes(input: unknown, fallback: FertilizerLandType[] = DEFAULT_FERTILIZER_LAND_TYPES): FertilizerLandType[] {
    const source: unknown[] = Array.isArray(input) ? input : fallback;
    const normalized: FertilizerLandType[] = [];
    for (const item of source) {
        const value = String(item || '').trim().toLowerCase();
        if (!FERTILIZER_LAND_TYPE_SET.has(value)) continue;
        if (normalized.includes(value as FertilizerLandType)) continue;
        normalized.push(value as FertilizerLandType);
    }
    return normalized;
}

function normalizeTimeString(v: unknown, fallback: string): string {
    const s = String(v || '').trim();
    const m = s.match(/^(\d{1,2}):(\d{1,2})$/);
    if (!m) return fallback;
    const hh = Math.max(0, Math.min(23, Number.parseInt(m[1], 10)));
    const mm = Math.max(0, Math.min(59, Number.parseInt(m[2], 10)));
    return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function normalizeIntervals(intervals: Partial<IntervalConfig> | undefined): IntervalConfig {
    const src = (intervals && typeof intervals === 'object') ? intervals : {} as Partial<IntervalConfig>;
    const toSec = (v: unknown, d: number): number => Math.max(1, Number.parseInt(v as string, 10) || d);
    const farm = toSec(src.farm, 2);

    let farmMin = toSec(src.farmMin, farm);
    let farmMax = toSec(src.farmMax, farm);
    if (farmMin > farmMax) [farmMin, farmMax] = [farmMax, farmMin];

    let helpMin = toSec(src.helpMin, 10);
    let helpMax = toSec(src.helpMax, 10);
    if (helpMin > helpMax) [helpMin, helpMax] = [helpMax, helpMin];

    let stealMin = toSec(src.stealMin, 10);
    let stealMax = toSec(src.stealMax, 10);
    if (stealMin > stealMax) [stealMin, stealMax] = [stealMax, stealMin];

    // 新配置使用统一好友任务间隔；旧账号自动取帮助/偷菜两组间隔中较快的一组。
    let friendMin = toSec(src.friendMin, Math.min(helpMin, stealMin));
    let friendMax = toSec(src.friendMax, Math.min(helpMax, stealMax));
    if (friendMin > friendMax) [friendMin, friendMax] = [friendMax, friendMin];

    return {
        ...src,
        farm,
        farmMin,
        farmMax,
        friendMin,
        friendMax,
        helpMin,
        helpMax,
        stealMin,
        stealMax,
    } as IntervalConfig;
}

function cloneAccountConfig(base: Partial<AccountConfig> = DEFAULT_ACCOUNT_CONFIG): AccountConfig {
    const srcAutomation = (base && base.automation && typeof base.automation === 'object')
        ? migrateRanchFriendMasterAutomation(migrateRanchMarketAutomation(base.automation))
        : {} as Partial<AutomationConfig>;
    const automation: AutomationConfig = { ...DEFAULT_ACCOUNT_CONFIG.automation };
    for (const key of Object.keys(automation) as Array<keyof AutomationConfig>) {
        if (key === 'fertilizer_land_types') {
            automation[key] = normalizeFertilizerLandTypes(srcAutomation[key], DEFAULT_FERTILIZER_LAND_TYPES);
            continue;
        }
        // 神秘商人筛选三键：缺省（旧配置）补默认全选/全星级；显式空数组表示用户清空，保留。
        if (key === 'mystery_shop_buy_types') {
            automation[key] = srcAutomation[key] === undefined
                ? [...MYSTERY_SHOP_BUY_TYPES]
                : normalizeMysteryShopBuyTypes(srcAutomation[key]);
            continue;
        }
        if (key === 'mystery_shop_seed_tiers') {
            automation[key] = srcAutomation[key] === undefined
                ? [...MYSTERY_SHOP_SEED_TIERS]
                : normalizeMysteryShopSeedTiers(srcAutomation[key]);
            continue;
        }
        if (key === 'mystery_shop_seed_ids') {
            automation[key] = normalizeMysteryShopSeedIds(srcAutomation[key]);
            continue;
        }
        if (key === 'close_friend_auto_gids') {
            automation.close_friend_auto_gids = normalizeKnownFriendGids(srcAutomation.close_friend_auto_gids, []);
            continue;
        }
        if (key === 'close_friend_auto_interval_minutes') {
            automation.close_friend_auto_interval_minutes = Math.max(5, Math.min(1440, Math.floor(Number(srcAutomation.close_friend_auto_interval_minutes) || automation.close_friend_auto_interval_minutes)));
            continue;
        }
        if (Array.isArray(automation[key])) {
            const value = srcAutomation[key];
            (automation as any)[key] = Array.isArray(value) ? [...value] : [...automation[key]];
        }
        else if (srcAutomation[key] !== undefined) (automation as any)[key] = srcAutomation[key];
    }
    // 限时活动结束后把历史开关归一化为关闭，配置保存时写回，定时任务也不会再被拉起。
    normalizeTravelSwitches(automation as Record<string, any>);
    normalizeQingMeiSwitches(automation as Record<string, any>);
    normalizeSnowWishSwitches(automation as Record<string, any>);

    const rawBlacklist: number[] = Array.isArray(base.friendBlacklist) ? base.friendBlacklist : [];
    const rawRanchFriendBlacklist: number[] = Array.isArray(base.ranchFriendBlacklist) ? base.ranchFriendBlacklist : [];

    const knownFriendGids = normalizeKnownFriendGids(base.knownFriendGids);
    const knownFriendGidSyncCooldownSec = normalizeKnownFriendGidSyncCooldownSec(base.knownFriendGidSyncCooldownSec);
    const friendItemAutoPlaceGids = normalizeKnownFriendGids(base.friendItemAutoPlaceGids);
    const friendItemAutoPlaceItemIds = normalizeKnownFriendGids(base.friendItemAutoPlaceItemIds);
    const friendItemAutoPlaceIntervalMinutes = normalizeFriendItemAutoPlaceIntervalMinutes(base.friendItemAutoPlaceIntervalMinutes);
    const friendsListCacheTtlSec = normalizeFriendsListCacheTtlSec(base.friendsListCacheTtlSec);

    const rawPlantBlacklist: number[] = Array.isArray(base.plantBlacklist) ? base.plantBlacklist : [];

    return {
        ...DEFAULT_ACCOUNT_CONFIG,
        ...base,
        automation,
        intervals: { ...(base.intervals || DEFAULT_ACCOUNT_CONFIG.intervals) },
        friendQuietHours: { ...DEFAULT_ACCOUNT_CONFIG.friendQuietHours, ...(base.friendQuietHours || {}) },
        friendStealQuietHours: { ...DEFAULT_ACCOUNT_CONFIG.friendStealQuietHours, ...(base.friendStealQuietHours || {}) },
        knownFriendGids,
        knownFriendGidSyncCooldownSec,
        friendsListCacheTtlSec,
        friendBlacklist: rawBlacklist.map(Number).filter(n => Number.isFinite(n) && n > 0),
        friendItemAutoPlaceGids,
        friendItemAutoPlaceItemIds,
        friendItemAutoPlaceIntervalMinutes,
        ranchFriendBlacklist: rawRanchFriendBlacklist.map(Number).filter(n => Number.isFinite(n) && n > 0),
        plantingStrategy: ALLOWED_PLANTING_STRATEGIES.includes(String(base.plantingStrategy || '') as PlantingStrategy)
            ? String(base.plantingStrategy) as PlantingStrategy
            : DEFAULT_ACCOUNT_CONFIG.plantingStrategy,
        preferredSeedId: Math.max(0, Number.parseInt(String(base.preferredSeedId), 10) || 0),
        plantBlacklist: rawPlantBlacklist.map(Number).filter(n => Number.isFinite(n) && n > 0),
        stealDelaySeconds: Math.max(0, Math.min(300, Number(base.stealDelaySeconds) || 0)),
        stealBlacklist: normalizeKnownFriendGids(base.stealBlacklist, []),
        stealMatureDelayMinutes: Math.max(0, Math.min(1440, Number(base.stealMatureDelayMinutes) || 0)),
        plantOrderRandom: !!(base.plantOrderRandom),
        plantDelaySeconds: Math.max(0, Math.min(60, Number(base.plantDelaySeconds) || 0)),
        fertilizerBuyOrganicCount: Math.max(0, Math.min(10000, Number(base.fertilizerBuyOrganicCount) || 0)),
        fertilizerBuyOrganicThresholdHours: Math.max(0, Math.min(990, Number(base.fertilizerBuyOrganicThresholdHours) || 0)),
        fertilizerBuyNormalCount: Math.max(0, Math.min(10000, Number(base.fertilizerBuyNormalCount) || 0)),
        fertilizerBuyNormalThresholdHours: Math.max(0, Math.min(990, Number(base.fertilizerBuyNormalThresholdHours) || 0)),
        fertilizerBuyCheckIntervalMinutes: Math.max(1, Math.min(1440, Number(base.fertilizerBuyCheckIntervalMinutes) || 30)),
        emailClaimHour: normalizeEmailClaimHour(base.emailClaimHour, DEFAULT_ACCOUNT_CONFIG.emailClaimHour),
        bagSeedPriority: normalizeBagSeedPriority(base.bagSeedPriority),
        bagSeedMultiLandReservationEnabled: base.bagSeedMultiLandReservationEnabled !== undefined
            ? !!base.bagSeedMultiLandReservationEnabled
            : DEFAULT_ACCOUNT_CONFIG.bagSeedMultiLandReservationEnabled,
        bagSeedLandTypes: normalizeBagSeedLandTypes(base.bagSeedLandTypes),
        bagSeedDefaultLandTypes: normalizeBagSeedDefaultLandTypes(base.bagSeedDefaultLandTypes),
        bagSeedFallbackStrategy: normalizeBagSeedFallbackStrategy(base.bagSeedFallbackStrategy),
        plantingLandOverrides: normalizePlantingLandOverrides(base.plantingLandOverrides),
        twoByTwoRegion: normalizeTwoByTwoRegion(base.twoByTwoRegion),
        autoAcceptFriendMinLevel: normalizeAutoAcceptFriendMinLevel(base.autoAcceptFriendMinLevel, DEFAULT_ACCOUNT_CONFIG.autoAcceptFriendMinLevel),
        autoAcceptRequireOwnLevel: !!base.autoAcceptRequireOwnLevel,
        autoAcceptHarvestStealEnabled: base.autoAcceptHarvestStealEnabled !== undefined
            ? !!base.autoAcceptHarvestStealEnabled
            : DEFAULT_ACCOUNT_CONFIG.autoAcceptHarvestStealEnabled,
        autoAcceptHarvestStealHarvest: normalizeAutoAcceptHarvestStealHarvest(base.autoAcceptHarvestStealHarvest, DEFAULT_ACCOUNT_CONFIG.autoAcceptHarvestStealHarvest),
        autoAcceptHarvestStealSteal: normalizeAutoAcceptHarvestStealSteal(base.autoAcceptHarvestStealSteal, DEFAULT_ACCOUNT_CONFIG.autoAcceptHarvestStealSteal),
        kickoutRelogin: normalizeKickoutRelogin(base.kickoutRelogin),
        kickoutDelayMinutes: normalizeKickoutDelayMinutes(base.kickoutDelayMinutes),
    };
}

function normalizeFertilizerMode(value: unknown, fallback: FertilizerMode): FertilizerMode {
    return FERTILIZER_MODES.has(value as FertilizerMode) ? value as FertilizerMode : fallback;
}

function normalizeAccountConfig(input: unknown, fallback: AccountConfig = accountFallbackConfig): AccountConfig {
    const src: Record<string, any> = (input && typeof input === 'object') ? input as Record<string, any> : {};
    const cfg = cloneAccountConfig(fallback || DEFAULT_ACCOUNT_CONFIG);

    if (src.automation && typeof src.automation === 'object') {
        // 旧账号同时关闭补栏与金券升级时保留手动解锁。
        if (src.automation.ranch_activate_shed === undefined && src.automation.ranch_upgrade === false && src.automation.ranch_buy === false) {
            cfg.automation.ranch_activate_shed = false;
        }
        // 旧反向开关（skip_own_weed_bug / skip_auto_social_cleanup）自动迁移为正向开关，保持用户已有偏好。
        if (src.automation.auto_weed_bug === undefined && src.automation.skip_own_weed_bug !== undefined) {
            cfg.automation.auto_weed_bug = !src.automation.skip_own_weed_bug;
        }
        if (src.automation.auto_clean_social_cleanup === undefined && src.automation.skip_auto_social_cleanup !== undefined) {
            cfg.automation.auto_clean_social_cleanup = !src.automation.skip_auto_social_cleanup;
        }
        for (const [k, v] of Object.entries(migrateRanchFriendMasterAutomation(migrateRanchMarketAutomation(src.automation)))) {
            if (k === "skip_own_weed_bug" || k === "skip_auto_social_cleanup") continue;
            if (!ALLOWED_AUTOMATION_KEYS.has(k)) continue;
            if (k === 'fertilizer') {
                cfg.automation.fertilizer = normalizeFertilizerMode(v, cfg.automation.fertilizer);
            } else if (k === 'fertilizer_land_types') {
                cfg.automation.fertilizer_land_types = normalizeFertilizerLandTypes(v, cfg.automation.fertilizer_land_types);
            } else if (k.startsWith('ranch_')) {
                (cfg.automation as any)[k] = normalizeRanchSetting(k, v);
            } else if (k === 'fertilizer_smart_seconds') {
                cfg.automation.fertilizer_smart_seconds = Math.max(30, Math.min(3600, Number(v) || 300));
            } else if (k === 'rare_shop_execute_time') {
                const match = /^(\d{1,2}):(\d{2})$/.exec(String(v || '').trim());
                const hour = Number(match?.[1]);
                const minute = Number(match?.[2]);
                cfg.automation.rare_shop_execute_time = match && hour < 24 && minute < 60
                    ? `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}` : '';
            } else if (k === 'rare_shop_stagger_minutes') {
                cfg.automation.rare_shop_stagger_minutes = Math.max(0, Math.min(59, Math.floor(Number(v) || 0)));
            } else if (k === 'travel_auto_dog_strategy') {
                (cfg.automation as any)[k] = v === 'smart' || v === 'random' || v === 'fastest' ? v : 'fastest';
            } else if (k === 'travel_auto_invite_uids' || k === 'travel_auto_accept_uids') {
                // 同游白名单是数组项，不显式归一会被末尾的 `!!v` 折成 true。
                (cfg.automation as any)[k] = Array.isArray(v)
                    ? [...new Set(v.map(uid => String(uid).trim()).filter(uid => /^[1-9]\d{4,19}$/.test(uid)))]
                    : [];
            } else if (k === 'close_friend_auto_interval_minutes') {
                cfg.automation.close_friend_auto_interval_minutes = Math.max(5, Math.min(1440, Math.floor(Number(v) || 30)));
            } else if (k === 'close_friend_auto_gids') {
                // 选定好友也是数组且只认合法 GID，不能落到末尾的 `!!v`。
                cfg.automation.close_friend_auto_gids = normalizeKnownFriendGids(v, []);
            } else if (k === 'mystery_shop_buy_types') {
                cfg.automation.mystery_shop_buy_types = normalizeMysteryShopBuyTypes(v);
            } else if (k === 'mystery_shop_seed_tiers') {
                cfg.automation.mystery_shop_seed_tiers = normalizeMysteryShopSeedTiers(v);
            } else if (k === 'mystery_shop_seed_ids') {
                cfg.automation.mystery_shop_seed_ids = normalizeMysteryShopSeedIds(v);
            } else {
                (cfg.automation as any)[k] = !!v;
            }
        }
    }

    if (src.plantingStrategy && ALLOWED_PLANTING_STRATEGIES.includes(src.plantingStrategy)) {
        cfg.plantingStrategy = src.plantingStrategy;
    }

    if (src.preferredSeedId !== undefined && src.preferredSeedId !== null) {
        cfg.preferredSeedId = Math.max(0, Number.parseInt(src.preferredSeedId, 10) || 0);
    }

    if (src.intervals && typeof src.intervals === 'object') {
        for (const [type, sec] of Object.entries(src.intervals)) {
            if (cfg.intervals[type] === undefined) continue;
            cfg.intervals[type] = Math.max(1, Number.parseInt(sec as string, 10) || cfg.intervals[type] || 1);
        }
        cfg.intervals = normalizeIntervals(cfg.intervals);
    } else {
        cfg.intervals = normalizeIntervals(cfg.intervals);
    }

    if (src.friendQuietHours && typeof src.friendQuietHours === 'object') {
        const old: Partial<QuietHoursConfig> = cfg.friendQuietHours || {};
        cfg.friendQuietHours = {
            enabled: src.friendQuietHours.enabled !== undefined ? !!src.friendQuietHours.enabled : !!old.enabled,
            start: normalizeTimeString(src.friendQuietHours.start, old.start || '23:00'),
            end: normalizeTimeString(src.friendQuietHours.end, old.end || '07:00'),
            continueFarm: src.friendQuietHours.continueFarm !== undefined
                ? !!src.friendQuietHours.continueFarm
                : (old.continueFarm !== undefined ? !!old.continueFarm : true),
        };
    }

    if (src.friendStealQuietHours && typeof src.friendStealQuietHours === 'object') {
        const oldSteal: Partial<QuietHoursConfig> = cfg.friendStealQuietHours || {};
        cfg.friendStealQuietHours = {
            enabled: src.friendStealQuietHours.enabled !== undefined ? !!src.friendStealQuietHours.enabled : !!oldSteal.enabled,
            start: normalizeTimeString(src.friendStealQuietHours.start, oldSteal.start || '23:00'),
            end: normalizeTimeString(src.friendStealQuietHours.end, oldSteal.end || '07:00'),
            continueFarm: src.friendStealQuietHours.continueFarm !== undefined
                ? !!src.friendStealQuietHours.continueFarm
                : (oldSteal.continueFarm !== undefined ? !!oldSteal.continueFarm : true),
        };
    }

    if (Array.isArray(src.friendBlacklist)) {
        cfg.friendBlacklist = src.friendBlacklist.map(Number).filter((n: number) => Number.isFinite(n) && n > 0);
    }

    if (Array.isArray(src.ranchFriendBlacklist)) {
        cfg.ranchFriendBlacklist = src.ranchFriendBlacklist.map(Number).filter((n: number) => Number.isFinite(n) && n > 0);
    }

    if (src.knownFriendGids !== undefined) {
        cfg.knownFriendGids = normalizeKnownFriendGids(src.knownFriendGids, cfg.knownFriendGids);
    }

    if (src.knownFriendGidSyncCooldownSec !== undefined) {
        cfg.knownFriendGidSyncCooldownSec = normalizeKnownFriendGidSyncCooldownSec(
            src.knownFriendGidSyncCooldownSec,
            cfg.knownFriendGidSyncCooldownSec,
        );
    }

    if (src.friendsListCacheTtlSec !== undefined) {
        cfg.friendsListCacheTtlSec = normalizeFriendsListCacheTtlSec(
            src.friendsListCacheTtlSec,
            cfg.friendsListCacheTtlSec,
        );
    }

    if (Array.isArray(src.plantBlacklist)) {
        cfg.plantBlacklist = src.plantBlacklist.map(Number).filter((n: number) => Number.isFinite(n) && n > 0);
    }

    if (Array.isArray(src.friendItemAutoPlaceGids)) {
        cfg.friendItemAutoPlaceGids = normalizeKnownFriendGids(src.friendItemAutoPlaceGids);
    }

    if (Array.isArray(src.friendItemAutoPlaceItemIds)) {
        cfg.friendItemAutoPlaceItemIds = normalizeKnownFriendGids(src.friendItemAutoPlaceItemIds);
    }

    if (src.friendItemAutoPlaceIntervalMinutes !== undefined && src.friendItemAutoPlaceIntervalMinutes !== null) {
        cfg.friendItemAutoPlaceIntervalMinutes = normalizeFriendItemAutoPlaceIntervalMinutes(src.friendItemAutoPlaceIntervalMinutes);
    }

    if (src.stealDelaySeconds !== undefined && src.stealDelaySeconds !== null) {
        cfg.stealDelaySeconds = Math.max(0, Math.min(300, Number(src.stealDelaySeconds) || 0));
    }

    if (Array.isArray(src.stealBlacklist)) {
        cfg.stealBlacklist = normalizeKnownFriendGids(src.stealBlacklist, []);
    }

    if (src.stealMatureDelayMinutes !== undefined && src.stealMatureDelayMinutes !== null) {
        cfg.stealMatureDelayMinutes = Math.max(0, Math.min(1440, Number(src.stealMatureDelayMinutes) || 0));
    }

    if (src.plantOrderRandom !== undefined && src.plantOrderRandom !== null) {
        cfg.plantOrderRandom = !!src.plantOrderRandom;
    }

    if (src.plantDelaySeconds !== undefined && src.plantDelaySeconds !== null) {
        cfg.plantDelaySeconds = Math.max(0, Math.min(60, Number(src.plantDelaySeconds) || 0));
    }

    if (src.fertilizerBuyOrganicCount !== undefined && src.fertilizerBuyOrganicCount !== null) {
        cfg.fertilizerBuyOrganicCount = Math.max(0, Math.min(10000, Number(src.fertilizerBuyOrganicCount) || 0));
    }

    if (src.fertilizerBuyOrganicThresholdHours !== undefined && src.fertilizerBuyOrganicThresholdHours !== null) {
        cfg.fertilizerBuyOrganicThresholdHours = Math.max(0, Math.min(990, Number(src.fertilizerBuyOrganicThresholdHours) || 0));
    }

    if (src.fertilizerBuyNormalCount !== undefined && src.fertilizerBuyNormalCount !== null) {
        cfg.fertilizerBuyNormalCount = Math.max(0, Math.min(10000, Number(src.fertilizerBuyNormalCount) || 0));
    }

    if (src.fertilizerBuyNormalThresholdHours !== undefined && src.fertilizerBuyNormalThresholdHours !== null) {
        cfg.fertilizerBuyNormalThresholdHours = Math.max(0, Math.min(990, Number(src.fertilizerBuyNormalThresholdHours) || 0));
    }

    if (src.fertilizerBuyCheckIntervalMinutes !== undefined && src.fertilizerBuyCheckIntervalMinutes !== null) {
        cfg.fertilizerBuyCheckIntervalMinutes = Math.max(1, Math.min(1440, Number(src.fertilizerBuyCheckIntervalMinutes) || 30));
    }

    if (src.emailClaimHour !== undefined && src.emailClaimHour !== null) {
        cfg.emailClaimHour = normalizeEmailClaimHour(src.emailClaimHour, cfg.emailClaimHour);
    }

    if (src.bagSeedPriority !== undefined && src.bagSeedPriority !== null) {
        cfg.bagSeedPriority = normalizeBagSeedPriority(src.bagSeedPriority);
    }

    if (src.bagSeedMultiLandReservationEnabled !== undefined && src.bagSeedMultiLandReservationEnabled !== null) {
        cfg.bagSeedMultiLandReservationEnabled = !!src.bagSeedMultiLandReservationEnabled;
    }

    if (src.bagSeedLandTypes !== undefined && src.bagSeedLandTypes !== null) {
        cfg.bagSeedLandTypes = normalizeBagSeedLandTypes(src.bagSeedLandTypes);
    }

    if (src.bagSeedDefaultLandTypes !== undefined && src.bagSeedDefaultLandTypes !== null) {
        cfg.bagSeedDefaultLandTypes = normalizeBagSeedDefaultLandTypes(src.bagSeedDefaultLandTypes);
    }

    if (src.bagSeedFallbackStrategy !== undefined && src.bagSeedFallbackStrategy !== null) {
        cfg.bagSeedFallbackStrategy = normalizeBagSeedFallbackStrategy(src.bagSeedFallbackStrategy, cfg.bagSeedFallbackStrategy);
    }

    if (src.plantingLandOverrides !== undefined && src.plantingLandOverrides !== null) {
        cfg.plantingLandOverrides = normalizePlantingLandOverrides(src.plantingLandOverrides);
    }

    if (src.twoByTwoRegion !== undefined && src.twoByTwoRegion !== null) {
        cfg.twoByTwoRegion = normalizeTwoByTwoRegion(src.twoByTwoRegion);
    }

    if (src.autoAcceptFriendMinLevel !== undefined && src.autoAcceptFriendMinLevel !== null) {
        cfg.autoAcceptFriendMinLevel = normalizeAutoAcceptFriendMinLevel(src.autoAcceptFriendMinLevel, cfg.autoAcceptFriendMinLevel);
    }

    if (src.autoAcceptRequireOwnLevel !== undefined && src.autoAcceptRequireOwnLevel !== null) {
        cfg.autoAcceptRequireOwnLevel = !!src.autoAcceptRequireOwnLevel;
    }

    if (src.kickoutRelogin !== undefined && src.kickoutRelogin !== null) {
        cfg.kickoutRelogin = normalizeKickoutRelogin(src.kickoutRelogin);
    }

    if (src.kickoutDelayMinutes !== undefined) {
        cfg.kickoutDelayMinutes = normalizeKickoutDelayMinutes(src.kickoutDelayMinutes);
    }

    if (src.autoAcceptHarvestStealEnabled !== undefined && src.autoAcceptHarvestStealEnabled !== null) {
        cfg.autoAcceptHarvestStealEnabled = !!src.autoAcceptHarvestStealEnabled;
    }

    if (src.autoAcceptHarvestStealHarvest !== undefined && src.autoAcceptHarvestStealHarvest !== null) {
        cfg.autoAcceptHarvestStealHarvest = normalizeAutoAcceptHarvestStealHarvest(src.autoAcceptHarvestStealHarvest, cfg.autoAcceptHarvestStealHarvest);
    }

    if (src.autoAcceptHarvestStealSteal !== undefined && src.autoAcceptHarvestStealSteal !== null) {
        cfg.autoAcceptHarvestStealSteal = normalizeAutoAcceptHarvestStealSteal(src.autoAcceptHarvestStealSteal, cfg.autoAcceptHarvestStealSteal);
    }

    return cfg;
}

// ============ Global Config (mutable shared state) ============

accountFallbackConfig = {
    ...DEFAULT_ACCOUNT_CONFIG,
    automation: { ...DEFAULT_ACCOUNT_CONFIG.automation, fertilizer_land_types: [...DEFAULT_FERTILIZER_LAND_TYPES] },
    intervals: { ...DEFAULT_ACCOUNT_CONFIG.intervals },
    friendQuietHours: { ...DEFAULT_ACCOUNT_CONFIG.friendQuietHours },
    friendStealQuietHours: { ...DEFAULT_ACCOUNT_CONFIG.friendStealQuietHours },
    knownFriendGids: [],
    knownFriendGidSyncCooldownSec: DEFAULT_KNOWN_FRIEND_GID_SYNC_COOLDOWN_SEC,
    friendsListCacheTtlSec: DEFAULT_FRIENDS_LIST_CACHE_TTL_SEC,
};

const globalConfig: GlobalConfig = {
    accountConfigs: Object.create(null),
    defaultAccountConfig: cloneAccountConfig(DEFAULT_ACCOUNT_CONFIG),
    ui: {
        theme: 'light',
    },
    loginSettings: { ...DEFAULT_LOGIN_SETTINGS },
    offlineReminder: { ...DEFAULT_OFFLINE_REMINDER },
    // 全局发件箱：默认空凭据，等管理员在面板里配；也可用 BOT_SMTP_* 环境变量预置。
    smtp: {
        host: process.env.BOT_SMTP_HOST || '',
        port: Number.parseInt(process.env.BOT_SMTP_PORT || '465', 10),
        secure: String(process.env.BOT_SMTP_SECURE || 'true') !== 'false',
        user: process.env.BOT_SMTP_USER || '',
        pass: process.env.BOT_SMTP_PASS || '',
        fromName: process.env.BOT_SMTP_FROM_NAME || 'QQ农场 Bot',
    },
    qqBotPush: { ...DEFAULT_QQ_BOT_PUSH, eventKeys: [...DEFAULT_QQ_BOT_PUSH.eventKeys] },
    systemConfig: null,
};

function resolveAccountId(accountId: unknown): string {
    const direct = (accountId !== undefined && accountId !== null) ? String(accountId).trim() : '';
    if (direct) return direct;
    const envId = String((process as any).env.FARM_ACCOUNT_ID || '').trim();
    return envId;
}

function loadGlobalConfig(): void {
    try {
        ensureDataDir();
        const data: any = configStorage.load({ migrate: !process.env.FARM_ACCOUNT_ID });
        if (data && typeof data === 'object') {
            accountFallbackConfig = cloneAccountConfig(DEFAULT_ACCOUNT_CONFIG);
            globalConfig.defaultAccountConfig = cloneAccountConfig(accountFallbackConfig);

            const cfgMap = (data.accountConfigs && typeof data.accountConfigs === 'object')
                ? data.accountConfigs
                : {};
            globalConfig.accountConfigs = Object.create(null);
            for (const [id, cfg] of Object.entries(cfgMap)) {
                const sid = String(id || '').trim();
                if (!sid) continue;
                globalConfig.accountConfigs[sid] = normalizeAccountConfig(cfg, DEFAULT_ACCOUNT_CONFIG);
            }
            globalConfig.ui = { ...globalConfig.ui, ...(data.ui || {}) };
            const theme = String(globalConfig.ui.theme || '').toLowerCase();
            globalConfig.ui.theme = theme === 'light' ? 'light' : 'dark';

            // offlineReminder / qqBotPush normalization done in global-config
            if (data.offlineReminder && typeof data.offlineReminder === 'object') {
                globalConfig.offlineReminder = data.offlineReminder;
            }
            if (data.qqBotPush && typeof data.qqBotPush === 'object') {
                globalConfig.qqBotPush = data.qqBotPush;
            }
            if (data.smtp && typeof data.smtp === 'object') {
                globalConfig.smtp = {
                    ...globalConfig.smtp,
                    ...data.smtp,
                    port: Number.parseInt(data.smtp.port, 10) || globalConfig.smtp.port,
                    secure: data.smtp.secure !== false,
                };
            }

            if (data.loginSettings && typeof data.loginSettings === 'object') {
                globalConfig.loginSettings = {
                    wechatQrLogin: typeof data.loginSettings.wechatQrLogin === 'boolean'
                        ? data.loginSettings.wechatQrLogin
                        : DEFAULT_LOGIN_SETTINGS.wechatQrLogin,
                    qqQrLogin: typeof data.loginSettings.qqQrLogin === 'boolean'
                        ? data.loginSettings.qqQrLogin
                        : DEFAULT_LOGIN_SETTINGS.qqQrLogin,
                    napCatEndpoint: typeof data.loginSettings.napCatEndpoint === 'string'
                        ? data.loginSettings.napCatEndpoint.trim()
                        : DEFAULT_LOGIN_SETTINGS.napCatEndpoint,
                    napCatSignature: typeof data.loginSettings.napCatSignature === 'string'
                        ? data.loginSettings.napCatSignature.trim()
                        : DEFAULT_LOGIN_SETTINGS.napCatSignature,
                };
            }

            if (data.systemConfig && typeof data.systemConfig === 'object') {
                const srcDevice = (data.systemConfig.deviceInfo && typeof data.systemConfig.deviceInfo === 'object')
                    ? data.systemConfig.deviceInfo : {};
                const deviceOs = String(srcDevice.os || data.systemConfig.os || 'Windows').trim();
                const savedTopVersion = String(data.systemConfig.clientVersion || '').trim();
                const savedDeviceVersion = String(srcDevice.clientVersion || '').trim();
                const savedVersion = savedDeviceVersion || savedTopVersion;
                const savedVersionUpdatedAt = Number(data.systemConfig.clientVersionUpdatedAt);
                const {
                    clientVersion: deviceClientVersion,
                    clientVersionUpdatedAt: deviceClientVersionUpdatedAt,
                } = resolveClientVersion(savedVersion, savedVersionUpdatedAt);
                const wxVersion = resolveClientVersion(data.systemConfig.wxClientVersion, data.systemConfig.wxClientVersionUpdatedAt, 'wx');
                const normalizedSystemConfig = {
                    serverUrl: String(data.systemConfig.serverUrl || '').trim(),
                    clientVersion: deviceClientVersion,
                    clientVersionUpdatedAt: deviceClientVersionUpdatedAt,
                    wxClientVersion: wxVersion.clientVersion,
                    wxClientVersionUpdatedAt: wxVersion.clientVersionUpdatedAt,
                    platform: String(data.systemConfig.platform || 'qq').trim(),
                    os: deviceOs,
                    timeZone: normalizeTimeZone(data.systemConfig.timeZone || DEFAULT_TIME_ZONE),
                    deviceInfo: {
                        os: deviceOs,
                        clientVersion: deviceClientVersion,
                        sysSoftware: String(srcDevice.sysSoftware || 'Windows').trim(),
                        network: String(srcDevice.network || 'wifi').trim(),
                        memory: String(srcDevice.memory || '16384').trim(),
                        deviceId: String(srcDevice.deviceId || 'DESKTOP-PC<WPC>').trim(),
                        userAgent: String(srcDevice.userAgent || '').trim(),
                    },
                    // 掉线重登 / 启动自动上线：重建白名单必须带上，否则重启后被静默重置回默认值。
                    autoCodeRefresh: normalizeAutoCodeRefresh(data.systemConfig.autoCodeRefresh),
                    autoStartAccounts: data.systemConfig.autoStartAccounts !== false,
                };
                systemConfigMigrated = savedTopVersion !== deviceClientVersion
                    || savedDeviceVersion !== deviceClientVersion
                    || Number(data.systemConfig.clientVersionUpdatedAt) !== deviceClientVersionUpdatedAt
                    || data.systemConfig.wxClientVersion !== wxVersion.clientVersion
                    || Number(data.systemConfig.wxClientVersionUpdatedAt) !== wxVersion.clientVersionUpdatedAt
                    || data.systemConfig.timeZone !== normalizedSystemConfig.timeZone;
                globalConfig.systemConfig = normalizedSystemConfig;
            }
        }
    } catch (e: any) {
        console.error('加载配置失败:', e.message);
        throw storageError('读取', STORE_FILE, e);
    }
}

module.exports = {
    // File paths
    STORE_FILE,
    configStorage,
    ACCOUNTS_FILE,
    KNOWN_FRIEND_GIDS_DIR,
    YISHU_SHARE_KEYS_DIR,
    // Constants
    ALLOWED_PLANTING_STRATEGIES,
    ALLOWED_BAG_SEED_FALLBACK_STRATEGIES,
    PUSHOO_CHANNELS,
    DEFAULT_FERTILIZER_LAND_TYPES,
    FERTILIZER_LAND_TYPE_SET,
    INTERVAL_MAX_SEC,
    DEFAULT_KNOWN_FRIEND_GID_SYNC_COOLDOWN_SEC,
    DEFAULT_FRIENDS_LIST_CACHE_TTL_SEC,
    DEFAULT_OFFLINE_REMINDER,
    DEFAULT_LOGIN_SETTINGS,
    DEFAULT_ACCOUNT_CONFIG,
    ALLOWED_AUTOMATION_KEYS,
    // Mutable shared state (by reference)
    globalConfig,
    get accountFallbackConfig() { return accountFallbackConfig; },
    set accountFallbackConfig(v: AccountConfig) { accountFallbackConfig = v; },
    get systemConfigMigrated() { return systemConfigMigrated; },
    set systemConfigMigrated(v: boolean) { systemConfigMigrated = !!v; },
    // Helpers
    normalizeKnownFriendGids,
    normalizeKnownFriendGidSyncCooldownSec,
    normalizeFriendsListCacheTtlSec,
    normalizeEmailClaimHour,
    normalizeBagSeedPriority,
    normalizeBagSeedLandTypes,
    normalizeBagSeedDefaultLandTypes,
    normalizeBagSeedFallbackStrategy,
    normalizePlantingLandOverrides,
    normalizeTwoByTwoRegion,
    normalizeKickoutRelogin,
    normalizeKickoutDelayMinutes,
    normalizeFertilizerMode,
    normalizeFertilizerLandTypes,
    normalizeTimeString,
    normalizeIntervals,
    normalizeAutoAcceptFriendMinLevel,
    normalizeAutoAcceptHarvestStealHarvest,
    normalizeAutoAcceptHarvestStealSteal,
    normalizeAccountConfig,
    cloneAccountConfig,
    resolveAccountId,
    loadGlobalConfig,
};
