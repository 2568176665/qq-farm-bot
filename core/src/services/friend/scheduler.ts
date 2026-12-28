/**
 * 好友巡查调度 - 循环管理、每日重置、经验限制、自动接受好友、启动捣乱
 */

const { CONFIG } = require('../../config/config');
const crypto = require('node:crypto');
const { getUserState, getGatewayLoad, networkEvents } = require('../../utils/network');
const { isGatewayHealthyForBusiness, isGatewayYieldError } = require('../../utils/low-priority-gate');
const { toNum, getSystemDateKey, getServerTimeSec, log, logWarn, randomDelay, sleep } = require('../../utils/utils');
const { getDataFile } = require('../../config/runtime-paths');
const { createScheduler } = require('../scheduler');
const { runExclusiveAutomationTask } = require('../automation-lock');
const { readJsonFile, writeJsonFileAtomic } = require('../json-db');
const { setOperationLimitsCallback } = require('../farm');
const {
    isAutomationOn,
    getFriendBlacklist,
    getFriendItemAutoPlaceConfig,
    getStealDelaySeconds,
    getStealBlacklist,
    getStealMatureDelayMinutes,
    getAutoAcceptFriendMinLevel,
    getAutoAcceptRequireOwnLevel,
    getAutoAcceptHarvestStealEnabled,
    getAutoAcceptHarvestStealHarvest,
    getAutoAcceptHarvestStealSteal,
} = require('../../models/store');
const { sellAllFruits } = require('../warehouse');
const { getCareerInfo } = require('../career');
const {
    getAllFriends,
    acceptFriends,
    rejectFriends,
    getApplications,
} = require('./api');
const {
    isHarvestStealFilterEnabled,
    evaluateLevelFilter,
    evaluateHarvestStealFilter,
} = require('./application-filter');
const {
    extractReplyFriends,
    canScanFriend,
    clearAllInvalidKnownFriendGidCooldowns,
} = require('./gid-manager');
const {
    visitFriend,
    inFriendQuietHours,
    inFriendStealQuietHours,
    cacheFriendsListFromReply,
    clearFriendsListCache,
} = require('./visit-strategy');
const { buildFriendVisitPlan } = require('./visit-plan');
const { getFriendDogState, flushFriendPetCacheNow } = require('./pet-cache');
const { observeFriendStealRipe, resolveFriendStealRipe } = require('./steal-ripe-cache');

// 延迟引用 pet-sync，它反向依赖本模块的 isFriendCheckRunning
function petSyncRef(): any {
    return require('./pet-sync');
}

// ============ 内部状态 ============
let isCheckingFriends: boolean = false;
let friendLoopRunning: boolean = false;
let externalSchedulerMode: boolean = false;
let friendLoopGeneration = 0;
let lastResetDate: string = '';  // 上次重置日期 (YYYY-MM-DD)
const friendScheduler: any = createScheduler('friend');

const operationLimits: Map<number, any> = new Map();

let canGetHelpExp: boolean = true;
let helpAutoDisabledByLimit: boolean = false;
let badOperationLimitReached: boolean = false;

// 「成熟后延迟」是持续窗口：窗口内每轮巡查（12-15 秒）都会命中同一批好友，
// 人数不变时 10 分钟补打一次日志，避免刷满实时日志和 ndjson。
const STEAL_DELAYED_LOG_INTERVAL_MS: number = 10 * 60 * 1000;
let lastStealDelayedLogAt: number = 0;
let lastStealDelayedLogCount: number = -1;

function logStealDelayedThrottled(count: number): void {
    if (count <= 0) {
        // 回到零时清掉计数，下次再有好友进入延迟窗口时立即上报第一条。
        lastStealDelayedLogCount = 0;
        return;
    }
    const now: number = Date.now();
    const changed: boolean = count !== lastStealDelayedLogCount;
    if (!changed && now - lastStealDelayedLogAt < STEAL_DELAYED_LOG_INTERVAL_MS) return;
    lastStealDelayedLogAt = now;
    lastStealDelayedLogCount = count;
    log('好友', `成熟后延迟未到点，本轮跳过 ${count} 位好友的偷菜`, {
        module: 'friend',
        event: '好友巡查跳过',
        reason: 'steal_mature_delay',
        count,
    });
}

// 自动投放道具：节流状态按日期重置（每个账号一个 worker 进程，天然按账号隔离）。
let friendItemPlaceDate: string = '';
let lastFriendItemPlaceAt: number = 0;
let friendItemPlaceRunning: boolean = false;
let lastCloseFriendRewardAt: number = 0;

// Captured PutWeeds/PutInsects replies both consume operation 10003.
// PutInsects additionally reports 10004, but 10003 is the shared daily quota.
const BAD_SHARED_LIMIT_ID: number = 10003;
const BAD_DAILY_STATE_VERSION: number = 1;
// 一轮最多对多少位「没可偷也没可帮」的好友做纯捣乱访问（按等级降序）
const MAX_BAD_ONLY_VISITS_PER_ROUND: number = 20;

const OP_NAMES: Record<number, string> = {
    10001: '浇水',
    10002: '除虫',
    10003: '捣乱共享额度',
    10004: '放虫',
    10005: '帮助操作 #10005',
    10006: '帮助操作 #10006',
    10007: '帮助操作 #10007',
    10008: '铲除',
};

// ============ 操作限制相关 ============

