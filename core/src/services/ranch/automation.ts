import type { RanchAutomationConfig, RanchFeedStage } from '../../config/ranch-automation';
import type { RanchFriend } from './friend-roster';
import type { FriendPatrolProgress } from './friends';
import { getRanchFriendList, refreshRanchFriendStatus } from './friend-roster';
import { postToMaster } from '../friend/gid-manager';
export {};

const { RANCH_SWITCH_KEYS, RANCH_MARKET_SWITCH_KEYS, RANCH_MARKET_DISCOUNT_KEY, RANCH_NEAR_HARVEST_MS, isRanchMarketEnabled, ranchCheckIntervalMs } = require('../../config/ranch-automation');
const { getAutomation, getRanchFriendBlacklist } = require('../../models/store');
const { inScene, isUnlocked } = require('./transport');
const { loadRaw, isPendingShed, shedAwaitingActivation, snapshot, inventory, catalog, market, readMarketRotation, balance } = require('./state');
const { cubMap, canMap, quantity } = require('./model');
const { prepareAction, operate } = require('./actions');
const { getGiantBookEntries } = require('./book');
const { selectGiantBookTarget, resolveRanchAnimalStrategy } = require('./giant-book-target');
const { automationBudget } = require('../automation-budget');
const { getServerTimeSec, log, randomDelay } = require('../../utils/utils');
const { getShopGoodsById } = require('../../config/gameConfig');
const reservations = require('./operation-state');
const { getAmbientSendContext, runWithSendContext } = require('./context');
const daily = require('./daily');
const interactions = require('./friends');

let nextCheckAt = 0;
// 已完成阶段只对当前游戏日有效：跨日必须重新检查每日任务/分享/福利，
// 否则上一轮让路时留下的 phase 标记会把新一天的领取一直跳过。
let dailyPhaseDateKey = '';
let lastCycleEndAt = 0;
let retryAt = 0;
let nextFriendIndex = 0;
let friendVisits = 0;
let pendingFriend: { gid: string; progress: FriendPatrolProgress } | null = null;
let patrolFriends: RanchFriend[] | null = null;
let patrolStatusRefresh = { attempted: new Set<number>(), lastAt: 0, rejected: false };
const friendRetryAt = new Map<number, number>();
let cycleStartedAt = 0;
let cycleChanged = false;
let ownRecheckUsed = false;
const completedPhases = new Set<string>();
const completedSteps = new Set<string>();
const pendingBookKinds = new Set<'normal' | 'giant'>();
/** 罐头桶满记忆：桶 ID（7003/7004）-> 记满时桶内剩余秒数；喂养消耗后自动解除，避免跨轮空打 1003002。 */
const canBucketFullAt = new Map<number, bigint>();
function canBucketId(itemId: number): number {
    return canMap.get(Number(itemId))?.feed_type === '有机罐头' ? 7004 : 7003;
}
/** 闪耀礼包（牧场背包道具，开箱得闪耀幼崽/动物）。 */
const SHINY_GIFT_PACK_ID = 300001;
const DAY_SECONDS = 86_400;
const SHANGHAI_OFFSET_SECONDS = 8 * 3600;
let friendOrderDay = 0;
let shedCheckPending = true;
let shedNotifyRevision = 0;
const PATROL_SLICE_MS = 5000;
const SCENE_REENTRY_MS = 20_000;
const FRIEND_STATUS_FRESH_MS = 10_000;
const FRIEND_ENTRY_RETRY_MS = 30 * 60_000;
const MARKET_EXCHANGES = [
    { key: 'ranch_market_organic_poop', currencyId: 7002, rewardPriority: [80012, 80011], minBalance: 3n, reserveKey: 'ranch_market_poop_reserve', dailyKey: 'ranch_market_poop_daily' },
    { key: 'ranch_market_organic_pinecone', currencyId: 1008, rewardPriority: [80013, 80012, 80011], minBalance: 1n, reserveKey: 'ranch_market_pinecone_reserve', dailyKey: 'ranch_market_pinecone_daily' },
    // 牧场好物货架：80 松果换 4 万金券，排在化肥之后，共用松果保留量与预算。
    { key: 'ranch_market_pinecone_gold', currencyId: 1008, rewardPriority: [1007], minBalance: 80n, reserveKey: 'ranch_market_pinecone_reserve', dailyKey: 'ranch_market_pinecone_daily' },
].map(exchange => ({ ...exchange, discountOnly: false as boolean }));
// 折扣档与松果原价档共用同一保留量与每日预算（budget key 同为 ranch_exchange:1008），只放行 discounted 商品。
const MARKET_DISCOUNT_EXCHANGE = {
    key: RANCH_MARKET_DISCOUNT_KEY,
    currencyId: 1008,
    rewardPriority: [80013, 80012, 80011],
    reserveKey: 'ranch_market_pinecone_reserve',
    dailyKey: 'ranch_market_pinecone_daily',
};
type MarketRotation = { periodDay: string; roundIndex: number; startsAt: number; endsAt: number; present: boolean };
let marketCheckPending = true;
let marketRunId = 0;
let lastMarketRotation: MarketRotation | null = null;
const lastMarketBalances = new Map<string, bigint>();
let friendQuietLogged = false;

/** 换北京日期时重置好友拜访顺序与断点，新一天从牧场等级最高的好友重新开始。 */
function syncFriendOrderDay(): void {
    const day = Math.floor((getServerTimeSec() + SHANGHAI_OFFSET_SECONDS) / DAY_SECONDS);
    if (day === friendOrderDay) return;
    friendOrderDay = day;
    nextFriendIndex = 0;
    friendVisits = 0;
    pendingFriend = null;
    patrolFriends = null;
    patrolStatusRefresh = { attempted: new Set<number>(), lastAt: 0, rejected: false };
}

