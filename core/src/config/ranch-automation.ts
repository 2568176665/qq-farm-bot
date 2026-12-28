import { animalMap, cubMap } from './ranch-animals';

const RANCH_FEED_STAGES = ['any', 'longest', 'to_production', 'near_harvest'] as const;
export type RanchFeedStage = typeof RANCH_FEED_STAGES[number];
export const RANCH_NEAR_HARVEST_MS = 10 * 60_000;

export const RANCH_STRATEGIES = ['level', 'preferred', 'bag_priority', 'giant_book'] as const;
export type RanchStrategy = typeof RANCH_STRATEGIES[number];
export const RANCH_FALLBACK_STRATEGIES = ['level', 'preferred'] as const;
export type RanchFallbackStrategy = typeof RANCH_FALLBACK_STRATEGIES[number];

export const RANCH_AUTOMATION_DEFAULTS = {
    ranch_harvest: true,
    ranch_produce: true,
    ranch_buy: true,
    ranch_activate_shed: true,
    ranch_upgrade: true,
    ranch_sell: true,
    // 旧总开关仅用于兼容旧配置；运行时分别检查两种货币开关。
    ranch_market_organic: true,
    ranch_market_organic_poop: true,
    ranch_market_organic_pinecone: true,
    // 松果换金券（牧场好物货架）消耗高级货币，默认关闭，必须由用户显式开启。
    ranch_market_pinecone_gold: false,
    // 只买折扣松果化肥：默认关；只在限时折扣期内用松果兑换化肥，原价与旧总开关不推导开启它。
    ranch_market_discount_pinecone: false,
    // 集市自动兑换资源保护：0 表示不额外限制（向后兼容）。
    ranch_market_poop_reserve: 0,
    ranch_market_poop_daily: 0,
    ranch_market_pinecone_reserve: 0,
    ranch_market_pinecone_daily: 0,
    ranch_grass: true,
    ranch_grass_buy: true,
    ranch_grass_threshold_percent: 20,
    ranch_fill_cans: true,
    ranch_feed_normal: true,
    ranch_feed_normal_stage: 'longest' as RanchFeedStage,
    ranch_feed_organic: true,
    ranch_feed_organic_stage: 'near_harvest' as RanchFeedStage,
    ranch_clean: true,
    // 好友牧场独立总开关：只门控五个好友动作，关闭时保留子动作勾选。
    ranch_friend_enabled: true,
    ranch_stroke: true,
    ranch_friend_steal: true,
    ranch_friend_produce: false,
    ranch_friend_clean: true,
    ranch_friend_mosquito: true,
    ranch_task: true,
    ranch_illustrated: true,
    ranch_share: true,
    ranch_daily_benefit: true,
    ranch_lab_auto: false,
    ranch_decor_place: false,
    ranch_decor_gift: false,
    ranch_open_shiny_gift: true,
    ranch_check_minutes: 5,
    // 0 或等于 ranch_check_minutes 表示固定间隔；大于 min 时在 [min, max] 内随机取整分钟。
    ranch_check_max_minutes: 0,
    ranch_strategy: 'level' as RanchStrategy,
    ranch_bag_fallback: 'level' as RanchFallbackStrategy,
    // 自动点亮巨大图鉴没有当前可购买目标时使用的回退策略，独立于背包缺货回退。
    ranch_giant_book_fallback: 'level' as RanchFallbackStrategy,
    ranch_coop_animal: 0,
    ranch_shed_animal: 0,
    ranch_coop_cub_priority: [] as number[],
    ranch_shed_cub_priority: [] as number[],
};

export type RanchAutomationConfig = typeof RANCH_AUTOMATION_DEFAULTS;
export const RANCH_SWITCH_KEYS = Object.keys(RANCH_AUTOMATION_DEFAULTS).filter(key => typeof RANCH_AUTOMATION_DEFAULTS[key as keyof RanchAutomationConfig] === 'boolean');
export const RANCH_ANIMAL_OPTIONS = [...animalMap.values()].filter(animal => animal.enable_flag).map(animal => ({ value: animal.id, label: animal.name, kind: animal.husbandry_type }));