function getBadDailyStateFile(): string {
    const accountId: string = String(process.env.FARM_ACCOUNT_ID || 'default');
    const token: string = crypto.createHash('sha256').update(accountId, 'utf8').digest('hex');
    return getDataFile(`friend-bad-state-${token}.json`);
}

function loadBadDailyStop(today: string): boolean {
    const state: any = readJsonFile(getBadDailyStateFile(), () => ({}));
    return Number(state?.version) === BAD_DAILY_STATE_VERSION
        && String(state?.date || '') === today
        && state?.stopped === true;
}

function persistBadDailyStop(today: string): void {
    writeJsonFileAtomic(getBadDailyStateFile(), {
        version: BAD_DAILY_STATE_VERSION,
        date: today,
        stopped: true,
    });
}

/**
 * 检查是否需要重置每日限制 (0点刷新)
 */
export function checkDailyReset(): void {
    const today: string = getSystemDateKey();
    if (lastResetDate !== today) {
        if (lastResetDate !== '') {
            log('系统', '跨日重置，清空操作限制缓存');
        }
        operationLimits.clear();
        canGetHelpExp = true;
        badOperationLimitReached = loadBadDailyStop(today);
        if (helpAutoDisabledByLimit) {
            helpAutoDisabledByLimit = false;
            log('好友', '新的一天已开始，自动恢复帮忙操作功能', {
                module: 'friend',
                event: '好友巡查循环',
                result: 'ok',
            });
        }
        lastResetDate = today;
    }
}

export function isBadOperationLimitReached(): boolean {
    checkDailyReset();
    return badOperationLimitReached;
}

export function markBadOperationLimitReached(method: string = ''): boolean {
    checkDailyReset();
    if (badOperationLimitReached) return false;
    badOperationLimitReached = true;
    try {
        persistBadDailyStop(lastResetDate || getSystemDateKey());
    } catch (e: any) {
        logWarn('好友', `保存当日捣乱停用状态失败: ${e.message}`);
    }
    log('好友', '今日放虫/放草次数已达上限，停止两类操作', {
        module: 'friend',
        event: '放虫放草次数上限',
        result: 'limit',
        code: 1001046,
        method: String(method || ''),
    });
    return true;
}

export function autoDisableHelpByExpLimit(): void {
    if (!canGetHelpExp) return;
    canGetHelpExp = false;
    helpAutoDisabledByLimit = true;
    log('好友', '今日帮助经验已达上限，自动停止帮忙', {
        module: 'friend',
        event: '好友巡查循环',
        result: 'ok',
    });
}

/**
 * 更新操作限制状态
 */
export function updateOperationLimits(limits: any[]): void {
    if (!limits || limits.length === 0) return;
    checkDailyReset();
    for (const limit of limits) {
        const id: number = toNum(limit.id);
        if (id > 0) {
            const data: any = {
                dayTimes: toNum(limit.day_times),
                dayTimesLimit: toNum(limit.day_times_lt),
                dayExpTimes: toNum(limit.day_exp_times),
                dayExpTimesLimit: toNum(limit.day_ex_times_lt), // 协议字段名为 day_ex_times_lt
            };
            operationLimits.set(id, data);
            if (id === BAD_SHARED_LIMIT_ID && data.dayTimesLimit > 0 && data.dayTimes >= data.dayTimesLimit) {
                markBadOperationLimitReached('operation_limit');
            }
        }
    }
}

export function canGetExpByCandidates(opIds: number[] = []): boolean {
    const ids: number[] = Array.isArray(opIds) ? opIds : [opIds];
    for (const id of ids) {
        if (canGetExp(toNum(id))) return true;
    }
    return false;
}

/**
 * 检查某操作是否还能获得经验
 */
export function canGetExp(opId: number): boolean {
    const limit: any = operationLimits.get(opId);
    if (!limit) return false;  // 没有限制信息，保守起见不帮助（等待限制数据）
    if (limit.dayExpTimesLimit <= 0) return true;  // 没有经验上限
    return limit.dayExpTimes < limit.dayExpTimesLimit;
}

/**
 * 检查某操作是否还有次数
 */
export function canOperate(opId: number): boolean {
    checkDailyReset();
    if ((opId === BAD_SHARED_LIMIT_ID || opId === 10004) && badOperationLimitReached) return false;
    const limit: any = operationLimits.get(opId);
    if (!limit) return true;
    if (limit.dayTimesLimit <= 0) return true;
    return limit.dayTimes < limit.dayTimesLimit;
}

/**
 * 获取某操作剩余次数
 */
export function getRemainingTimes(opId: number): number {
    checkDailyReset();
    if ((opId === BAD_SHARED_LIMIT_ID || opId === 10004) && badOperationLimitReached) return 0;
    const limit: any = operationLimits.get(opId);
    if (!limit || limit.dayTimesLimit <= 0) return 999;
    return Math.max(0, limit.dayTimesLimit - limit.dayTimes);
}

export function getRemainingBadOperationTimes(): number {
    checkDailyReset();
    if (badOperationLimitReached) return 0;
    const limit: any = operationLimits.get(BAD_SHARED_LIMIT_ID);
    if (!limit || limit.dayTimesLimit <= 0) return 999;
    return Math.max(0, limit.dayTimesLimit - limit.dayTimes);
}

/**
 * 获取操作限制详情 (供管理面板使用)
 */
