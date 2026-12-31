import type { AutomationConfig, FertilizerLandType, FertilizerMode } from '../types/config';
export {};

const { normalizeRanchSetting } = require('./ranch-automation');
const {
    normalizeMysteryShopBuyTypes,
    normalizeMysteryShopSeedTiers,
    normalizeMysteryShopSeedIds,
} = require('./mystery-shop-policy');

const FERTILIZER_MODES = new Set<FertilizerMode>(['both', 'normal', 'organic', 'smart', 'none', 'normal_ripen', 'organic_ripen']);
const DEFAULT_FERTILIZER_LAND_TYPES: FertilizerLandType[] = ['purple-gold', 'gold', 'black', 'red', 'normal'];
const FERTILIZER_LAND_TYPE_SET = new Set<string>(['blue-crystal', ...DEFAULT_FERTILIZER_LAND_TYPES]);

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
    // 历史双循环 bug 曾把数值键写成布尔 true；拒绝布尔转 1，直接回落到正常默认值。
    if (typeof value === 'boolean') return fallback;
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, Math.floor(n)));
}

function normalizeFertilizerModeValue(value: unknown, fallback: FertilizerMode): FertilizerMode {
    return FERTILIZER_MODES.has(value as FertilizerMode) ? value as FertilizerMode : fallback;
}

function normalizeFertilizerLandTypesValue(input: unknown, fallback: FertilizerLandType[]): FertilizerLandType[] {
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

function normalizeGidList(value: unknown): number[] {
    if (!Array.isArray(value)) return [];
    const out: number[] = [];
    for (const item of value) {
        const n = Number.parseInt(item as string, 10);
        if (!Number.isFinite(n) || n <= 0 || out.includes(n)) continue;
        out.push(n);
    }
    return out;
}

function normalizeUidWhitelist(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    const out: string[] = [];
    for (const item of value) {
        const uid = String(item ?? '').trim();
        if (/^[1-9]\d{4,19}$/.test(uid) && !out.includes(uid)) out.push(uid);
    }
    return out;
}

/**
 * 非布尔（非纯开关）automation 键的唯一归一化入口。
 * 新增非布尔 automation 键必须在这里登记，否则布尔兜底 `!!value` 会损坏类型。
 */
export function applyNormalizedAutomationEntry(
    target: Record<string, any>,
    key: string,
    value: unknown,
    defaultAutomation: Record<string, any> = {},
): void {
    if (Object.keys(defaultAutomation).length > 0 && !Object.hasOwn(defaultAutomation, key)) return;
    if (key.startsWith('ranch_')) {
        target[key] = normalizeRanchSetting(key, value);
        return;
    }
    switch (key) {
        case 'fertilizer':
            target.fertilizer = normalizeFertilizerModeValue(value, target.fertilizer || defaultAutomation.fertilizer || 'both');
            return;
        case 'fertilizer_land_types':
            target.fertilizer_land_types = normalizeFertilizerLandTypesValue(
                value,
                target.fertilizer_land_types || DEFAULT_FERTILIZER_LAND_TYPES,
            );
            return;
        case 'fertilizer_smart_seconds':
            target.fertilizer_smart_seconds = clampInt(value, 30, 3600, 300);
            return;
        case 'rare_shop_execute_time': {
            const match = /^(\d{1,2}):(\d{2})$/.exec(String(value || '').trim());
            const hour = Number(match?.[1]);
            const minute = Number(match?.[2]);
            target.rare_shop_execute_time = match && hour < 24 && minute < 60
                ? `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
                : '';
            return;
        }
        case 'rare_shop_stagger_minutes':
            target.rare_shop_stagger_minutes = clampInt(value, 0, 59, 0);
            return;
        case 'travel_auto_dog_strategy':
            target.travel_auto_dog_strategy = value === 'smart' || value === 'random' || value === 'fastest' ? value : 'fastest';
            return;
        case 'travel_auto_invite_uids':
        case 'travel_auto_accept_uids':
            target[key] = normalizeUidWhitelist(value);
            return;
        case 'close_friend_auto_gids':
            target.close_friend_auto_gids = normalizeGidList(value);
            return;
        case 'close_friend_auto_interval_minutes':
            target.close_friend_auto_interval_minutes = clampInt(value, 5, 1440, 30);
            return;
        case 'mystery_shop_buy_types':
            target.mystery_shop_buy_types = normalizeMysteryShopBuyTypes(value);
            return;
        case 'mystery_shop_seed_tiers':
            target.mystery_shop_seed_tiers = normalizeMysteryShopSeedTiers(value);
            return;
        case 'mystery_shop_seed_ids':
            target.mystery_shop_seed_ids = normalizeMysteryShopSeedIds(value);
            return;
        case 'pet_auto_feed_target_days':
            target.pet_auto_feed_target_days = clampInt(value, 1, 365, 3);
            return;
        case 'restaurant_auto_interval_minutes':
            target.restaurant_auto_interval_minutes = clampInt(value, 1, 1440, 3);
            return;
        case 'restaurant_auto_min_gold':
            target.restaurant_auto_min_gold = clampInt(value, 0, 100000000, 2000);
            return;
        case 'restaurant_restock_threshold_percent':
            target.restaurant_restock_threshold_percent = clampInt(value, 0, 99, 20);
            return;
        default:
            target[key] = !!value;
    }
}

/** 判断该键是否会落入末尾的 `!!value` 布尔兜底（非布尔键落进去即为归一化配置缺失规则）。 */
export function usesBooleanAutomationFallback(key: string): boolean {
    return !key.startsWith('ranch_') && !SPECIAL_NON_BOOLEAN_AUTOMATION_KEYS.includes(key);
}

export const SPECIAL_NON_BOOLEAN_AUTOMATION_KEYS = Object.freeze([
    'fertilizer',
    'fertilizer_land_types',
    'fertilizer_smart_seconds',
    'rare_shop_execute_time',
    'rare_shop_stagger_minutes',
    'travel_auto_dog_strategy',
    'travel_auto_invite_uids',
    'travel_auto_accept_uids',
    'close_friend_auto_gids',
    'close_friend_auto_interval_minutes',
    'mystery_shop_buy_types',
    'mystery_shop_seed_tiers',
    'mystery_shop_seed_ids',
    'pet_auto_feed_target_days',
    'restaurant_auto_interval_minutes',
    'restaurant_auto_min_gold',
    'restaurant_restock_threshold_percent',
]);

export type { AutomationConfig };