/** 受「好友牧场」总开关门控的五个动作，顺序与后端 FRIEND_CONTROLS 一致。 */
export const RANCH_FRIEND_ACTION_KEYS = [
    'ranch_stroke',
    'ranch_friend_steal',
    'ranch_friend_produce',
    'ranch_friend_clean',
    'ranch_friend_mosquito',
] as const;

/**
 * 好友牧场总开关是后加的字段。旧配置缺少它但存有子动作时按已有子动作推导，
 * 避免升级后误把原本全关的账号开启或把开启中的账号关掉；已有显式布尔值时原样保留。
 */
export function migrateRanchFriendMasterAutomation(input: Record<string, any>): Record<string, any> {
    const result = { ...input };
    if (typeof result.ranch_friend_enabled !== 'boolean' && RANCH_FRIEND_ACTION_KEYS.some(key => key in result)) {
        result.ranch_friend_enabled = RANCH_FRIEND_ACTION_KEYS.some(key => result[key] === true);
    }
    return result;
}

export function normalizeRanchSetting(key: string, value: unknown): boolean | number | string | number[] {
    if (key === 'ranch_feed_normal_stage' || key === 'ranch_feed_organic_stage') {
        if (typeof value !== 'string' || !RANCH_FEED_STAGES.includes(value as RanchFeedStage)) {
            throw Object.assign(new Error('请选择有效的罐头使用时机'), { code: 'INVALID_CONFIG' });
        }
        return value;
    }
    if (key === 'ranch_strategy') {
        if (!RANCH_STRATEGIES.includes(String(value) as RanchStrategy)) throw Object.assign(new Error('请选择有效的养殖策略'), { code: 'INVALID_CONFIG' });
        return String(value) as RanchStrategy;
    }
    if (key === 'ranch_bag_fallback' || key === 'ranch_giant_book_fallback') {
        if (!RANCH_FALLBACK_STRATEGIES.includes(String(value) as RanchFallbackStrategy)) throw Object.assign(new Error('请选择有效的养殖策略'), { code: 'INVALID_CONFIG' });
        return String(value) as RanchFallbackStrategy;
    }
    if (key === 'ranch_coop_animal' || key === 'ranch_shed_animal') {
        const id = Number(value);
        if (id !== 0 && !RANCH_ANIMAL_OPTIONS.some(animal => animal.value === id && animal.kind === (key === 'ranch_coop_animal' ? '窝' : '棚'))) {
            throw Object.assign(new Error('所选动物不适用于当前窝或棚'), { code: 'INVALID_CONFIG' });
        }
        return id;
    }
    if (key === 'ranch_coop_cub_priority' || key === 'ranch_shed_cub_priority') {
        const housing = key === 'ranch_coop_cub_priority' ? '窝' : '棚';
        if (!Array.isArray(value) || value.some(id => cubMap.get(id)?.husbandry_type !== housing)) {
            throw Object.assign(new Error(`${housing}的背包顺序只能包含适用于${housing}的幼崽`), { code: 'INVALID_CONFIG' });
        }
        return [...new Set<number>(value)];
    }
    if (key === 'ranch_check_minutes') {
        const number = Number(value);
        if (!Number.isInteger(number) || number < 1 || number > 60) {
            throw Object.assign(new Error('牧场巡查间隔必须是 1–60 的整数分钟'), { code: 'INVALID_CONFIG' });
        }
        return number;
    }
    if (key === 'ranch_check_max_minutes') {
        const number = Number(value);
        if (!Number.isInteger(number) || number < 0 || number > 60) {
            throw Object.assign(new Error('牧场巡查间隔上限必须是 0–60 的整数分钟'), { code: 'INVALID_CONFIG' });
        }
        return number;
    }
    if (key === 'ranch_grass_threshold_percent') {
        const number = Number(value);
        if (!Number.isInteger(number) || number < 1 || number > 100) {
            throw Object.assign(new Error('牧草补充阈值必须是 1–100 的整数百分比'), { code: 'INVALID_CONFIG' });
        }
        return number;
    }
    if (key === 'ranch_market_poop_reserve' || key === 'ranch_market_poop_daily'
        || key === 'ranch_market_pinecone_reserve' || key === 'ranch_market_pinecone_daily') {
        const number = Number(value);
        if (!Number.isInteger(number) || number < 0 || number > 1_000_000_000) {
            throw Object.assign(new Error('集市兑换保留量与每日上限必须是 0–1000000000 的整数'), { code: 'INVALID_CONFIG' });
        }
        return number;
    }
    if (typeof value !== 'boolean') throw Object.assign(new Error('牧场开关必须为布尔值'), { code: 'INVALID_CONFIG' });
    return value;
}