export function getOperationLimits(): Record<string, any> {
    const result: Record<string, any> = {};
    for (const id of [10001, 10002, 10003, 10004, 10005, 10006, 10007, 10008]) {
        const limit: any = operationLimits.get(id);
        if (limit) {
            result[id] = {
                name: OP_NAMES[id] || `#${id}`,
                ...limit,
                remaining: getRemainingTimes(id),
            };
        }
    }
    return result;
}

// ============ 帮助经验状态访问器 ============

export function getCanGetHelpExp(): boolean {
    return canGetHelpExp;
}

export function setCanGetHelpExp(val: boolean): void {
    canGetHelpExp = val;
}

// ============ 自动给指定好友投放农场级道具 ============

/**
 * 按白名单给好友投放农场级道具（小兔子 / 发疯大葱 / 烟花桶）。
 *
 * 安全边界：
 * - 开关 `friend_item_auto_place` 与好友总开关 `friend` 必须同时开；
 * - 白名单 gids 与道具 itemIds 都非空才动作，且只能投当前好友列表里、非黑名单、可扫描的 gid；
 * - 每次扫描按 `friendItemAutoPlaceIntervalMinutes` 节流（默认 30 分钟）；
 * - 只投背包里 `targetKind==='farm'` 且仍处于可用清单的道具；
 * - 撞「同时在场上限」时只警告，绝不代清（好友农场只能农场主本人点燃/清理）。
 */
async function runFriendItemAutoPlacement(friends: any[]): Promise<void> {
    if (friendItemPlaceRunning) return;
    if (!isAutomationOn('friend') || !isAutomationOn('friend_item_auto_place')) return;

    const accountId: string = process.env.FARM_ACCOUNT_ID || '';
    const cfg = getFriendItemAutoPlaceConfig(accountId);
    if (!cfg.gids.length) return;

    const today: string = getSystemDateKey();
    if (today !== friendItemPlaceDate) {
        friendItemPlaceDate = today;
        lastFriendItemPlaceAt = 0;
    }
    const now: number = Date.now();
    const intervalMs: number = cfg.intervalMinutes * 60 * 1000;
    if (lastFriendItemPlaceAt > 0 && now - lastFriendItemPlaceAt < intervalMs) return;

    if (inFriendQuietHours() || !isGatewayHealthyForBusiness(getGatewayLoad())) return;

    friendItemPlaceRunning = true;
    lastFriendItemPlaceAt = now;
    try {
        // 只投白名单 ∩ 当前好友 ∩ 非黑名单 ∩ 可扫描，且每个 gid 一轮只投一种道具。
        const blacklist: Set<number> = new Set(getFriendBlacklist(accountId));
        const friendGids: Set<number> = new Set(friends.map((f: any) => toNum(f?.gid)).filter((n: number) => n > 0));
        const targets: number[] = cfg.gids.filter((gid: number) => (
            friendGids.has(gid) && !blacklist.has(gid) && canScanFriend(gid)
        ));
        if (targets.length === 0) {
            log('好友', '自动投放：白名单里没有可投放的好友（可能已不是好友或在黑名单）', {
                module: 'friend', event: '自动投放道具', result: 'skip', reason: 'no_target',
            });
            return;
        }

        const { getFriendInteractionItems, useFriendFarmInteractionItem } = require('../friend-interaction-items');
        // 服务端清单决定「哪些道具现在确实可投好友农场」，避免配置里写了过期/无库存的 id。
        const inventory: any = await getFriendInteractionItems();
        const usableIds: Set<number> = new Set((Array.isArray(inventory?.items) ? inventory.items : [])
            .filter((item: any) => item?.targetKind === 'farm')
            .map((item: any) => Number(toNum(item?.itemId)))
            .filter((id: number) => Number.isSafeInteger(id) && id > 0));
        const itemIds: number[] = cfg.itemIds.length ? cfg.itemIds.filter((id: number) => usableIds.has(id)) : [...usableIds];
        if (itemIds.length === 0) {
            log('好友', '自动投放：背包里没有配置的可投放道具', {
                module: 'friend', event: '自动投放道具', result: 'skip', reason: 'no_item',
            });
            return;
        }

        let placed = 0;
        let limited = 0;
        let failed = 0;
        let quotaSkipped = 0;
        // 密友服务可以查「该好友 + 该道具」的本周亲密度额度；查得到且已用满就不发注定失败的 Use。
        // 普通好友查不到额度（密友服务限制）时交给服务端回包裁决，不在本地误跳过。
        const weeklyQuotaExhausted = async (gid: number, itemId: number): Promise<boolean> => {
            try {
                const { fetchWeeklyIntimacy } = require('../close-friend');
                const weekly: any = await runExclusiveAutomationTask('close_friend_quota', () => (
                    fetchWeeklyIntimacy(gid, itemId)
                ), { detached: true });
                return Number(weekly?.remaining) <= 0;
            } catch {
                return false;
            }
        };
        for (const gid of targets) {
            if (!isAutomationOn('friend') || !isAutomationOn('friend_item_auto_place')) break;
            if (inFriendQuietHours()) break;
            // 一个好友一轮只投一种道具（按配置顺序取第一种可用的），避免刷屏式投放。
            const itemId = itemIds[0];
            if (await weeklyQuotaExhausted(gid, itemId)) {
                quotaSkipped += 1;
                log('好友', `自动投放：好友 ${gid} 的本周道具亲密度额度已用满，跳过`, {
                    module: 'friend', event: '自动投放道具', result: 'skip', reason: 'weekly_quota', friendGid: gid, itemId,
                });
                continue;
            }
            try {
                const result: any = await runExclusiveAutomationTask('friend_item_place', () => (
                    useFriendFarmInteractionItem(gid, itemId, false)
                ), { detached: true });
                if (Number(result?.successCount) > 0) {
                    placed += 1;
                    log('好友', `自动投放：已在好友 ${result?.ownerName || gid} 的农场放置${result?.itemName || itemId}`, {
                        module: 'friend', event: '自动投放道具', result: 'ok', friendGid: gid, itemId,
                    });
                } else if (result?.limitReached) {
                    limited += 1;
                    logWarn('好友', `自动投放：好友 ${result?.ownerName || gid} 的农场同类道具已达上限，等对方处理`, {
                        module: 'friend', event: '自动投放道具', result: 'limit', friendGid: gid, itemId,
                    });
                } else {
                    failed += 1;
                    logWarn('好友', `自动投放：好友 ${gid} 放置${itemId}失败：${result?.message || '未知原因'}`, {
                        module: 'friend', event: '自动投放道具', result: 'error', friendGid: gid, itemId,
                    });
                }
            } catch (e: any) {
                if (isGatewayYieldError(e) || String(e.message).includes('stage=pending')) throw e;
                failed += 1;
                logWarn('好友', `自动投放：好友 ${gid} 执行异常：${e.message}`, {
                    module: 'friend', event: '自动投放道具', result: 'error', friendGid: gid, itemId,
                });
            }
            await randomDelay(800, 1500);
        }
        log('好友', `自动投放完成 → 成功 ${placed} / 上限跳过 ${limited} / 额度已满 ${quotaSkipped} / 失败 ${failed}`, {
            module: 'friend', event: '自动投放道具', result: 'done', placed, limited, quotaSkipped, failed,
        });
    } catch (e: any) {
        if (isGatewayYieldError(e) || String(e.message).includes('stage=pending')) throw e;
        logWarn('好友', `自动投放异常：${e.message}`, { module: 'friend', event: '自动投放道具', result: 'error' });
    } finally {
        friendItemPlaceRunning = false;
    }
}