function resetCycle(keepFriendProgress = false): void {
    completedPhases.clear();
    completedSteps.clear();
    if (!keepFriendProgress) {
        friendVisits = 0;
        pendingFriend = null;
        patrolFriends = null;
        patrolStatusRefresh = { attempted: new Set<number>(), lastAt: 0, rejected: false };
    }
    cycleStartedAt = 0;
    cycleChanged = false;
    ownRecheckUsed = false;
}
const FRIEND_CONTROLS: Record<string, string> = {
    steal: 'ranch_friend_steal', produceFriend: 'ranch_friend_produce', cleanFriend: 'ranch_friend_clean',
    stroke: 'ranch_stroke', putMosquito: 'ranch_friend_mosquito',
};
const FRIEND_ACTION_KEYS = Object.values(FRIEND_CONTROLS);
const friendMasterOn = (auto = getAutomation()) => auto.ranch_friend_enabled === true;
const enabled = (key: string) => getAutomation()[key] === true;
function logCanFeed(canLabel: string, message: string, result: 'skipped' | 'ok'): void {
    log('牧场', `${canLabel}：${message}`, {
        module: 'ranch', event: 'ranch_feed', result, accountId: process.env.FARM_ACCOUNT_ID,
    });
}
const canInteract = (action: string) => friendMasterOn() && enabled(FRIEND_CONTROLS[action]) && !interactions.getInteractionQuotaResetAt(action);

function wakeRanchCheck(key: string): void {
    if (enabled(key) && !cycleStartedAt && Date.now() >= retryAt) {
        nextCheckAt = Math.min(nextCheckAt, lastCycleEndAt + SCENE_REENTRY_MS);
    }
}

function noteRanchFacilities(facilities: any[]): boolean {
    if (!facilities.some(isPendingShed)) return false;
    shedNotifyRevision++;
    if (shedCheckPending) return false;
    shedCheckPending = true;
    wakeRanchCheck('ranch_activate_shed');
    return true;
}

function noteBookReward(kind: 'normal' | 'giant', available: boolean): boolean {
    if (pendingBookKinds.has(kind) === available) return false;
    if (available) {
        pendingBookKinds.add(kind);
        wakeRanchCheck('ranch_illustrated');
    } else pendingBookKinds.delete(kind);
    return true;
}

function marketRotation(raw: any): MarketRotation {
    return { periodDay: quantity(raw.period_day), roundIndex: raw.round_index, startsAt: Number(raw.shop_start_time),
        endsAt: Number(raw.shop_end_time), present: raw.present };
}

function sameMarketRound(a: Pick<MarketRotation, 'periodDay' | 'roundIndex'>, b: MarketRotation): boolean {
    return a.periodDay === b.periodDay && a.roundIndex === b.roundIndex;
}

function marketIsOpen(rotation: MarketRotation | null): rotation is MarketRotation {
    const now = getServerTimeSec();
    return !!rotation?.present && rotation.startsAt <= now && now < rotation.endsAt;
}

function requestMarketCheck(): void {
    marketCheckPending = true;
    marketRunId++;
    completedPhases.delete('market-organic');
}

function noteMarketVisit(raw: any): boolean {
    const rotation = marketRotation(raw);
    const previous = lastMarketRotation;
    if (previous && sameMarketRound(previous, rotation) && previous.present === rotation.present
        && previous.startsAt === rotation.startsAt && previous.endsAt === rotation.endsAt) return false;
    lastMarketRotation = rotation;
    if (!marketIsOpen(rotation)) {
        marketRunId++;
        return false;
    }
    requestMarketCheck();
    return true;
}
const due = (state: any) => !state.doneToday && Date.now() >= (state.nextCheckAt || 0);

function getRoutineState(): any {
    if (!isUnlocked()) return { doneToday: true, nextCheckAt: Infinity };
    const auto = getAutomation();
    const friendOn = friendMasterOn(auto);
    const strokeReset = friendOn && auto.ranch_stroke ? interactions.getInteractionQuotaResetAt('stroke') : 0;
    const mosquitoReset = friendOn && auto.ranch_friend_mosquito ? interactions.getInteractionQuotaResetAt('putMosquito') : 0;
    const friendWork = friendOn && (
        auto.ranch_stroke && !strokeReset
        || auto.ranch_friend_mosquito && !mosquitoReset
        || auto.ranch_friend_steal || auto.ranch_friend_produce || auto.ranch_friend_clean
    );
    const work = friendWork
        || RANCH_SWITCH_KEYS.some((key: string) => ![
            'ranch_task', 'ranch_illustrated', 'ranch_share', 'ranch_daily_benefit', 'ranch_activate_shed', 'ranch_grass_buy',
            'ranch_market_organic', ...RANCH_MARKET_SWITCH_KEYS, RANCH_MARKET_DISCOUNT_KEY, 'ranch_friend_enabled', ...FRIEND_ACTION_KEYS,
        ].includes(key) && auto[key]);
    const routineDue = work || auto.ranch_activate_shed && shedCheckPending || auto.ranch_illustrated && pendingBookKinds.size > 0
        || auto.ranch_task && due(daily.getTaskRoutineState()) || auto.ranch_share && due(daily.getShareRoutineState())
        || auto.ranch_daily_benefit && due(daily.getBenefitRoutineState());
    const pending = routineDue || isRanchMarketEnabled(auto) && marketCheckPending;
    return {
        doneToday: !pending,
        nextCheckAt: pending ? nextCheckAt : Math.min(strokeReset || Infinity, mosquitoReset || Infinity),
    };
}

function selectAnimal(goods: any[], settings: RanchAutomationConfig, kind: number): any {
    const strategy = resolveRanchAnimalStrategy(settings);
    const preferred = kind === 1 ? settings.ranch_coop_animal : settings.ranch_shed_animal;
    const candidates = goods.filter(good => good.available && good.animal?.enable_flag
        && good.animal.husbandry_type === (kind === 1 ? '窝' : '棚') && good.price.id === 1007 && BigInt(good.price.count) > 0n);
    if (strategy === 'preferred') return candidates.find(good => good.animal.id === preferred);
    const level = (good: any) => Number(getShopGoodsById(Number(good.id))?.conds?.match(/:(\d+)$/)?.[1] || good.requiredLevel || 0);
    return candidates.sort((a, b) => level(b) - level(a) || b.animal.id - a.animal.id)[0];
}

async function run(options: { farmDeadline?: () => number; canContinue?: () => boolean; force?: boolean; preserveSchedule?: boolean } = {}): Promise<void> {
    const savedNextCheckAt = nextCheckAt;
    try {
        return await runInner(options);
    } finally {
        if (options.preserveSchedule) nextCheckAt = savedNextCheckAt;
    }
}