/** 集市开关按「货币 + 货架」拆分：1008 松果同时对应化肥与金券两个独立货架。 */
export const RANCH_MARKET_SWITCH_BY_CURRENCY = {
    7002: ['ranch_market_organic_poop'],
    1008: ['ranch_market_organic_pinecone', 'ranch_market_pinecone_gold'],
} as const;
export const RANCH_MARKET_SWITCH_KEYS: string[] = Object.values(RANCH_MARKET_SWITCH_BY_CURRENCY).flat();
/** 旧总开关只迁移两个化肥开关；松果换金券不能由旧开关隐式开启。 */
const LEGACY_MARKET_SWITCH_KEYS = ['ranch_market_organic_poop', 'ranch_market_organic_pinecone'] as const;

/** 折扣松果通行开关：开启后也参与集市巡查与松果到账唤醒，与原价松果档共用同一天预算。 */
export const RANCH_MARKET_DISCOUNT_KEY = 'ranch_market_discount_pinecone' as const;

/** 旧配置的总开关只填充缺失的化肥字段，已明确设置的独立开关优先。 */
export function migrateRanchMarketAutomation(input: Record<string, any>): Record<string, any> {
    const result = { ...input };
    if (typeof result.ranch_market_organic === 'boolean') {
        for (const key of LEGACY_MARKET_SWITCH_KEYS) {
            if (result[key] === undefined) result[key] = result.ranch_market_organic;
        }
    }
    return result;
}

function marketSwitchOn(key: string, input: Partial<RanchAutomationConfig>): boolean {
    // 金券开关永不回退旧总开关，避免升级或局部配置测试时误烧松果。
    if (key === 'ranch_market_pinecone_gold') return input.ranch_market_pinecone_gold === true;
    return (input[key as keyof RanchAutomationConfig] ?? input.ranch_market_organic) === true;
}

export function isRanchMarketEnabled(input: Partial<RanchAutomationConfig>): boolean {
    return RANCH_MARKET_SWITCH_KEYS.some(key => marketSwitchOn(key, input))
        || input[RANCH_MARKET_DISCOUNT_KEY] === true;
}

/** 松果到账是否需要唤醒集市巡查：原价化肥、金券或折扣开关任一开启即可。 */
export function isRanchMarketCurrencyEnabled(currencyId: number, input: Partial<RanchAutomationConfig>): boolean {
    if (currencyId === 1008 && input[RANCH_MARKET_DISCOUNT_KEY] === true) return true;
    const keys = RANCH_MARKET_SWITCH_BY_CURRENCY[currencyId as keyof typeof RANCH_MARKET_SWITCH_BY_CURRENCY];
    return !!keys && keys.some(key => marketSwitchOn(key, input));
}

/** 牧场巡查间隔（毫秒）：只设 min 或 max<=min 时固定为 min，否则在 [min, max] 闭区间随机整分钟。 */
export function ranchCheckIntervalMs(input: { ranch_check_minutes?: number; ranch_check_max_minutes?: number }, random: () => number = Math.random): number {
    const min = Number.isInteger(Number(input.ranch_check_minutes)) && Number(input.ranch_check_minutes) >= 1
        ? Math.min(60, Number(input.ranch_check_minutes)) : RANCH_AUTOMATION_DEFAULTS.ranch_check_minutes;
    const max = Number.isInteger(Number(input.ranch_check_max_minutes)) ? Number(input.ranch_check_max_minutes) : 0;
    const minutes = max > min ? min + Math.floor(Math.max(0, Math.min(0.999999999999, random())) * (max - min + 1)) : min;
    return minutes * 60_000;
}