// ============ 好友巡查主循环 ============

interface CheckFriendsOptions {
    onlyHelp?: boolean;
    onlySteal?: boolean;
    onlyBad?: boolean;
    ignoreExpLimit?: boolean;
    /** 面板手动触发时忽略夜间静默，仅这一次执行，不改变定时任务的静默规则。 */
    ignoreQuietHours?: boolean;
}

// 好友巡查与面板的好友天气扫描共用“进入好友农场”这一游戏状态，
// 扫描靠这个标志让位，保证好友任务优先执行。
export function isFriendCheckRunning(): boolean {
    return isCheckingFriends;
}

export async function checkFriends(options: CheckFriendsOptions = {}): Promise<boolean> {
    const state: any = getUserState();
    if (!isAutomationOn('friend')) return false;

    const accountId: string = process.env.FARM_ACCOUNT_ID || '';

    const helpEnabled: boolean = !!isAutomationOn('friend_help');
    const stealEnabled: boolean = !!isAutomationOn('friend_steal');
    const badEnabled: boolean = !!isAutomationOn('friend_bad');

    const onlyHelp: boolean = options.onlyHelp || false;
    const onlySteal: boolean = options.onlySteal || false;
    const onlyBad: boolean = options.onlyBad || false;
    const ignoreExpLimit: boolean = options.ignoreExpLimit || false;
    const ignoreQuietHours: boolean = options.ignoreQuietHours === true;

    const effectiveHelpEnabled: boolean = onlyHelp ? true : (onlySteal || onlyBad ? false : helpEnabled);
    const effectiveStealEnabled: boolean = (onlySteal ? true : (onlyHelp || onlyBad ? false : stealEnabled)) && !inFriendStealQuietHours();
    const manualStealEnabled: boolean = onlySteal && ignoreQuietHours && isAutomationOn('friend_steal');
    const roundStealEnabled: boolean = effectiveStealEnabled || manualStealEnabled;
    const effectiveBadEnabled: boolean = onlyBad ? true : (onlyHelp || onlySteal ? false : badEnabled);

    // 密友 4 级帮收 / 帮种：新开关默认关，仅在非纯偷/纯捣乱巡查中参与；夜间静默严格生效。
    const closeHelpHarvestEnabled: boolean = !!isAutomationOn('friend_close_help_harvest');
    const closeHelpPlantEnabled: boolean = !!isAutomationOn('friend_close_help_plant');
    const effectiveCloseHelpHarvest: boolean = (onlySteal || onlyBad) ? false : closeHelpHarvestEnabled;
    const effectiveCloseHelpPlant: boolean = (onlySteal || onlyBad) ? false : closeHelpPlantEnabled;

    // 自动投放道具也算一种好友操作：偷菜/帮忙/捣乱全关时仍需进循环，否则投放分支永远不可达。
    const itemPlaceEnabled: boolean = isAutomationOn('friend_item_auto_place');
    const rewardEnabled: boolean = isAutomationOn('close_friend_auto_reward');
    const hasAnyFriendOp: boolean = effectiveHelpEnabled || roundStealEnabled || effectiveBadEnabled
        || itemPlaceEnabled || rewardEnabled || effectiveCloseHelpHarvest || effectiveCloseHelpPlant;
    if (isCheckingFriends || !state.gid || !hasAnyFriendOp) return false;
    if (!ignoreQuietHours && inFriendQuietHours()) return false;

    isCheckingFriends = true;
    checkDailyReset();
    const generation = friendLoopGeneration;
    const roundDate = getSystemDateKey();
    const canContinue = (): boolean => generation === friendLoopGeneration
        && !!getUserState().gid && isAutomationOn('friend')
        && (ignoreQuietHours || !inFriendQuietHours())
        && getSystemDateKey() === roundDate && isGatewayHealthyForBusiness(getGatewayLoad());

    // 名单新鲜度复核用的当前判定；读配置异常按命中处理，异常时不偷。
    function isStealBlacklisted(gid: number): boolean {
        try {
            return getStealBlacklist(accountId).includes(gid);
        } catch {
            return true;
        }
    }

    async function waitStealGap(target: any): Promise<void> {
        let remainingMs = getStealDelaySeconds(accountId) * 1000;
        // 等待期间名单可能被改：一旦命中不偷名单就提前结束等待。
        while (remainingMs > 0 && canContinue() && isAutomationOn('friend_steal')
            && !getFriendBlacklist(accountId).includes(target.gid)
            && !isStealBlacklisted(target.gid)) {
            const sliceMs = Math.min(remainingMs, 1000);
            await sleep(sliceMs);
            remainingMs -= sliceMs;
        }
    }

    try {
        if (rewardEnabled && Date.now() - lastCloseFriendRewardAt >= 30 * 60 * 1000 && canContinue()) {
            lastCloseFriendRewardAt = Date.now();
            try {
                await runExclusiveAutomationTask('close_friend_reward', () => (
                    require('../close-friend-auto-reward').claimCloseFriendRewards({
                        accountId,
                        canContinue: () => canContinue() && isAutomationOn('close_friend_auto_reward'),
                        onError: (error: any, gid: string) => logWarn('密友', `自动领奖未确认（${gid}）：${error.message}`),
                    })
                ), { detached: true });
            } catch (error: any) {
                logWarn('密友', `自动领奖失败：${error.message}`);
            }
        }
        if (!effectiveHelpEnabled && !roundStealEnabled && !effectiveBadEnabled && !itemPlaceEnabled
            && !effectiveCloseHelpHarvest && !effectiveCloseHelpPlant) return true;
        if (!canContinue()) return false;
        const friendsReply: any = await runExclusiveAutomationTask('friend_list', () => (
            canContinue() ? getAllFriends() : null
        ), { detached: true });
        if (!canContinue()) return false;
        // 巡查结果同时刷新面板好友列表缓存，避免页面再次请求同一份列表。
        cacheFriendsListFromReply(friendsReply);
        const friends: any[] = extractReplyFriends(friendsReply);

        // 密友 4 级帮收 / 帮种：复用好友巡查的同一次进入，不另起定时器。
        const closeFriendHelp: Map<number, { gid: number; name: string; level: number; harvest: boolean; plant: boolean }> = new Map();
        if (effectiveCloseHelpHarvest || effectiveCloseHelpPlant) {
            try {
                const closeFriend = require('../close-friend');
                const fetched: Map<number, any> = await runExclusiveAutomationTask('friend_close_help_list', () => (
                    canContinue() && !inFriendQuietHours() ? closeFriend.fetchHelpableCloseFriends() : new Map()
                ), { detached: true });
                const friendBlacklist: number[] = getFriendBlacklist(accountId);
                const stealBlacklistNow: number[] = getStealBlacklist(accountId);
                for (const item of (fetched && typeof fetched.values === 'function' ? [...fetched.values()] : [])) {
                    if (friendBlacklist.includes(item.gid) || stealBlacklistNow.includes(item.gid)) continue;
                    const harvest = !!item.harvest && effectiveCloseHelpHarvest;
                    const plant = !!item.plant && effectiveCloseHelpPlant;
                    if (!harvest && !plant) continue;
                    closeFriendHelp.set(item.gid, { ...item, harvest, plant });
                }
            } catch (e: any) {
                logWarn('密友', `读取可帮密友失败: ${e && e.message ? e.message : e}`);
            }
        }
        if (closeFriendHelp.size > 0) {
            // 密友不一定出现在普通好友列表摘要里；补一条最小记录，交给巡访计划统一进农场。
            const knownGids = new Set(friends.map((item: any) => Number(item && item.gid) || 0));
            for (const item of closeFriendHelp.values()) {
                if (knownGids.has(item.gid)) continue;
                friends.push({ gid: item.gid, name: item.name, level: 0, plant: null });
            }
        }
        if (friends.length === 0) {
            log('好友', '没有好友', { module: 'friend', event: '好友扫描', result: 'empty' });
            return false;
        }

        // 自动投放道具独立于偷菜/帮忙/捣乱开关：即使这三项全关，只要投放开关开着也照常执行。
        // 放在好友列表拿到之后、主巡查之前；内部自带节流，失败也不影响主巡查。
        await runFriendItemAutoPlacement(friends).catch(() => undefined);
        if (!canContinue()) return false;

        const blacklist: Set<number> = new Set(getFriendBlacklist(accountId));
        // 不偷名单：计划层命中只取消偷菜（帮忙/捣乱照旧），执行前再复核新鲜度。
        const stealBlacklistSet: Set<number> = new Set(getStealBlacklist(accountId));
        // 成熟观测每轮都刷新（零额外 RPC），与延迟取值无关；延迟为 0 时判定只是不读它。
        const nowSec: number = getServerTimeSec();
        observeFriendStealRipe(accountId, friends, nowSec);
        const matureDelaySec: number = getStealMatureDelayMinutes(accountId) * 60;

        // 经验满不帮时，本轮只帮当天缓存已确认是护主犬的好友；缓存没结论的交给每日宠物同步补齐。
        const stopWhenExpLimit: boolean = !!isAutomationOn('friend_help_exp_limit') && !ignoreExpLimit;
        const protectDogBypassEnabled: boolean = !!isAutomationOn('friend_help_protect_dog_ignore_exp_limit');
        const helpAllowedForAll: boolean = !stopWhenExpLimit || canGetHelpExp;

        // 一次算清每位好友这轮要做哪几件事，然后每位好友只进一次农场把三件事一起做完。
        const plan: any = buildFriendVisitPlan({
            friends,
            myGid: state.gid,
            blacklist,
            stealEnabled: roundStealEnabled,
            helpEnabled: effectiveHelpEnabled,
            badEnabled: effectiveBadEnabled && !isBadOperationLimitReached(),
            helpAllowedForAll,
            protectDogBypassEnabled,
            getDogState: getFriendDogState,
            badBudget: getRemainingBadOperationTimes(),
            maxBadOnlyVisits: MAX_BAD_ONLY_VISITS_PER_ROUND,
            stealBlacklist: stealBlacklistSet,
            matureDelaySec,
            nowSec,
            resolveRipe: resolveFriendStealRipe,
            closeFriendHelp,
        });

        const totalActions: any = { steal: 0, farming: 0, putBug: 0, putWeed: 0, closeHarvest: 0, closePlant: 0 };

        if (plan.skippedExpLimit > 0) {
            log('好友', `经验已达上限，本轮跳过 ${plan.skippedExpLimit} 位非护主犬好友（未进农场，其中 ${plan.skippedUnknownDog} 位宠物待同步）`, {
                module: 'friend',
                event: '好友巡查跳过',
                reason: 'protect_dog_cache_filtered',
                count: plan.skippedExpLimit,
                unknownDog: plan.skippedUnknownDog,
            });
        }

        logStealDelayedThrottled(plan.stealDelayed);

        if (plan.visits.length === 0) return false;

        log('好友', `开始好友巡查，本轮 ${plan.visits.length} 位（可偷 ${plan.stealCount} / 需帮 ${plan.helpCount} / 密友帮 ${plan.closeHelpCount || 0} / 纯捣乱 ${plan.badOnlyCount}）`, {
            module: 'friend',
            event: '开始好友巡查',
            count: plan.visits.length,
            steal: plan.stealCount,
            help: plan.helpCount,
            closeHelp: plan.closeHelpCount || 0,
            bad: plan.badOnlyCount,
        });

        // 经验在本轮中途满掉之后被跳过的好友数
        let midRoundExpSkipped: number = 0;
        let attemptedStealVisit = false;

        for (const target of plan.visits) {
            if (!canContinue()) return false;
            if (getFriendBlacklist(accountId).includes(target.gid)) continue;
            if (attemptedStealVisit && target.wantSteal && isAutomationOn('friend_steal') && !isStealBlacklisted(target.gid)) {
                // 首位可偷好友立即访问，后续等待不持有自动化锁。
                await waitStealGap(target);
            }
            if (!canContinue()) return false;
            if (getFriendBlacklist(accountId).includes(target.gid)) continue;
            if (target.wantBad) {
                // 纯捣乱的好友都排在队尾，额度一用完这一轮就可以收工
                if (isBadOperationLimitReached() || getRemainingBadOperationTimes() <= 0) {
                    log('好友', '放虫放草次数已用完，停止执行', { module: 'friend', event: '放虫放草次数用完' });
                    break;
                }
            } else if (target.wantHelp && !target.wantSteal
                && !target.wantCloseHelpHarvest && !target.wantCloseHelpPlant
                && stopWhenExpLimit && !canGetHelpExp) {
                // 帮忙是这次进农场的唯一目的，但经验在本轮中途满了：不是护主犬就别进去了
                if (!protectDogBypassEnabled || getFriendDogState(target.gid) !== 'protect') {
                    midRoundExpSkipped += 1;
                    continue;
                }
            }

            try {
                await runExclusiveAutomationTask('friend_visit', async () => {
                    if (!canContinue() || !canScanFriend(target.gid) || getFriendBlacklist(accountId).includes(target.gid)) return;
                    const allowSteal = target.wantSteal && isAutomationOn('friend_steal') && !isStealBlacklisted(target.gid) && !inFriendStealQuietHours();
                    const allowManualSteal = allowSteal || (onlySteal && ignoreQuietHours && target.wantSteal && isAutomationOn('friend_steal') && !isStealBlacklisted(target.gid));
                    const allowHelp = target.wantHelp && isAutomationOn('friend_help');
                    const allowBad = target.wantBad && isAutomationOn('friend_bad');
                    const allowCloseHelpHarvest = target.wantCloseHelpHarvest && isAutomationOn('friend_close_help_harvest')
                        && !inFriendQuietHours() && !isStealBlacklisted(target.gid);
                    const allowCloseHelpPlant = target.wantCloseHelpPlant && isAutomationOn('friend_close_help_plant')
                        && !inFriendQuietHours() && !isStealBlacklisted(target.gid);
                    if (!allowManualSteal && !allowHelp && !allowBad && !allowCloseHelpHarvest && !allowCloseHelpPlant) return;
                    if (allowManualSteal) attemptedStealVisit = true;
                    await visitFriend(target, totalActions, state.gid, state.accountId, {
                        allowSteal: allowManualSteal,
                        allowHelp,
                        allowBad,
                        ignoreExpLimit,
                        ignoreQuietHours,
                        allowCloseHelpHarvest,
                        allowCloseHelpPlant,
                    });
                }, { detached: true });
            } catch (e: any) {
                if (isGatewayYieldError(e) || String(e.message).includes('stage=pending')) throw e;
                log('好友', `巡查好友失败: ${target.name}, 错误: ${e.message}`, {
                    module: 'friend', event: '好友巡查失败', friendName: target.name, error: e.message,
                });
            }

            // 普通访问快速让位，捣乱仍保留较慢间隔。
            if (target.wantBad) await randomDelay(2000, 3500);
            else await randomDelay(200, 350);
        }

        if (!canContinue()) return false;
        if (midRoundExpSkipped > 0) {
            log('好友', `本轮帮助经验在中途达到上限，跳过剩余 ${midRoundExpSkipped} 位非护主犬好友`, {
                module: 'friend', event: '好友巡查跳过', reason: 'exp_limit', count: midRoundExpSkipped,
            });
        }

        // 偷菜后自动出售
        if (totalActions.steal > 0) {
            try {
                await runExclusiveAutomationTask('friend_sell', () => (
                    canContinue() ? sellAllFruits() : undefined
                ), { detached: true });
            } catch {
                // ignore
            }
        }

        // 生成总结日志
        const summary: string[] = [];
        if (totalActions.steal > 0) summary.push(`偷${totalActions.steal}`);
        if (totalActions.farming > 0) summary.push(`一键务农${totalActions.farming}`);
        if (totalActions.putBug > 0) summary.push(`放虫${totalActions.putBug}`);
        if (totalActions.putWeed > 0) summary.push(`放草${totalActions.putWeed}`);
        if (totalActions.closeHarvest > 0) summary.push(`密友帮收${totalActions.closeHarvest}`);
        if (totalActions.closePlant > 0) summary.push(`密友帮种${totalActions.closePlant}`);

        const totalVisited: number = plan.visits.length;
        if (summary.length > 0) {
            log('好友', `巡查完成 → ${summary.join('/')}`, {
                module: 'friend', event: '好友巡查循环', result: 'ok', visited: totalVisited, summary
            });
        }
        return summary.length > 0;

    } catch (err: any) {
        logWarn('好友', `巡查异常: ${err.message}`);
        return false;
    } finally {
        isCheckingFriends = false;
    }
}