async function runInner(options: { farmDeadline?: () => number; canContinue?: () => boolean; force?: boolean; preserveSchedule?: boolean } = {}): Promise<void> {
    if (!options.force && getRoutineState().doneToday) return;
    const today = daily.getDateKey();
    if (dailyPhaseDateKey !== today) {
        dailyPhaseDateKey = today;
        completedPhases.delete('tasks');
        completedPhases.delete('share');
        completedPhases.delete('benefit');
    }
    const auto: RanchAutomationConfig = getAutomation();
    if (!cycleStartedAt) cycleStartedAt = Date.now();
    nextCheckAt = cycleStartedAt + ranchCheckIntervalMs(auto);
    const shedNotifyAtStart = shedNotifyRevision;
    try {
        if (options.canContinue?.() === false || Date.now() >= (options.farmDeadline?.() ?? Infinity)) {
            nextCheckAt = Date.now() + SCENE_REENTRY_MS;
            return;
        }
        await inScene(async (cells: any) => {
            const startedAt = Date.now();
            let steps = 0;
            const markStep = (action?: string) => {
                steps++;
                if (action !== 'harvest' && action !== 'produce') ownRecheckUsed = false;
            };
            const shouldYield = (friendActed = false) => options.canContinue?.() === false
                || Date.now() >= (options.farmDeadline?.() ?? Infinity)
                || (steps > 0 || friendActed) && Date.now() >= startedAt + PATROL_SLICE_MS;
            const checkpoint = (checkDeadline = false) => {
                if (shouldYield(checkDeadline)) {
                    throw Object.assign(new Error('牧场巡查让路'), { code: 'RANCH_PATROL_YIELD' });
                }
            };
            async function phase(name: string, work: () => Promise<any>): Promise<void> {
                if (completedPhases.has(name)) return;
                const done = await work();
                // 返回 false 表示本轮因外部条件（例如夜间静默）主动跳过，不能标记为已完成。
                if (done === false) return;
                completedPhases.add(name);
            }
            checkpoint();
            let raw = await loadRaw(cells);
            const available = (id: number) => {
                const funds = balance(raw.bag, id);
                return BigInt(funds.total) - BigInt(funds.locked) - BigInt(reservations.forCurrentAccount().reserved(`item:${id}`));
            };
            let nextActionAt = Infinity;
            const updateDeadline = (reopenOwn = false) => {
                const state = snapshot(raw);
                const normalStage = auto.ranch_feed_normal && available(7003) > 0n && auto.ranch_feed_normal_stage;
                const organicStage = auto.ranch_feed_organic && available(7004) > 0n && auto.ranch_feed_organic_stage;
                const timedFeed = normalStage && normalStage !== 'any' || organicStage && organicStage !== 'any';
                const upcoming = state.facilities.flatMap((f: any) => [
                    ...(auto.ranch_harvest || auto.ranch_produce || timedFeed ? (f.ranch?.animals || []).flatMap((a: any) =>
                        [a.nextAtMs, auto.ranch_harvest ? a.deliveringUntilMs : 0]) : []),
                    auto.ranch_upgrade && f.upgradeState ? (f.upgradeEndTime < 100_000_000_000 ? f.upgradeEndTime * 1000 : f.upgradeEndTime) : 0,
                ]);
                if (normalStage === 'near_harvest' || organicStage === 'near_harvest') {
                    for (const facility of raw.cells.facilities) {
                        for (const animal of facility.ranch?.animals || []) {
                            if (animal.stage !== 4 || !animal.can_feed || (organicStage !== 'near_harvest' && animal.limited_can_used)) continue;
                            const harvestAt = Number(animal.mature_ready_at_ms);
                            if (harvestAt > state.serverTime) upcoming.push(Math.max(state.serverTime + 1000, harvestAt - RANCH_NEAR_HARVEST_MS));
                        }
                    }
                }
                const future = upcoming.filter((at: number) => at > state.serverTime);
                nextActionAt = future.length ? Date.now() + Math.min(...future) - state.serverTime : Infinity;
                for (const [action, flag] of [['harvest', 'can_harvest'], ['produce', 'can_deliver']]) {
                    const ready = raw.cells.facilities.some((f: any) => f.ranch?.animals.some((a: any) => a[flag])
                        || action === 'harvest' && f.ranch?.shelves.some((s: any) => s.can_collect));
                    if (ready && enabled(action === 'harvest' ? 'ranch_harvest' : 'ranch_produce')) {
                        if (reopenOwn && completedPhases.delete(action)) {
                            completedSteps.delete(`${action}:{"all":true}`);
                            ownRecheckUsed = true;
                        }
                        nextActionAt = Math.min(nextActionAt, Date.now());
                    }
                }
            };
            // 已完成的产出可以提前复查，随后先给本轮的其他待办一次执行机会。
            updateDeadline(!ownRecheckUsed);
            const affordable = (good: any, wanted: number) => {
                const money = available(good.price.id);
                const count = money > 0n ? money / BigInt(good.price.count) : 0n;
                return Number(count < BigInt(wanted) ? count : BigInt(wanted));
            };
            async function act(key: string, action: string, input: any = {}, currency?: number, progress?: string, expectedRewardId?: number, stillValid?: () => boolean): Promise<boolean> {
                const feedStageKey = action === 'feed'
                    ? input.bucketType === 2 ? 'ranch_feed_normal_stage' : 'ranch_feed_organic_stage'
                    : undefined;
                const feedStage: RanchFeedStage | undefined = feedStageKey ? getAutomation()[feedStageKey] : undefined;
                const canLabel = key === 'ranch_feed_organic' ? '有机罐头'
                    : key === 'ranch_feed_normal' ? (feedStage === 'longest' ? '普通罐头（仅最长阶段）' : '普通罐头') : '';
                const isEnabled = () => enabled(key) && (key !== 'ranch_grass_buy' || enabled('ranch_grass'))
                    && (!feedStageKey || getAutomation()[feedStageKey] === feedStage)
                    && (!stillValid || stillValid());
                if (!isEnabled()) return false;
                const step = `${action}:${JSON.stringify(input)}${progress === undefined ? '' : `:${progress}`}`;
                if (completedSteps.has(step)) return false;
                checkpoint(action === 'exchange');
                let label = action;
                try {
                    const quote = await prepareAction(action, input, feedStage);
                    label = quote.label;
                    if (quote.skipped || currency && quote.costItems.some((cost: any) => cost.id !== currency)
                        || expectedRewardId !== undefined && (quote.rewards.length !== 1 || Number(quote.rewards[0].id) !== expectedRewardId)) {
                        if (canLabel) logCanFeed(canLabel, quote.message || '本轮未找到喂养目标', 'skipped');
                        completedSteps.add(step);
                        markStep(action);
                        return false;
                    }
                    if (!isEnabled()) return false;
                    checkpoint(action === 'exchange');
                    const parent = getAmbientSendContext();
                    const result = await runWithSendContext({
                        check: (service: string, method: string) => parent?.check(service, method) || (isEnabled() ? null
                            : Object.assign(new Error('牧场操作设置已变化'), { code: 'RANCH_AUTOMATION_DISABLED' })),
                        onSent: (service: string, method: string) => parent?.onSent(service, method),
                    }, () => operate(action, { ...input, expected: quote.expected }, feedStage));
                    completedSteps.add(step);
                    markStep(action);
                    if (result.status === 'skipped') {
                        if (canLabel) logCanFeed(canLabel, result.notice || '动物状态已变化，本轮未喂养', 'skipped');
                        return false;
                    }
                    cycleChanged = true;
                    if (canLabel) {
                        logCanFeed(canLabel, `喂养完成，目标 ${quote.count} 只，消耗 ${result.costs[0].count} 秒，桶内剩余 ${result.bucketRemainingSeconds} 秒`, 'ok');
                    } else {
                        log('牧场', `${quote.label}${result.notice ? `：${result.notice}` : '完成'}`, { module: 'ranch', event: `ranch_${action}`, result: 'ok' });
                    }
                    raw = await loadRaw();
                    updateDeadline();
                    return true;
                } catch (error: any) {
                    // 状态或余额变化交给下一次巡查重新报价；已发出但结果未知的写入由持久账本保护。
                    const canBucketFull = action === 'useCan' && error.code === 1003002
                        && /罐头容器已(?:达到上限|满)/.test(error.errorMessage ?? error.message);
                    if (canBucketFull || ['INSUFFICIENT_BALANCE', 'RESERVE_PROTECTED', 'PENDING_CONFIRMATION', 'RANCH_OFFER_CHANGED', 'RANCH_EXCHANGE_UNAVAILABLE', 'GOODS_UNAVAILABLE', 'RANCH_STATE_CHANGED', 'RANCH_DECOR_FULL', 'RANCH_DECOR_NOT_FOUND', 'RANCH_DECOR_NO_GIFT', 'RANCH_LAB_LOCKED', 'RANCH_LAB_EXHAUSTED'].includes(error.code)) {
                        if (canBucketFull) {
                            const itemId = Number(input.itemId);
                            if (canMap.has(itemId)) canBucketFullAt.set(canBucketId(itemId), available(canBucketId(itemId)));
                        }
                        if (action === 'claimIllustrated' && error.code === 'RANCH_OFFER_CHANGED') pendingBookKinds.add(input.kind);
                        completedSteps.add(step);
                        markStep(action);
                        if (canLabel) logCanFeed(canLabel, `暂未执行：${error.message}`, 'skipped');
                        else log('牧场', `${label} 暂未执行：${error.message}`, { module: 'ranch', event: `ranch_${action}`, result: 'skipped' });
                        return false;
                    }
                    throw error;
                }
            }

            await phase('harvest', async () => {
                if (await act('ranch_harvest', 'harvest', { all: true })) completedPhases.delete('buy');
            });
            await phase('produce', () => act('ranch_produce', 'produce', { all: true }));
            await phase('clean', () => act('ranch_clean', 'clean'));
            await phase('sell', () => act('ranch_sell', 'sell', { all: true }));

            if (isRanchMarketEnabled(auto) && marketCheckPending) completedPhases.delete('market-organic');
            await phase('market-organic', async () => {
                if (!isRanchMarketEnabled(getAutomation())) return;
                const stockReady = MARKET_EXCHANGES.some(({ key, currencyId, minBalance }) => {
                    const stock = available(currencyId);
                    return enabled(key) && stock >= minBalance && stock > (lastMarketBalances.get(key) ?? 0n);
                }) || (enabled(RANCH_MARKET_DISCOUNT_KEY) && available(1008) > (lastMarketBalances.get(RANCH_MARKET_DISCOUNT_KEY) ?? 0n));
                if (!marketCheckPending && !stockReady && marketIsOpen(lastMarketRotation)) return;
                checkpoint(true);
                const runId = marketRunId;
                const rawRotation = await readMarketRotation();
                let rotation = rawRotation ? marketRotation(rawRotation) : null;
                let current = null;
                if (marketIsOpen(rotation)) {
                    checkpoint(true);
                    current = await market(raw);
                }
                if (current && marketIsOpen(rotation) && current.opened && current.present && sameMarketRound(current, rotation)) {
                    const fertilizerExchanges = MARKET_EXCHANGES.filter(exchange => exchange.key !== 'ranch_market_pinecone_gold');
                    const goldExchanges = MARKET_EXCHANGES.filter(exchange => exchange.key === 'ranch_market_pinecone_gold');
                    const exchanges = [
                        ...(enabled(MARKET_DISCOUNT_EXCHANGE.key)
                            ? [...fertilizerExchanges, { ...MARKET_DISCOUNT_EXCHANGE, discountOnly: true }]
                            : fertilizerExchanges),
                        ...goldExchanges,
                    ];
                    for (const { key, currencyId, rewardPriority, reserveKey, dailyKey, discountOnly } of exchanges) {
                        if (!enabled(key)) continue;
                        const goods = current.goods.filter((entry: any) => entry.available && Number(entry.price.id) === currencyId
                            && BigInt(entry.price.count) > 0n && rewardPriority.includes(Number(entry.reward.id))
                            && (!discountOnly || entry.discounted === true));
                        goods.sort((a: any, b: any) => rewardPriority.indexOf(Number(a.reward.id)) - rewardPriority.indexOf(Number(b.reward.id)));
                        for (const good of goods) {
                            while (enabled(key) && good.remaining !== 0 && marketIsOpen(rotation)) {
                                // 折扣档每轮复查快照字段（非重新拉取）：折扣中途到期靠场次校验兜底。
                                if (discountOnly && good.discounted !== true) break;
                                const currentAuto = getAutomation();
                                const stock = available(currencyId);
                                const reserve = BigInt(Math.max(0, Number(currentAuto[reserveKey] || 0)));
                                const dailyLimit = BigInt(Math.max(0, Number(currentAuto[dailyKey] || 0)));
                                const unitPrice = BigInt(good.price.count);
                                const budget = process.env.FARM_ACCOUNT_ID ? automationBudget(process.env.FARM_ACCOUNT_ID) : null;
                                const byReserve = stock > reserve ? Number((stock - reserve) / unitPrice) : 0;
                                const byDaily = dailyLimit > 0n && budget
                                    ? Number(budget.remaining({ key: `ranch_exchange:${currencyId}`, limit: dailyLimit }) / unitPrice)
                                    : Number.MAX_SAFE_INTEGER;
                                const count = affordable(good, Math.min(good.remaining ?? 2147483647, byReserve, byDaily, 2147483647));
                                if (count < 1) break;
                                const chargeAmount = BigInt(count) * unitPrice;
                                const settle = dailyLimit > 0n && budget
                                    ? budget.reserve([{ key: `ranch_exchange:${currencyId}`, limit: dailyLimit, amount: chargeAmount }])
                                    : () => {};
                                let exchanged = false;
                                try {
                                    exchanged = await act(key, 'exchange', { goodsId: good.id, count, marketRotation: rotation },
                                        currencyId, `${runId}:${good.id}:${stock}`, Number(good.reward.id));
                                } finally {
                                    // act 吞掉异常返回 false 时不盲目退还（可能处于 PENDING_CONFIRMATION），保留预扣更安全。
                                    if (exchanged) settle(chargeAmount);
                                }
                                if (!exchanged) break;
                                if (good.remaining !== null) good.remaining = Math.max(0, good.remaining - count);
                            }
                        }
                    }
                } else if (current) rotation = null;
                // 余额账本按开关记账：松果化肥与松果金券各自比较余额变化。
                for (const { key, currencyId } of MARKET_EXCHANGES) lastMarketBalances.set(key, available(currencyId));
                lastMarketBalances.set(RANCH_MARKET_DISCOUNT_KEY, available(1008));
                // 旧一轮结束时保留执行期间收到的到访或到账待办。
                if (runId === marketRunId) {
                    lastMarketRotation = rotation;
                    marketCheckPending = false;
                }
            });

            if (enabled('ranch_activate_shed')) {
                const shed = shedAwaitingActivation(raw);
                if (shed) {
                    shedCheckPending = true;
                    if (await act('ranch_activate_shed', 'activateShed', { facilityId: quantity(shed.instance_id) })) shedCheckPending = false;
                } else if (shedNotifyAtStart === shedNotifyRevision) shedCheckPending = false;
            }

            await phase('upgrade', async () => {
                if (enabled('ranch_upgrade')) {
                    for (const facility of snapshot(raw).facilities) {
                        const end = facility.upgradeEndTime < 100_000_000_000 ? facility.upgradeEndTime * 1000 : facility.upgradeEndTime;
                        if (facility.active && facility.upgradeState && (facility.upgradeState === 2 || end <= getServerTimeSec() * 1000)) {
                            await act('ranch_upgrade', 'completeUpgrade', { facilityId: facility.id });
                        } else if (facility.next?.available) {
                            await act('ranch_upgrade', 'upgrade', { facilityId: facility.id }, 1007);
                        }
                    }
                }
            });

            await phase('lab', async () => {
                if (!enabled('ranch_lab_auto')) return;
                const lab = require('./lab');
                const info = await lab.getLabInfo(raw);
                if (!info.active || info.remaining <= 0) return;
                const plan = lab.buildLabAutoPlan(info.animals);
                const used = Number(info.freeUsed || 0) + Number(info.paidUsed || 0);
                const total = Number(info.freeTotal || 0) + Number(info.paidTotal || 0);
                for (let index = used; index < plan.length && index < total; index++) {
                    const target = plan[index];
                    if (!target) break;
                    checkpoint();
                    const progressed = await act('ranch_lab_auto', 'research', { animalId: target.id }, undefined,
                        `lab:${info.resetTimeMs}:${index}`, Number(target.shineItemId));
                    if (!progressed) break;
                }
            });

            await phase('decor-place', async () => {
                if (!enabled('ranch_decor_place')) return;
                const decor = require('./decor');
                const panel = await decor.getRanchDecorPanel(raw);
                let remaining = panel.limit - panel.placedCount;
                if (remaining <= 0 || !panel.available.length) return;
                for (const candidate of decor.sortPlaceCandidates(panel.available)) {
                    if (remaining <= 0) break;
                    if (await act('ranch_decor_place', 'placeDecor', { uid: candidate.uid })) remaining--;
                }
            });

            await phase('decor-gift', async () => {
                if (!enabled('ranch_decor_gift')) return;
                const decor = require('./decor');
                const panel = await decor.getRanchDecorPanel(raw);
                for (const entry of panel.placed.filter((row: any) => row.pendingGifts > 0)) {
                    await act('ranch_decor_gift', 'claimDecorReward', { slot: entry.slot });
                }
            });

            await phase('open-shiny-gift', async () => {
                if (!enabled('ranch_open_shiny_gift')) return;
                // 闪耀礼包在牧场背包（scene 2），复用本轮已读的 raw.bag，逐堆走报价确认开箱。
                const gifts = (raw.bag?.physical_items || []).filter((row: any) =>
                    Number(quantity(row.id)) === SHINY_GIFT_PACK_ID && !row.is_locked && BigInt(quantity(row.count)) > 0n);
                for (const gift of gifts) {
                    checkpoint();
                    await act('ranch_open_shiny_gift', 'useItem', {
                        uid: quantity(gift.uid),
                        count: Number(quantity(gift.count)),
                    });
                }
            });

            // 成熟动物腾栏后，在补栏前核对一次。让路时保留尚未核对的图鉴。
            for (const kind of ['normal', 'giant'] as const) {
                if (!enabled('ranch_illustrated') || !pendingBookKinds.delete(kind)) continue;
                completedSteps.delete(`claimIllustrated:${JSON.stringify({ kind })}`);
                try {
                    await act('ranch_illustrated', 'claimIllustrated', { kind });
                } catch (cause: any) {
                    if (cause.outcomeUnknown || cause.code === 'RANCH_RESULT_UNKNOWN') pendingBookKinds.delete(kind);
                    else pendingBookKinds.add(kind);
                    throw cause;
                }
            }

            if (enabled('ranch_buy')) {
                const buyStrategy = auto.ranch_strategy;
                const giantBookFallback = auto.ranch_giant_book_fallback;
                const stillGiantBookBuy = () => {
                    const current = getAutomation();
                    return current.ranch_strategy === 'giant_book' && current.ranch_giant_book_fallback === giantBookFallback;
                };
                const bagFirst = buyStrategy === 'bag_priority';
                const pens: any[] = raw.cells.facilities.filter((f: any) => f.state === 1 && f.ranch?.animal_count < f.ranch?.capacity);
                const vacancies = (id: string) => {
                    const ranch = raw.cells.facilities.find((f: any) => quantity(f.instance_id) === id)?.ranch;
                    return ranch ? Math.max(0, ranch.capacity - ranch.animal_count) : 0;
                };
                async function placeCubs(pen: any, animalId?: number, stillValid?: () => boolean): Promise<boolean> {
                    const ranchId = quantity(pen.instance_id);
                    const isCoop = pen.ranch.husbandry_type === 1;
                    const ordered = isCoop ? auto.ranch_coop_cub_priority : auto.ranch_shed_cub_priority;
                    const ranks = new Map(ordered.map((id, index) => [id, index]));
                    const stock = inventory(raw).filter((item: any) => !item.locked && item.animalId && BigInt(item.count) > 0n
                        && cubMap.get(item.id).husbandry_type === (isCoop ? '窝' : '棚') && (bagFirst || item.animalId === animalId));
                    stock.sort((a: any, b: any) => (bagFirst ? (ranks.get(a.id) ?? ordered.length) - (ranks.get(b.id) ?? ordered.length) : 0)
                        || b.animalId - a.animalId || a.id - b.id);
                    for (const item of stock) {
                        if (stillValid && !stillValid()) return false;
                        const room = BigInt(vacancies(ranchId));
                        if (room === 0n) break;
                        const usable = available(item.id);
                        const count = Number(room < usable ? room : usable);
                        // 库存和空位重新确认后才能续放；已有未决操作时不转去购买同一栏位。
                        if (count > 0 && !await act('ranch_buy', 'place', { ranchId, itemId: item.id, count }, undefined, `${usable}:${room}`, undefined, stillValid)) return false;
                    }
                    return true;
                }

                // 续跑也按最新空位放养。先处理两种设施的背包库存，之后才读取购买备选。
                const purchasePens = [];
                for (const pen of pens) {
                    if ((!bagFirst || await placeCubs(pen)) && vacancies(quantity(pen.instance_id)) > 0) purchasePens.push(pen);
                }
                if (purchasePens.length) await phase('buy', async () => {
                    checkpoint();
                    const shop = await catalog(raw, 5);
                    let giantBookEntries: any[] | null = null;
                    if (buyStrategy === 'giant_book') {
                        if (!stillGiantBookBuy()) {
                            log('牧场', '自动点亮巨大图鉴设置已变化，放弃本轮补栏目标', { module: 'ranch', event: 'ranch_giant_book_target', result: 'skipped' });
                            return;
                        }
                        try {
                            giantBookEntries = await getGiantBookEntries();
                        } catch (cause: any) {
                            // 图鉴读取或结构校验失败时不得回退购买，避免按不完整信息消耗金券。
                            log('牧场', `自动点亮巨大图鉴读取失败，本轮跳过补栏：${cause.message}`, { module: 'ranch', event: 'ranch_giant_book_read', result: 'error' });
                            return;
                        }
                        checkpoint();
                        if (!stillGiantBookBuy()) {
                            log('牧场', '自动点亮巨大图鉴设置已变化，放弃本轮补栏目标', { module: 'ranch', event: 'ranch_giant_book_target', result: 'skipped' });
                            return;
                        }
                    }
                    const targetsByKind = new Map<number, any>();
                    const loggedKinds = new Set<number>();
                    for (const pen of purchasePens) {
                        const kind = Number(pen.ranch.husbandry_type);
                        const stillValid = buyStrategy === 'giant_book' ? stillGiantBookBuy : undefined;
                        if (stillValid && !stillValid()) return;
                        let selected: any;
                        if (giantBookEntries) {
                            if (!targetsByKind.has(kind)) targetsByKind.set(kind, selectGiantBookTarget(giantBookEntries, shop.goods, kind));
                            const target = targetsByKind.get(kind);
                            selected = target ? target.good : selectAnimal(shop.goods, auto, kind);
                            if (!loggedKinds.has(kind)) {
                                loggedKinds.add(kind);
                                const kindName = kind === 1 ? '窝' : '棚';
                                if (target) {
                                    const targetName = target.good.animal?.name || target.entry?.name || target.good.reward?.name || '目标动物';
                                    log('牧场', `自动点亮巨大图鉴：${kindName}补栏目标为${targetName}`, { module: 'ranch', event: 'ranch_giant_book_target', result: 'ok' });
                                } else {
                                    const fallbackName = giantBookFallback === 'preferred' ? '按指定动物' : '按等级优先';
                                    log('牧场', `自动点亮巨大图鉴：${kindName}没有当前可购买的未点亮目标，回退为${fallbackName}`, { module: 'ranch', event: 'ranch_giant_book_target', result: 'skipped' });
                                }
                            }
                        } else {
                            selected = selectAnimal(shop.goods, auto, kind);
                        }
                        if (!selected || (!bagFirst && !await placeCubs(pen, selected.animal.id, stillValid))) {
                            if (stillValid && !stillValid()) return;
                            continue;
                        }
                        const id = quantity(pen.instance_id);
                        const count = affordable(selected, Math.min(vacancies(id), selected.maxCount, selected.remaining ?? Infinity));
                        if (count > 0) {
                            const acted = await act('ranch_buy', 'buy', { shopId: 5, goodsId: selected.id, count, autoPlace: true }, 1007, `${id}:${available(1007)}`, undefined, stillValid);
                            if (stillValid && !acted && !stillValid()) return;
                        }
                    }
                });
            }

            await phase('grass', async () => {
                if (enabled('ranch_grass')) {
                    for (const original of raw.cells.facilities.filter((f: any) => f.state === 1 && f.feed_machine)) {
                        const id = quantity(original.instance_id);
                        let room = original.capacity - original.feed_machine.feed_count;
                        if (room <= 0 || original.feed_machine.feed_count * 100 > original.capacity * auto.ranch_grass_threshold_percent) continue;
                        let stock = Math.max(0, Number(available(7001)));
                        if (stock < room && enabled('ranch_grass_buy')) {
                            const shop = await catalog(raw, 6);
                            const good = shop.goods.find((g: any) => g.available && g.reward.id === 7001 && g.reward.count === '1' && g.price.id === 1007 && BigInt(g.price.count) > 0n);
                            if (good) {
                                while (stock < room) {
                                    const count = affordable(good, Math.min(room - stock, good.maxCount, good.remaining ?? Infinity));
                                    // 按已到账库存区分限购批次，续跑时重新读取缺额，沿用农场到期让路。
                                    if (count <= 0 || !await act('ranch_grass_buy', 'buy', { shopId: 6, goodsId: good.id, count }, 1007, `${id}:${stock}`)) break;
                                    if (good.remaining !== null) good.remaining -= count;
                                    const current = raw.cells.facilities.find((f: any) => quantity(f.instance_id) === id);
                                    room = current.capacity - current.feed_machine.feed_count;
                                    stock = Math.max(0, Number(available(7001)));
                                }
                            }
                        }
                        const count = Math.min(room, Number(available(7001)));
                        if (count > 0) await act('ranch_grass', 'addGrass', { facilityId: id, count });
                    }
                }
            });

            await phase('cans', async () => {
                if (enabled('ranch_fill_cans')) {
                    for (const item of inventory(raw).filter((item: any) => item.can && !item.locked)) {
                        const bucketId = canBucketId(Number(item.id));
                        const bucketRemaining = available(bucketId);
                        const fullAt = canBucketFullAt.get(bucketId);
                        if (fullAt !== undefined) {
                            if (bucketRemaining >= fullAt) continue;
                            canBucketFullAt.delete(bucketId);
                        }
                        const count = Number(BigInt(item.count) < available(item.id) ? BigInt(item.count) : available(item.id));
                        if (count > 0) await act('ranch_fill_cans', 'useCan', { uid: item.uid, count, itemId: item.id });
                    }
                }
            });

            await phase('feed-normal', async () => {
                if (!enabled('ranch_feed_normal')) return;
                const normalStage = getAutomation().ranch_feed_normal_stage;
                if (available(7003) <= 0n) {
                    logCanFeed(normalStage === 'longest' ? '普通罐头（仅最长阶段）' : '普通罐头', '罐头桶没有可用时长，本轮未喂养', 'skipped');
                    return;
                }
                await act('ranch_feed_normal', 'feed', { all: true, bucketType: 2 });
            });
            await phase('feed-organic', async () => {
                if (!enabled('ranch_feed_organic')) return;
                if (available(7004) <= 0n) {
                    logCanFeed('有机罐头', '罐头桶没有可用时长，本轮未喂养', 'skipped');
                    return;
                }
                await act('ranch_feed_organic', 'feed', { all: true, bucketType: 1 });
            });

            async function claimDailyRewards(): Promise<void> {
                if (cycleChanged && !completedPhases.has('tasks')) daily.markTasksChanged();
                await phase('tasks', async () => { if (enabled('ranch_task') && due(daily.getTaskRoutineState())) { checkpoint(); await daily.claimTasks(); markStep(); } });
                await phase('share', async () => { if (enabled('ranch_share') && due(daily.getShareRoutineState())) { checkpoint(); await daily.claimShare(); markStep(); } });
                await phase('benefit', async () => { if (enabled('ranch_daily_benefit') && due(daily.getBenefitRoutineState())) { checkpoint(); await daily.claimBenefit(); markStep(); } });
            }
            // 大名单会跨多个切片，到期的每日奖励在继续巡查前先执行。
            if (pendingFriend || friendVisits > 0) await claimDailyRewards();
            await phase('friends', async () => {
                // 夜间静默只影响牧场的好友互动，动物/设施/商店等巡查照常。
                // 返回 false 让 phase 不标记完成，静默结束后同一轮次仍可继续拜访好友。
                if (require('../friend/visit-strategy').inFriendQuietHours()) {
                    if (!friendQuietLogged) {
                        friendQuietLogged = true;
                        log('牧场', '夜间静默，跳过牧场好友互动', {
                            module: 'ranch', event: 'ranch_friend', result: 'skipped', reason: 'quiet_hours',
                        });
                    }
                    return false;
                }
                friendQuietLogged = false;
                if (Object.keys(FRIEND_CONTROLS).some(canInteract)) {
                    syncFriendOrderDay();
                    checkpoint();
                    patrolFriends ??= await getRanchFriendList(completedBatch => {
                        if (completedBatch) markStep();
                        checkpoint();
                    });
                    const blacklist = new Set(getRanchFriendBlacklist(process.env.FARM_ACCOUNT_ID));
                    // 按牧场等级降序稳定排序：同等级或缺省 0 保持名单原顺序。
                    const friends = patrolFriends.filter(friend => !blacklist.has(friend.gid))
                        .sort((a, b) => (Number(b.bigFarmLevel) || 0) - (Number(a.bigFarmLevel) || 0));
                    if (!friends.length) return;
                    const hasBulkWork = canInteract('steal') || canInteract('produceFriend') || canInteract('cleanFriend');
                    const times = hasBulkWork ? {} : await interactions.getInteractionTimes();
                    const wanted = (action: string) => canInteract(action) && times[action] !== 0;
                    const statusDecides = () => !wanted('stroke') && !wanted('putMosquito');
                    if (Object.keys(FRIEND_CONTROLS).some(wanted)) {
                        // 沿用本轮巡查，每轮最多拜访三位，避免长期占用农牧场共用连接。
                        for (let scanned = 0; scanned < friends.length && friendVisits < Math.min(3, friends.length)
                            && Object.keys(FRIEND_CONTROLS).some(wanted); scanned++, nextFriendIndex++) {
                            checkpoint();
                            const friend = (pendingFriend && friends.find(row => String(row.gid) === pendingFriend?.gid)) || friends[nextFriendIndex % friends.length];
                            const gid = String(friend.gid);
                            const canVisit = () => !getRanchFriendBlacklist(process.env.FARM_ACCOUNT_ID).includes(friend.gid);
                            if (!canVisit() || (friendRetryAt.get(friend.gid) ?? 0) > Date.now()) {
                                pendingFriend = null;
                                continue;
                            }
                            if (pendingFriend?.gid !== gid && statusDecides() && !patrolStatusRefresh.rejected
                                && !patrolStatusRefresh.attempted.has(friend.gid) && Date.now() - friend.statusAtMs > FRIEND_STATUS_FRESH_MS) {
                                if (Date.now() - patrolStatusRefresh.lastAt < 1000) await randomDelay(500, 1000);
                                checkpoint(true);
                                try {
                                    const queried = await refreshRanchFriendStatus(friends, nextFriendIndex % friends.length);
                                    for (const id of queried) patrolStatusRefresh.attempted.add(id);
                                } catch (error: any) {
                                    if (error.name !== 'GatewayError') throw error;
                                    patrolStatusRefresh.rejected = true;
                                    log('牧场', `好友状态刷新失败，本轮进门核对：${error.message}`, { module: 'ranch', event: 'ranch_friend', result: 'skipped' });
                                }
                                patrolStatusRefresh.lastAt = Date.now();
                                markStep();
                                checkpoint();
                            }
                            if (!canVisit() || (pendingFriend?.gid !== gid && statusDecides() && Date.now() - friend.statusAtMs <= FRIEND_STATUS_FRESH_MS
                                && !(wanted('steal') && friend.canSteal) && !(wanted('produceFriend') && friend.canMidwife)
                                && !(wanted('cleanFriend') && friend.canHelp))) {
                                pendingFriend = null;
                                continue;
                            }
                            if (pendingFriend?.gid !== gid) pendingFriend = { gid, progress: {} };
                            try {
                                const result = await interactions.automateFriend(friend.gid, action => wanted(action) && canVisit(), shouldYield, (outcome: any, nickname: string) => {
                                    const confirmed = outcome.status === 'confirmed';
                                    if (confirmed) daily.markTasksChanged();
                                    ownRecheckUsed = false;
                                    log('牧场', `${nickname || friend.name}：${outcome.notice}`, {
                                        module: 'ranch', event: `ranch_${outcome.action}`, result: confirmed ? 'ok' : 'skipped',
                                    });
                                }, pendingFriend.progress);
                                Object.assign(times, result.times);
                                if (result.yielded) {
                                    throw Object.assign(new Error('牧场好友巡查让路'), { code: 'RANCH_PATROL_YIELD' });
                                }
                                friendRetryAt.delete(friend.gid);
                                markStep();
                            } catch (error: any) {
                                if (error.name !== 'GatewayError' || error.serviceName !== 'gamepb.visitpb.VisitService'
                                    || error.methodName !== 'EnterHomestead') throw error;
                                markStep();
                                friendRetryAt.set(friend.gid, Date.now() + FRIEND_ENTRY_RETRY_MS);
                                // 仅在服务端明确给出非好友原因时请求主进程持久化。
                                const nonFriend = error.code === 1002002 && /不是(?:你的)?好友|非好友|(?:没有|不存在)好友关系|\bnot (?:a |your )?friend\b/i.test(error.errorMessage);
                                if (!nonFriend || !postToMaster({ type: 'ranch_friend_blacklist_add', gid: friend.gid, friendName: friend.name })) {
                                    log('牧场', `暂不能拜访 ${friend.name}：${error.message}`, { module: 'ranch', event: 'ranch_friend', result: 'skipped' });
                                }
                            }
                            pendingFriend = null;
                            friendVisits++;
                        }
                    }
                }
            });

            await claimDailyRewards();
            lastCycleEndAt = Date.now();
            const bookDue = enabled('ranch_illustrated') && pendingBookKinds.size > 0;
            const shedDue = enabled('ranch_activate_shed') && shedCheckPending && shedNotifyAtStart !== shedNotifyRevision;
            const nextRoutine = Math.min(nextCheckAt, nextActionAt, cycleChanged ? lastCycleEndAt + 30_000 : Infinity);
            nextCheckAt = Math.max(lastCycleEndAt + SCENE_REENTRY_MS, bookDue || shedDue ? lastCycleEndAt : nextRoutine);
            retryAt = 0;
            resetCycle();
        });
    } catch (error: any) {
        if (error.code === 'RANCH_PATROL_YIELD') {
            nextCheckAt = Date.now() + SCENE_REENTRY_MS;
            return;
        }
        resetCycle(pendingFriend !== null);
        if (error.code === 'RANCH_AUTOMATION_DISABLED') return;
        nextCheckAt = Date.now() + Math.max(auto.ranch_check_minutes, 10) * 60_000;
        retryAt = nextCheckAt;
        log('牧场', `日常牧场巡查失败：${error.message}`, { module: 'ranch', event: 'ranch_automation', result: 'error' });
    }
}

function deferPatrol(ms: number): void {
    nextCheckAt = Math.max(nextCheckAt, Date.now() + Math.max(1000, ms));
}

module.exports = {
    run, getRoutineState, selectAnimal, requestMarketCheck, noteMarketVisit, noteBookReward, noteRanchFacilities,
    canBucketId, deferPatrol,
    resetSchedule: () => {
        requestMarketCheck();
        nextCheckAt = 0;
        lastMarketRotation = null;
        lastMarketBalances.clear();
        canBucketFullAt.clear();
        friendRetryAt.clear();
        shedCheckPending = true;
        shedNotifyRevision++;
        retryAt = 0;
        resetCycle();
    },
};
