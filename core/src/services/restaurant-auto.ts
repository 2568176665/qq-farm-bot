/**
 * 餐厅经营自动化（默认关）：
 *   摆放新家具(免费) -> 补货(1034 保底) -> 结算到期订单 -> 空闲餐桌建单 -> 清自家垃圾(免费) ->
 *   领开业大吉任务奖励(免费) -> 领爆单计划免费轨战令(免费) -> [可选] 好友餐厅串门清垃圾。
 *
 * 所有执行都跑在 worker 的自动化串行队列中；单轮内所有步骤独立容错，写操作失败只记日志不重试。
 * 不主动切换农场主场景 PlayerSceneLogin，不干扰农场挂机。
 */

const { log } = require('../utils/utils');

const RESTAURANT_AUTO_INTERVAL_MINUTES_DEFAULT = 3;
const RESTAURANT_AUTO_INTERVAL_MINUTES_MIN = 1;
const RESTAURANT_AUTO_INTERVAL_MINUTES_MAX = 1440;
const RESTAURANT_AUTO_MAX_VISIT_FRIENDS_PER_RUN = 5;
const RESTAURANT_AUTO_FRIEND_VISIT_SPACER_MS = 1200;

const RESTAURANT_AUTO_KEYS = [
    'restaurant_auto_enabled',
    'restaurant_auto_settle_orders',
    'restaurant_auto_create_orders',
    'restaurant_auto_restock',
    'restaurant_restock_threshold_percent',
    'restaurant_auto_clean_self_trash',
    'restaurant_auto_claim_open_tasks',
    'restaurant_auto_claim_tasks',
    'restaurant_auto_claim_boom_tiers',
    'restaurant_auto_place_furniture',
    'restaurant_auto_visit_friends',
    'restaurant_auto_research',
    'restaurant_auto_speed_research',
    'restaurant_auto_replace_dish',
    'restaurant_auto_use_takeout',
    'restaurant_auto_use_medium_takeout',
    'restaurant_auto_use_large_takeout',
    'restaurant_auto_hire',
    'restaurant_auto_reassign',
    'restaurant_auto_recall_study',
    'restaurant_auto_claim_wages',
    'restaurant_auto_mooch',
    'restaurant_auto_claim_open_milestones',
    'restaurant_auto_reunion_invite_claim',
];

function normalizeIntervalMinutes(automation: any = {}): number {
    const raw = Number(automation?.restaurant_auto_interval_minutes);
    if (!Number.isFinite(raw) || raw <= 0) return RESTAURANT_AUTO_INTERVAL_MINUTES_DEFAULT;
    return Math.max(
        RESTAURANT_AUTO_INTERVAL_MINUTES_MIN,
        Math.min(RESTAURANT_AUTO_INTERVAL_MINUTES_MAX, Math.floor(raw)),
    );
}

function isRestaurantAutomationEnabled(automation: any = {}): boolean {
    if (automation?.restaurant_auto_enabled !== true) return false;
    return RESTAURANT_AUTO_KEYS.some(key => key !== 'restaurant_auto_enabled' && automation?.[key] === true);
}

function restaurantAutoIntervalMs(automation: any = {}): number {
    return normalizeIntervalMinutes(automation) * 60 * 1000;
}

function restaurantAutoConfigChanged(prevAutomation: any = {}, nextAutomation: any = {}): boolean {
    for (const key of RESTAURANT_AUTO_KEYS) {
        if (!!prevAutomation?.[key] !== !!nextAutomation?.[key]) return true;
    }
    if (normalizeIntervalMinutes(prevAutomation) !== normalizeIntervalMinutes(nextAutomation)) return true;
    if (Number(prevAutomation?.restaurant_auto_min_gold ?? 2000) !== Number(nextAutomation?.restaurant_auto_min_gold ?? 2000)) return true;
    if (Number(prevAutomation?.restaurant_restock_threshold_percent ?? 20) !== Number(nextAutomation?.restaurant_restock_threshold_percent ?? 20)) return true;
    // 布尔键逐一比较（上面的循环已覆盖）
    return false;
}

function sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, Math.max(0, ms)));
}

const lastSkipLogKey = { value: '' };

const claimedInviteTiers = new Set<number>();
const taskRetryAt = new Map<number, number>();
let friendOffset = 0;

function nextRestaurantFriends(gids: number[]): number[] {
    const friends = [...new Set(gids)];
    if (!friends.length) return [];
    const start = friendOffset % friends.length;
    const selected = friends.slice(start).concat(friends.slice(0, start))
        .slice(0, RESTAURANT_AUTO_MAX_VISIT_FRIENDS_PER_RUN);
    friendOffset = (start + selected.length) % friends.length;
    return selected;
}