// ============ 循环控制 ============

/**
 * 好友巡查循环 - 本次完成后等待指定秒数再开始下次
 */
async function friendCheckLoop(): Promise<void> {
    if (externalSchedulerMode) return;
    if (!friendLoopRunning) return;
    await checkFriends();
    if (!friendLoopRunning) return;
    friendScheduler.setTimeoutTask('friend_check_loop', Math.max(0, CONFIG.friendCheckInterval), () => friendCheckLoop());
}

interface StartOptions {
    externalScheduler?: boolean;
}

export function startFriendCheckLoop(options: StartOptions = {}): void {
    if (friendLoopRunning) return;
    externalSchedulerMode = !!options.externalScheduler;
    friendLoopRunning = true;

    // 注册操作限制更新回调，从农场检查中获取限制信息
    setOperationLimitsCallback(updateOperationLimits);

    // 监听好友申请推送 (微信同玩)
    networkEvents.on('friendApplicationReceived', onFriendApplicationReceived);

    if (!externalSchedulerMode) {
        // 延迟 5 秒后启动循环，等待登录和首次农场检查完成
        friendScheduler.setTimeoutTask('friend_check_loop', 5000, () => friendCheckLoop());
    }

    // 启动时检查一次待处理的好友申请
    friendScheduler.setTimeoutTask('friend_check_bootstrap_applications', 3000, () => (
        runExclusiveAutomationTask('friend_applications_bootstrap', checkAndAcceptApplications).catch(() => null)
    ));

    // 好友宠物每日同步（自带启动错峰与定时重试）
    petSyncRef().startFriendPetSyncTimer();
}

export function stopFriendCheckLoop(): void {
    friendLoopRunning = false;
    friendLoopGeneration++;
    externalSchedulerMode = false;
    petSyncRef().stopFriendPetSyncTimer();
    flushFriendPetCacheNow();
    clearAllInvalidKnownFriendGidCooldowns();
    clearFriendsListCache();
    networkEvents.off('friendApplicationReceived', onFriendApplicationReceived);
    friendScheduler.clearAll();
}

export function refreshFriendCheckLoop(delayMs: number = 200): void {
    if (!friendLoopRunning || externalSchedulerMode) return;
    friendScheduler.setTimeoutTask('friend_check_loop', Math.max(0, delayMs), () => friendCheckLoop());
}

// ============ 自动同意好友申请 (微信同玩) ============

let applicationQueue: Promise<void> = Promise.resolve();

function getApplicationFilterConfig(): any {
    return {
        minLevel: getAutoAcceptFriendMinLevel(),
        requireOwnLevel: getAutoAcceptRequireOwnLevel(),
        ownLevel: toNum((getUserState() || {}).level),
        harvestStealEnabled: getAutoAcceptHarvestStealEnabled(),
        harvestPart: getAutoAcceptHarvestStealHarvest(),
        stealPart: getAutoAcceptHarvestStealSteal(),
    };
}