async function claimCompletedTasks(automation: any) {
    const claimed: number[] = [];
    const errors: string[] = [];
    if (automation?.restaurant_auto_enabled !== true || automation.restaurant_auto_claim_tasks !== true)
        return { claimed, errors };
    const restaurant = require('./restaurant');
    const now = Date.now();
    for (const [id, until] of taskRetryAt) {
        if (until <= now) taskRetryAt.delete(id);
    }
    try {
        const tasks = await restaurant.getRestaurantTasks();
        const ready = tasks.filter((t: any) => t.canClaim && !taskRetryAt.has(t.id)).slice(0, 10);
        const daily = ready.filter((t: any) => t.daily);
        if (daily.length > 1) {
            for (const task of daily) taskRetryAt.set(task.id, Date.now() + 60_000);
            try {
                const { confirmed, awards } = await restaurant.claimRestaurantDailyTasks(daily);
                claimed.push(...confirmed);
                for (const task of daily) {
                    if (!confirmed.includes(task.id)) errors.push(`任务 ${task.id}：批量领奖结果未确认`);
                }
                if (confirmed.length) log('餐厅', `已领取每日任务奖励：${confirmed.join('、')}`, {
                    module: 'restaurant', event: 'restaurant_task_claim', result: 'ok', awards,
                });
            } catch (err: any) {
                errors.push(`每日任务批量领奖失败：${err.message}`);
            }
        }
        for (const task of ready) {
            if (task.daily && daily.length > 1) continue;
            // 领奖本身会触发任务通知，旧快照和结果不明的请求都留到后续巡查再核对。
            taskRetryAt.set(task.id, Date.now() + 60_000);
            try {
                const awards = await restaurant.claimRestaurantTask(task.id, tasks);
                claimed.push(task.id);
                log('餐厅', `已领取任务奖励：${task.desc || task.id}`, {
                    module: 'restaurant', event: 'restaurant_task_claim', result: 'ok', taskId: task.id, awards,
                });
            } catch (err: any) {
                errors.push(`任务 ${task.id}：${err.message}`);
            }
        }
    } catch (err: any) {
        errors.push(`读取餐厅任务失败：${err.message}`);
    }
    if (errors.length) log('餐厅', errors.join('；'), { module: 'restaurant', event: 'restaurant_task_claim', result: 'warn' });
    return { claimed, errors };
}

let lastRun: Record<string, unknown> | null = null;

const businessHistory: Array<{ at: number; attempts: number; created: number; settled: number; gold: number; restock: number }> = [];

function recentBusiness() {
    const cutoff = Date.now() - 3600000;
    while (businessHistory.length && businessHistory[0].at <= cutoff) businessHistory.shift();
    const total = { attempts: 0, created: 0, settled: 0, gold: 0, restock: 0 };
    for (const row of businessHistory) {
        total.attempts += row.attempts;
        total.created += row.created;
        total.settled += row.settled;
        total.gold += row.gold;
        total.restock += row.restock;
    }
    return total;
}

function recordBusiness(b: any) {
    businessHistory.push({ at: Date.now(), attempts: b.createAttempts || 0, created: b.createdOrders || 0,
        settled: b.settledCount || 0, gold: b.settledGold || 0, restock: b.restockCost || 0 });
    recentBusiness();
}

function recordDueSettlement(run: Record<string, unknown>, result: any): void {
    if (!lastRun || lastRun !== run) return;
    recordBusiness({ settledCount: result.settledCount, settledGold: result.goldGain });
    lastRun.dueSettlement = {
        at: Date.now(),
        count: result.settledCount || 0,
        gold: result.goldGain || 0,
        exp: result.expGain || 0,
        errors: result.errors?.length || 0,
    };
}