function enqueueApplications(applications: any[]): void {
    applicationQueue = applicationQueue
        .then(() => runExclusiveAutomationTask('friend_applications_push', () => processFriendApplications(applications)))
        .catch((e: any) => {
            logWarn('申请', `处理好友申请失败: ${e && e.message ? e.message : e}`);
        });
}

/**
 * 处理服务器推送的好友申请
 */
export function onFriendApplicationReceived(applications: any[]): void {
    if (!Array.isArray(applications) || applications.length === 0) return;
    const names: string = applications.map((a: any) => a.name || `GID:${toNum(a.gid)}`).join(', ');
    log('申请', `收到 ${applications.length} 个好友申请: ${names}`);
    enqueueApplications(applications);
}

/**
 * 检查并处理所有待处理的好友申请
 */
async function checkAndAcceptApplications(): Promise<void> {
    if (!isAutomationOn('friend_auto_accept')) return;
    try {
        const reply: any = await getApplications();
        const applications: any[] = reply.applications || [];
        if (applications.length === 0) return;

        const names: string = applications.map((a: any) => a.name || `GID:${toNum(a.gid)}`).join(', ');
        log('申请', `发现 ${applications.length} 个待处理申请: ${names}`);
        await processFriendApplications(applications);
    } catch {
        // 静默失败，可能是 QQ 平台不支持
    }
}