async function checkRestaurantTick(automation: any = {}): Promise<any> {
    const restaurant = require('./restaurant');
    const activity = require('./restaurant-activity');

    const summary: any = {
        ok: true,
        skipped: false,
        placedFurniture: null,
        business: null,
        openTask: null,
        boomOrder: null,
        friendCleaned: [] as Array<{ gid: string; cleanedCount: number }>,
        errors: [] as string[],
    };

    // 前置：读取餐厅详情，未开店/接口失败时只记录一次日志并跳过
    try {
        const detail = await restaurant.getRestaurant();
        if (!detail || !detail.base) {
            summary.skipped = true;
            summary.reason = '尚未创建餐厅';
            if (lastSkipLogKey.value !== 'no-restaurant') {
                lastSkipLogKey.value = 'no-restaurant';
                log('餐厅', '餐厅自动化已跳过：尚未创建餐厅（需先在官方客户端完成开店）', { module: 'restaurant', result: 'skipped' });
            }
            lastRun = { at: Date.now(), reason: summary.reason };
            return summary;
        }
    } catch (err: any) {
        summary.skipped = true;
        summary.ok = false;
        summary.reason = err?.message || '餐厅数据读取失败';
        log('餐厅', `餐厅自动化跳过：${summary.reason}`, { module: 'restaurant', result: 'error' });
        lastRun = { at: Date.now(), reason: summary.reason };
        return summary;
    }
    lastSkipLogKey.value = '';

    if (automation.restaurant_auto_enabled === true && automation.restaurant_auto_claim_wages === true) {
        try {
            summary.wages = await restaurant.claimDueWages();
            if (summary.wages) log('餐厅', `领取 ${summary.wages.count} 笔兼职薪资，共 ${summary.wages.gold} 美食金币`, {
                module: 'restaurant', event: 'claim_wages', result: 'ok',
            });
        } catch (err: any) {
            summary.errors.push(`兼职领薪失败：${err.message}`);
        }
    }

    if (automation.restaurant_auto_hire === true || automation.restaurant_auto_reassign === true) {
        try {
            const action = await restaurant.optimizeStaff(automation);
            if (action) log('餐厅', action, { module: 'restaurant', event: 'staff', result: 'ok' });
        } catch (err: any) {
            summary.errors.push(`员工安排失败: ${err.message}`);
        }
    }

    // 1. 摆放新家具（零成本，推进装修/任务）
    if (automation?.restaurant_auto_place_furniture === true) {
        try {
            const placed = await restaurant.placeNewFurnitureAuto();
            summary.placedFurniture = placed;
            if (placed?.placed) {
                log('餐厅', `已自动摆放新家具实例 ${placed.placed.instanceId}`, { module: 'restaurant', event: 'place_furniture', result: 'ok' });
            }
        } catch (err: any) {
            summary.placedFurniture = { placed: false, reason: err?.message || String(err) };
            summary.errors.push(`摆放家具失败: ${summary.placedFurniture.reason}`);
        }
    }

    // 2. 核心经营循环：补货 -> 结算到期订单 -> 空闲餐桌建单 -> 清自家垃圾
    try {
        summary.business = await restaurant.runRestaurantBusinessCycle({
            restock: automation?.restaurant_auto_restock === true,
            settle: automation?.restaurant_auto_settle_orders === true,
            create: automation?.restaurant_auto_create_orders === true,
            cleanSelf: automation?.restaurant_auto_clean_self_trash === true,
            minRestockGold: Number(automation?.restaurant_auto_min_gold ?? 2000),
            restockThresholdPercent: Number(automation?.restaurant_restock_threshold_percent ?? 20),
        });
        if (!summary.business?.ok) {
            summary.errors.push(summary.business?.reason || '餐厅经营循环失败');
        }
    } catch (err: any) {
        summary.errors.push(`经营循环失败: ${err?.message || err}`);
    }

    // 3. 活动：先只读 List(scene=3) 取进度，仅在可领时发 Operate（避免空刷）
    if (automation.restaurant_auto_claim_open_tasks || automation.restaurant_auto_claim_boom_tiers || automation.restaurant_auto_claim_open_milestones) {
        let snapshot: any;
        try {
            snapshot = await activity.getRestaurantActivitySnapshot();
        } catch (err: any) {
            summary.errors.push(`读取餐厅活动失败: ${err.message}`);
        }
        try {
            if (automation?.restaurant_auto_claim_open_tasks === true && Number(snapshot?.openTask?.claimableCount) > 0) {
                summary.openTask = await activity.claimOpenTaskRewards(0);
                if (!summary.openTask.claimedTaskIds?.length && !summary.openTask.awards?.length)
                    throw new Error('未返回领取记录或奖励');
                log('餐厅', `开业大吉领取任务奖励：任务 ${summary.openTask.claimedTaskIds?.join(',') || '无'}`, {
                    module: 'restaurant',
                    event: 'open_task_claim',
                    result: 'ok',
                    awards: summary.openTask.awards,
                });
            }
        } catch (err: any) {
            summary.errors.push(`开业大吉任务领奖失败: ${err.message}`);
        }
        try {
            const open = summary.openTask?.openTask ?? snapshot?.openTask;
            if (automation.restaurant_auto_claim_open_milestones === true && open?.milestones?.some((m: any) => m.state === 2)) {
                summary.openMilestones = await activity.claimOpenTaskMilestones(0, open);
                summary.errors.push(...summary.openMilestones.errors);
            }
        } catch (err: any) {
            summary.errors.push(`开业大吉里程碑领取失败: ${err.message}`);
        }
        try {
            // 爆单计划免费轨（track 1）可领档位 > 0 时才发 ot=76；进阶轨未解锁同样 state=2，不计入。
            if (automation?.restaurant_auto_claim_boom_tiers === true && Number(snapshot?.boomOrder?.claimableFreeTiers) > 0) {
                summary.boomOrder = await activity.claimBoomOrderTiers();
                if (!summary.boomOrder.claimedTierIds?.length && !summary.boomOrder.awards?.length)
                    throw new Error('未返回领取记录或奖励');
                log('餐厅', `爆单计划领取战令档位：${summary.boomOrder.claimedTierIds?.join(',') || '无'}`, {
                    module: 'restaurant',
                    event: 'boom_order_claim',
                    result: 'ok',
                    awards: summary.boomOrder.awards,
                });
            }
        } catch (err: any) {
            summary.errors.push(`爆单计划领奖失败: ${err.message}`);
        }
    }

    // 4. [可选，默认关] 好友餐厅串门清垃圾（写会话进入/离开，每轮限 5 人并间隔）
    if (automation?.restaurant_auto_visit_friends === true) {
        try {
            const gids = await restaurant.getSceneFriendsBrief();
            const visits = summary.visits = { attempted: 0, cleaned: 0, cleanExp: 0, dishes: 0, coin: 0, moochExp: 0 };
            for (const gid of nextRestaurantFriends(gids)) {
                if (visits.attempted) await sleep(RESTAURANT_AUTO_FRIEND_VISIT_SPACER_MS);
                visits.attempted++;
                try {
                    const result = await restaurant.visitFriendRestaurantActions(gid, { cleanTrash: true, mooch: automation?.restaurant_auto_mooch === true });
                    if (Number(result?.cleanedCount) > 0) {
                        summary.friendCleaned.push({ gid: String(gid), cleanedCount: Number(result.cleanedCount) });
                    }
                    visits.cleaned += result.cleanedCount;
                    visits.cleanExp += result.expGain;
                    visits.dishes += result.moochDishes;
                    visits.coin += result.moochCoin;
                    visits.moochExp += result.moochExp;
                    if (result.cleanError) summary.errors.push(`好友 ${gid} 清理失败: ${result.cleanError}`);
                    if (result.moochError) summary.errors.push(`好友 ${gid} 蹭饭失败: ${result.moochError}`);
                } catch (err: any) {
                    summary.errors.push(`好友 ${gid} 餐厅串门失败: ${err?.message || err}`);
                }
            }
        } catch (err: any) {
            summary.errors.push(`获取场景好友失败: ${err?.message || err}`);
        }
    }

    // 5. [扩展，来自 yinyouzhu / 7hgyk] 员工学艺到期召回
    if (automation?.restaurant_auto_recall_study === true) {
        try {
            summary.study = await restaurant.runStudyMaintenance();
            if (summary.study.failedCount) summary.errors.push(`学艺召回失败 ${summary.study.failedCount} 条`);
        } catch (err: any) {
            summary.errors.push(`学艺召回失败: ${err?.message || err}`);
        }
    }

    // 6. [扩展] 自动上架更优已掌握菜品
    if (automation?.restaurant_auto_replace_dish === true) {
        try {
            summary.replace = await restaurant.autoReplaceBetterDishes();
            if (summary.replace?.replacedCount) {
                log('餐厅', `自动上架优化：更换 ${summary.replace.replacedCount} 个槽位`, { module: 'restaurant', event: 'replace_dish', result: 'ok' });
            }
        } catch (err: any) {
            summary.errors.push(`自动换菜失败: ${err?.message || err}`);
        }
    }

    if (automation?.restaurant_auto_speed_research === true) {
        try {
            summary.speedResearch = await restaurant.speedUpActiveResearch();
            if (summary.speedResearch) {
                log('餐厅', `已请求加速菜品 ${summary.speedResearch.recipeId} 研发`, { module: 'restaurant', event: 'speed_research' });
            }
        } catch (err: any) {
            summary.errors.push(`研发加速失败: ${err?.message || err}`);
        }
    }

    // 7. [扩展，消耗餐厅金币] 菜谱研发（试菜匹配成功后发起 ResearchRecipe）
    if (automation?.restaurant_auto_research === true) {
        try {
            summary.research = await restaurant.runRecipeResearchStep({
                minGold: Number(automation?.restaurant_auto_min_gold ?? 2000),
                autoTrial: true,
                maxTrialPerRun: 2,
            });
            if (summary.research?.startedRecipeId) {
                log('餐厅', `自动研发启动：菜品 ${summary.research.startedRecipeId}`, { module: 'restaurant', event: 'recipe_research', result: 'ok' });
            }
        } catch (err: any) {
            summary.errors.push(`自动研发失败: ${err?.message || err}`);
        }
    }

    if (automation.restaurant_auto_use_takeout === true || automation.restaurant_auto_use_medium_takeout === true || automation.restaurant_auto_use_large_takeout === true) {
        try {
            summary.takeout = await restaurant.autoUseTakeout(5, automation);
            const sale = summary.takeout.result?.takeoutResult;
            if (sale) summary.takeoutSale = {
                name: restaurant.itemName(summary.takeout.result.itemId),
                count: sale.usedPackCount, sold: sale.totalSoldPortions, gold: sale.goldGain, exp: sale.expGain,
            };
        } catch (err: any) {
            summary.errors.push(`使用外卖失败: ${err?.message || err}`);
        }
    }

    // 餐厅相聚邀请礼（ot=110），默认关闭
    if (automation?.restaurant_auto_reunion_invite_claim === true) {
        try {
            const { reunion } = await activity.queryReunionActivity();
            const ids = (reunion?.tiers || [])
                .filter((t: any) => t.tierId > 0 && t.threshold > 0 && t.threshold <= reunion.invited && !claimedInviteTiers.has(t.tierId))
                .map((t: any) => t.tierId);
            if (ids.length) {
                try {
                    summary.reunionClaim = await activity.claimReunionInviteGifts(ids);
                    for (const id of summary.reunionClaim.claimedTierIds) claimedInviteTiers.add(id);
                } catch (err: any) {
                    if (!/1034190|没有可领取的档位/.test(String(err))) throw err;
                    for (const id of ids) claimedInviteTiers.add(id);
                }
            }
        } catch (err: any) {
            summary.errors.push(`餐厅相聚邀请礼领取失败: ${err?.message || err}`);
        }
    }

    summary.tasks = await claimCompletedTasks(automation);
    summary.errors.push(...summary.tasks.errors);
    const b = summary.business || {};
    if (b.ok) recordBusiness(b);
    lastRun = {
        at: Date.now(),
        created: b.createdOrders || 0,
        settled: b.settledCount || 0,
        restock: b.restocked ? `已补货 ${b.restockAdded} 份，支出 ${b.restockCost} 金币` : b.restockSkippedReason,
        furniture: summary.placedFurniture?.reason,
        pendingStudy: summary.study?.pendingCount || 0,
        claimedTasks: summary.tasks.claimed.length,
        visits: summary.visits,
        wages: summary.wages,
        takeout: summary.takeoutSale,
        errors: summary.errors.length,
    };
    log(
        '餐厅',
        `餐厅自动化本轮结束：结算 ${b.settledCount || 0} 单(+${b.settledGold || 0}金/+${b.settledExp || 0}经验)、建单 ${b.createdOrders || 0}、补货${b.restocked ? `${b.restockAdded} 份` : b.restockSkippedReason || '未执行'}、清自己垃圾 ${b.cleanedTrash || 0}${summary.errors.length ? `、异常 ${summary.errors.length}` : ''}`,
        { module: 'restaurant', result: summary.errors.length ? 'warn' : 'ok', summary },
    );
    return { ...summary, run: lastRun };
}

module.exports = {
    claimCompletedTasks,
    nextRestaurantFriends,
    recentBusiness,
    recordDueSettlement,
    getLastRestaurantRun: () => lastRun,
    RESTAURANT_AUTO_INTERVAL_MINUTES_DEFAULT,
    RESTAURANT_AUTO_INTERVAL_MINUTES_MIN,
    RESTAURANT_AUTO_INTERVAL_MINUTES_MAX,
    RESTAURANT_AUTO_KEYS,
    normalizeIntervalMinutes,
    isRestaurantAutomationEnabled,
    restaurantAutoIntervalMs,
    restaurantAutoConfigChanged,
    checkRestaurantTick,
};