async function processFriendApplications(applications: any[]): Promise<void> {
    if (!isAutomationOn('friend_auto_accept')) return;
    const list: any[] = Array.isArray(applications) ? applications : [];
    if (list.length === 0) return;

    const config = getApplicationFilterConfig();
    const checkRatio = isHarvestStealFilterEnabled(config);
    const accountId: string = process.env.FARM_ACCOUNT_ID || '';
    const blacklist: Set<number> = new Set(getFriendBlacklist(accountId));
    const toAccept: number[] = [];
    const toReject: Array<{ gid: number; name: string; reason: string }> = [];

    for (let i = 0; i < list.length; i++) {
        const app: any = list[i];
        const gid: number = toNum(app && app.gid);
        const name: string = (app && app.name) || `GID:${gid}`;
        const level: number = toNum(app && app.level);
        if (!gid) continue;

        if (blacklist.has(gid)) {
            toReject.push({ gid, name, reason: '已在本地黑名单' });
            continue;
        }

        const levelDecision = evaluateLevelFilter(level, config);
        if (levelDecision.action === 'reject') {
            toReject.push({ gid, name, reason: levelDecision.reason || '等级不足' });
            continue;
        }

        if (!checkRatio) {
            toAccept.push(gid);
            continue;
        }

        try {
            const career = await getCareerInfo(gid);
            const ratioDecision = evaluateHarvestStealFilter(career.harvest, career.steal, config);
            if (ratioDecision.action === 'reject') {
                toReject.push({ gid, name, reason: ratioDecision.reason || '收偷比不足' });
            } else {
                toAccept.push(gid);
            }
        } catch (e: any) {
            logWarn('申请', `${name} 生涯查询失败，暂不处理: ${e && e.message ? e.message : e}`);
        }

        if (i < list.length - 1 && checkRatio) {
            await randomDelay(150, 300);
        }
    }

    for (const item of toReject) {
        log('申请', `拒绝 ${item.name}: ${item.reason}`);
    }

    await rejectFriendsWithRetry(toReject.map((item) => item.gid));
    await acceptFriendsWithRetry(toAccept);
}

async function rejectFriendsWithRetry(gids: number[]): Promise<void> {
    if (gids.length === 0) return;
    try {
        await rejectFriends(gids);
        log('申请', `已拒绝 ${gids.length} 人`);
    } catch (e: any) {
        logWarn('申请', `拒绝失败: ${e.message}`);
    }
}

/**
 * 同意好友申请 (带重试)
 */
async function acceptFriendsWithRetry(gids: number[]): Promise<void> {
    if (gids.length === 0) return;
    try {
        const reply: any = await acceptFriends(gids);
        const friends: any[] = reply.friends || [];
        if (friends.length > 0) {
            const names: string = friends.map((f: any) => f.name || f.remark || `GID:${toNum(f.gid)}`).join(', ');
            log('申请', `已同意 ${friends.length} 人: ${names}`);
        }
    } catch (e: any) {
        logWarn('申请', `同意失败: ${e.message}`);
    }
}

// ============ 公开状态查询 ============

// 检查帮助经验是否已达上限（用于外部判断是否需要执行帮助巡查）
export function isHelpExpLimitReached(): boolean {
    return helpAutoDisabledByLimit;
}
