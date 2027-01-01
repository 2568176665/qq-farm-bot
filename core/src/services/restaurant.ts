/**
 * 餐厅玩法核心协议服务（package gamepb.restaurantpb 及相关 Item/Visit/Friend/Misc RPC）。
 *
 * 所有请求结构、消耗成本与回包字段均来自官方客户端 1.19.0.2 实机抓包逆向与 hex 逐字节验证。
 * 所有方法返回纯 JSON 可序列化的 camelCase DTO（不直接暴露含 Long 的 protobuf 实例）。
 *
 * 设计约束：
 * - 不主动调用 PlayerSceneLogin(3) 切换农场主场景，避免干扰正在运行的农场挂机；
 *   店铺管理 RPC 均为账号级接口；好友餐厅串门使用 VisitService.EnterScene / LeaveScene 会话包裹。
 * - 写操作均显式传 ledgerLabel，后台调度时由方案 B 自动拼「自动·」前缀，不污染农场金币流水。
 * - 未开店/服务端禁用时不臆造 CreateRestaurant 参数（店名与菜系需玩家决定），由上层退避与提示处理。
 */
export {};

const { sendMsgAsync } = require('../utils/network');
const { types } = require('../utils/proto');
const { toNum } = require('../utils/utils');
const { getItemById } = require('../config/gameConfig');
const plan = require('./restaurant-plan');
const wire = require('./restaurant-wire');

const RESTAURANT_SERVICE = 'gamepb.restaurantpb.RestaurantService';
const ORDER_SERVICE = 'gamepb.restaurantpb.RestaurantOrderService';
const RECIPE_SERVICE = 'gamepb.restaurantpb.RestaurantRecipeService';
const BUILD_SERVICE = 'gamepb.restaurantpb.RestaurantBuildService';
const STAFF_SERVICE = 'gamepb.restaurantpb.RestaurantStaffService';
const STUDY_SERVICE = 'gamepb.restaurantpb.RestaurantStudyService';
const SOCIAL_SERVICE = 'gamepb.restaurantpb.RestaurantSocialService';

const RESTAURANT_SCENE_ID = 3;
const RESTAURANT_GOLD_ITEM_ID = 1034;     // 餐厅金币
const RESTAURANT_CLOCK_ITEM_ID = 1035;    // 时钟加速秒数
const RESTAURANT_TICKET_ITEM_ID = 1036;   // 餐厅点券
const RESTAURANT_EXP_ITEM_ID = 1104;      // 餐厅累计经验
const SMALL_TAKEOUT_ITEM_ID = 80041;      // 小份外卖

// 抓包实证的 ItemService.Use target.use_config_id：
//   自家小、中、大份外卖分别使用 27、28、29。
//   390001 / 6021 / 6022 在好友餐厅使用分别为 39000106 / 602106 / 602206。
const KNOWN_USE_CONFIG_IDS: Record<number, number> = {
    80041: 27,
    80042: 28,
    80043: 29,
    390001: 39000106,
    6021: 602106,
    6022: 602206,
};

// ItemInfo.json 尚未收录的餐厅物品中文兜底名（名称均来自商城商品名/任务文案实证）
const RESTAURANT_ITEM_NAMES: Record<number, string> = {
    1034: '餐厅金币',
    1035: '时钟',
    1036: '餐厅点券',
    1104: '餐厅经验',
    6020: '开业摆件(6020)',
    6021: '大麦',
    6022: '满堂红',
    6023: '彩蝶迎宾',
    80041: '小份外卖',
    80042: '中份外卖',
    80043: '大份外卖',
    390001: '好友互动道具(390001)',
};

const RECIPE_STATUS_LABELS: Record<number, string> = {
    1: '待试菜/可研究',
    2: '已掌握',
    4: '研究中',
};

function itemName(id: number): string {
    const fromConfig = getItemById(id)?.name;
    if (fromConfig) return fromConfig;
    if (RESTAURANT_ITEM_NAMES[id]) return RESTAURANT_ITEM_NAMES[id];
    // 8 位家具或 12 位款式等其它物品给通用标识
    if (id >= 18000000 && id < 19000000) return `餐厅家具(${id})`;
    return `物品${id}`;
}

function enrichItem(item: { id: number; count: number }) {
    return { ...item, name: itemName(item.id) };
}

async function rpc(
    serviceName: string,
    methodName: string,
    requestTypeName: string,
    requestObj: any,
    replyTypeName: string,
    ledgerLabel?: string,
    extraOptions: Record<string, any> = {},
): Promise<any> {
    const Req = types[requestTypeName];
    const Resp = types[replyTypeName];
    if (!Req || !Resp) throw new Error(`餐厅协议类型未加载: ${requestTypeName}/${replyTypeName}`);
    const err = Req.verify(requestObj);
    if (err) throw new Error(`餐厅请求参数校验失败(${methodName}): ${err}`);
    const body = Buffer.from(Req.encode(Req.create(requestObj)).finish());
    const options: Record<string, any> = { ...extraOptions };
    if (ledgerLabel) options.ledgerLabel = ledgerLabel;
    const { body: replyBody } = await sendMsgAsync(serviceName, methodName, body, options);
    return Resp.decode(replyBody && replyBody.length ? replyBody : new Uint8Array(0));
}

function rewardItems(items: any[] = []) {
    return items.map(wire.toItemDto).filter(Boolean).map(enrichItem);
}

const TASK_SERVICE = 'gamepb.taskpb.TaskService';
const MALL_SERVICE = 'gamepb.mallpb.MallService';

function restaurantTaskList(info: any) {
    const seen = new Set<number>();
    const tasks = [];
    for (const task of [...(info?.growth_tasks || []), ...(info?.daily_tasks || []), ...(info?.tasks || [])]) {
        const id = toNum(task.id);
        // 部分回包混有其他场景任务，餐厅成长、每日任务分别为 5xxxxx、6xxxxx。
        if (!plan.isRestaurantTaskId(id) || seen.has(id)) continue;
        seen.add(id);
        const progress = toNum(task.progress);
        const target = toNum(task.total_progress);
        tasks.push({
            id, daily: id >= 600000, desc: task.desc, progress, target,
            claimed: !!task.is_claimed, unlocked: !!task.is_unlocked,
            canClaim: !!task.is_unlocked && !task.is_claimed && target > 0 && progress >= target,
            rewards: rewardItems(task.rewards),
        });
    }
    return tasks;
}

async function getRestaurantTasks() {
    const { task_info } = await rpc(TASK_SERVICE, 'TaskInfo', 'TaskInfoRequest', { global_scene_id: RESTAURANT_SCENE_ID }, 'TaskInfoReply');
    return restaurantTaskList(task_info);
}

async function claimRestaurantDailyTasks(tasks: ReturnType<typeof restaurantTaskList>) {
    const ids = tasks.filter(t => t.canClaim && t.daily && plan.isRestaurantTaskId(t.id)).map(t => t.id);
    if (!ids.length) throw new Error('当前无可领取的餐厅每日任务');
    const reply = await rpc(TASK_SERVICE, 'BatchClaimTaskReward', 'BatchClaimTaskRewardRequest',
        { ids }, 'BatchClaimTaskRewardReply', '餐厅每日任务领奖');
    const updated = restaurantTaskList(reply.task_info);
    return {
        confirmed: ids.filter(id => updated.some(t => t.id === id && t.claimed)),
        awards: rewardItems([...(reply.items || []), ...(reply.compensated_items || [])]),
    };
}

async function claimRestaurantTask(id: number, snapshot?: ReturnType<typeof restaurantTaskList>) {
    const tasks = snapshot ?? await getRestaurantTasks();
    if (!tasks.some(task => task.id === id && task.canClaim)) throw new Error('当前餐厅任务不可领取');
    const reply = await rpc(TASK_SERVICE, 'ClaimTaskReward', 'ClaimTaskRewardRequest',
        { id, do_shared: false }, 'ClaimTaskRewardReply', '餐厅任务领奖');
    const items = rewardItems([...(reply.items || []), ...(reply.compensated_items || [])]);
    if (!items.length && !restaurantTaskList(reply.task_info).some(task => task.id === id && task.claimed))
        throw new Error('领奖结果未确认，请刷新核对');
    return items;
}

async function getRestaurantMall(slot: number) {
    if (slot !== 8 && slot !== 9) throw new Error('餐厅货架无效');
    const reply = await rpc(MALL_SERVICE, 'GetMallListBySlotType', 'GetMallListBySlotTypeRequest',
        { global_scene_id: 3, slot_type: slot, is_manual_open: true }, 'GetMallListBySlotTypeResponse');
    return (reply.goods_list || []).map((goods: any) => {
        const limit = toNum(goods.purchase_limit?.limit_count);
        const remaining = limit > 0 ? Math.max(0, limit - toNum(goods.purchase_limit.bought_count)) : null;
        const currency = goods.is_free ? 0 : toNum(goods.price?.id);
        const price = goods.is_free ? 0 : toNum(goods.price?.count);
        const goodsId = toNum(goods.goods_id);
        let reason = '';
        if (!goods.is_available || goods.is_owned || remaining === 0) reason = '不可购买或已达限购';
        else if (goods.ad_only || goods.share?.share_only) reason = '需在游戏内完成';
        else if (goods.is_discounted || toNum(goods.discount_price) > 0) reason = '请在游戏内确认优惠价';
        else if (!goods.is_free && (!(currency > 0) || !(price > 0))) reason = '价格未确认';
        return {
            slot, goodsId, name: goods.name, remaining, reason, price, currency,
            currencyName: currency ? itemName(currency) : '', rewards: rewardItems(goods.reward_items),
        };
    });
}

async function buyRestaurantGoods(input: { slot: number; goodsId: number; currency: number; price: number }) {
    const goods = (await getRestaurantMall(input.slot)).find((g: any) => g.goodsId === input.goodsId);
    if (!goods || goods.reason || !Number.isSafeInteger(input.goodsId) || input.goodsId <= 0)
        throw new Error('该商品当前不可购买');
    if (goods.price !== input.price || goods.currency !== input.currency) throw new Error('商品价格已变化，请刷新核对');
    const reply = await rpc(MALL_SERVICE, 'Purchase', 'PurchaseRequest',
        { goods_id: input.goodsId, count: 1 }, 'PurchaseResponse', '餐厅商城购买');
    if (!reply.success || (toNum(reply.goods_id) && toNum(reply.goods_id) !== input.goodsId))
        throw new Error('购买结果未确认，请刷新核对');
    return rewardItems(reply.reward_items);
}

// ---------- 店铺主数据 ----------

function formatRestaurantDetail(data: any): any {
    if (!data) return null;
    const base = data.base;
    const furnitures = (data.layout?.furnitures || []).map(wire.toFurnitureDto);
    const activeOrders = (data.active_orders || []).map(wire.toActiveOrderDto);
    const slots = wire.flattenDishSlots(data.slots);
    return {
        base: base ? {
            name: String(base.name || ''),
            level: toNum(base.level),
            totalExp: toNum(base.total_exp),
            createdAtMs: toNum(base.created_at_ms),
            status: toNum(base.status),
            cuisineId: toNum(base.setting?.cuisine_id),
        } : null,
        sceneType: toNum(data.scene_type),
        decorScore: toNum(data.stats?.decor_score),
        staff: (data.staff || []).map(wire.toStaffDto),
        slots,
        mainSlots: slots.filter((s: any) => s.kind === 1),
        sideSlots: slots.filter((s: any) => s.kind === 2),
        activeOrders,
        layout: data.layout ? {
            version: toNum(data.layout.version),
            updateTime: toNum(data.layout.update_time),
            furnitures,
        } : null,
        furnitures,
        forecast: data.forecast ? {
            tsMs: toNum(data.forecast.ts_ms),
            metric2: toNum(data.forecast.metric_2),
            metric3: toNum(data.forecast.metric_3),
            metric4: toNum(data.forecast.metric_4),
        } : null,
    };
}

async function getRestaurant(): Promise<any> {
    const reply = await rpc(RESTAURANT_SERVICE, 'GetRestaurant', 'RestaurantGetRestaurantRequest', {}, 'RestaurantGetRestaurantReply');
    return formatRestaurantDetail(reply?.data);
}

async function createRestaurant(name: string, cuisineId = 3, templateId = 1): Promise<any> {
    const cleanName = String(name || '').trim();
    if (!cleanName || cleanName.length > 16) throw new Error('餐厅名称不能为空且长度不超过 16 字符');
    const reply = await rpc(RESTAURANT_SERVICE, 'CreateRestaurant', 'RestaurantCreateRestaurantRequest', {
        name: cleanName,
        cuisine_id: Number(cuisineId) || 3,
        template_id: Number(templateId) || 1,
    }, 'RestaurantCreateRestaurantReply', '餐厅开店创建');
    return formatRestaurantDetail(reply?.data);
}

async function getVisitorView(hostGid: number | string, sourceFlag = 0): Promise<any> {
    const gid = Number(hostGid);
    if (!Number.isSafeInteger(gid) || gid <= 0) throw new Error('好友 gid 无效');
    const payload: any = { host_gid: gid };
    if (sourceFlag) payload.source_flag = sourceFlag;
    const reply = await rpc(RESTAURANT_SERVICE, 'GetRestaurantVisitorView', 'RestaurantGetRestaurantVisitorViewRequest', payload, 'RestaurantGetRestaurantVisitorViewReply');
    const view = reply?.data;
    if (!view) return null;
    return {
        base: view.base ? {
            name: String(view.base.name || ''),
            level: toNum(view.base.level),
            totalExp: toNum(view.base.total_exp),
            scoreOrGrade: toNum(view.base.score_or_grade),
        } : null,
        staff: (view.staff || []).map(wire.toStaffDto),
        slots: wire.flattenDishSlots(view.slots),
        learners: (view.learners || []).map((l: any) => ({
            name: l?.profile?.name || '',
            gid: l?.profile?.gid ? String(l.profile.gid) : '',
            courseId: toNum(l.course_id),
            endTimeMs: toNum(l.end_time_ms),
        })),
        decorScore: toNum(view.extra_8?.field_1),
    };
}

// ---------- 订单与经营循环 ----------

function formatProcessOrdersReply(reply: any): any {
    const settled = (reply?.settled || []).map((s: any) => ({
        orderId: toNum(s.order_id),
        tableInstanceId: toNum(s.table_instance_id),
        mainRecipeId: toNum(s.main_recipe_id),
        sideRecipeId: toNum(s.side_recipe_id),
        goldGain: toNum(s.gold_gain),
        expGain: toNum(s.exp_gain),
    }));
    return {
        createdOrder: reply?.created_order ? wire.toActiveOrderDto(reply.created_order) : null,
        settled,
        goldGain: settled.reduce((sum: number, s: any) => sum + s.goldGain, 0),
        expGain: settled.reduce((sum: number, s: any) => sum + s.expGain, 0),
        slots: reply?.slots ? wire.flattenDishSlots(reply.slots) : [],
    };
}

/** 模式 A：在指定空闲餐桌实例上创建一笔订单（扣库存，不立即发收益，到期后结算）。 */
async function processOrdersCreate(tableInstanceId: number | string, countParam?: number): Promise<any> {
    const tid = Number(tableInstanceId);
    if (!Number.isSafeInteger(tid) || tid <= 0) throw new Error('餐桌实例 ID 无效');
    const countVal = Number.isSafeInteger(Number(countParam)) && Number(countParam) > 0 ? Number(countParam) : 3;
    const reply = await rpc(ORDER_SERVICE, 'ProcessOrders', 'RestaurantProcessOrdersRequest', {
        create: { table_instance_id: tid, count_param: countVal },
        client_ts_ms: Date.now(),
    }, 'RestaurantProcessOrdersReply', '餐厅餐桌点单');
    return formatProcessOrdersReply(reply);
}

/** 模式 B：结算一笔或多笔订单（默认逐笔发送，与抓包实测单 order_id 负载完全一致）。 */
async function processOrdersSettle(orderIds: Array<number | string> | number | string, options: { intervalMs?: number } = {}): Promise<any> {
    const ids = (Array.isArray(orderIds) ? orderIds : [orderIds])
        .map(id => Number(id))
        .filter(id => Number.isSafeInteger(id) && id > 0);
    const uniqueIds = [...new Set(ids)];
    if (!uniqueIds.length) throw new Error('请提供有效的待结算 order_id');

    const intervalMs = Math.max(0, Number(options.intervalMs ?? 80));
    const allSettled: any[] = [];
    let goldGain = 0;
    let expGain = 0;
    let slots: any[] = [];
    const errors: string[] = [];
    for (let i = 0; i < uniqueIds.length; i++) {
        const orderId = uniqueIds[i];
        try {
            const reply = await rpc(ORDER_SERVICE, 'ProcessOrders', 'RestaurantProcessOrdersRequest', {
                order_ids: [orderId],
                client_ts_ms: Date.now(),
            }, 'RestaurantProcessOrdersReply', '餐厅订单结算');
            const formatted = formatProcessOrdersReply(reply);
            allSettled.push(...formatted.settled);
            goldGain += formatted.goldGain;
            expGain += formatted.expGain;
            if (formatted.slots.length) slots = formatted.slots;
        } catch (err: any) {
            errors.push(`订单 ${orderId}: ${err?.message || err}`);
        }
        if (intervalMs > 0 && i + 1 < uniqueIds.length) {
            await new Promise(resolve => setTimeout(resolve, intervalMs));
        }
    }
    if (!allSettled.length && errors.length) {
        throw new Error(`订单结算失败: ${errors[0]}`);
    }
    return { settled: allSettled, settledCount: allSettled.length, goldGain, expGain, slots, errors };
}

// ---------- 菜谱、补货、研究 ----------

async function getRecipeProgress(): Promise<any> {
    const reply = await rpc(RECIPE_SERVICE, 'GetAllRecipeProgress', 'RestaurantGetAllRecipeProgressRequest', {}, 'RestaurantGetAllRecipeProgressReply');
    const recipes = (reply?.recipes || []).map((entry: any) => {
        const p = entry?.progress || {};
        const recipeId = toNum(p.recipe_id || entry?.key);
        return {
            recipeId,
            status: toNum(p.status),
            statusText: RECIPE_STATUS_LABELS[toNum(p.status)] || `状态${toNum(p.status)}`,
            newFlag: toNum(p.new_flag),
            levelOrProf: toNum(p.level_or_prof),
            researchStartMs: toNum(p.research?.start_ms),
            researchDurationMs: toNum(p.research?.duration_ms),
            researchEndMs: toNum(p.research?.end_ms),
            trialPassed: toNum(p.trial_passed) === 1,
            trialField1: toNum(p.trial?.field_1),
            kind: cfg.getRestaurantDishConfig(recipeId)?.dish_type === '主餐' ? '主菜' : (cfg.getRestaurantDishConfig(recipeId)?.dish_type || '菜品'),
        };
    }).filter((r: any) => r.recipeId > 0).sort((a: any, b: any) => a.recipeId - b.recipeId);
    return {
        param1: toNum(reply?.param_1),
        cfg: reply?.cfg ? { field1: toNum(reply.cfg.field_1), field2: toNum(reply.cfg.field_2) } : null,
        recipes,
    };
}

async function restockDishAll(): Promise<any> {
    const reply = await rpc(RECIPE_SERVICE, 'RestockDish', 'RestaurantRestockDishRequest', {
        restock_all: {},
    }, 'RestaurantRestockDishReply', '餐厅一键补食材');
    return {
        slots: (reply?.slots || []).map((s: any) => ({
            slotId: toNum(s.slot_id), recipeId: toNum(s.recipe_id), stock: toNum(s.stock), maxStock: toNum(s.max_stock),
        })),
        cost: wire.toItemDto(reply?.cost),
    };
}

async function restockDishOne(slotId: number, recipeId: number, count: number): Promise<any> {
    if (!(Number(slotId) > 0) || !(Number(recipeId) > 0) || !(Number(count) > 0)) throw new Error('补货槽位/菜品/份数参数无效');
    const reply = await rpc(RECIPE_SERVICE, 'RestockDish', 'RestaurantRestockDishRequest', {
        one: { slot_id: Number(slotId), recipe_id: Number(recipeId), count: Number(count) },
    }, 'RestaurantRestockDishReply', '餐厅槽位补食材');
    return {
        slots: (reply?.slots || []).map((s: any) => ({
            slotId: toNum(s.slot_id), recipeId: toNum(s.recipe_id), stock: toNum(s.stock), maxStock: toNum(s.max_stock),
        })),
        cost: wire.toItemDto(reply?.cost),
    };
}

async function trialRecipe(recipeId: number | string, materialItemIds: Array<number | string>): Promise<any> {
    const rid = Number(recipeId);
    const mats = (materialItemIds || []).map(m => Number(m)).filter(m => Number.isSafeInteger(m) && m > 0);
    if (!Number.isSafeInteger(rid) || rid <= 0) throw new Error('菜品 recipe_id 无效');
    const required = toNum(cfg.getRestaurantDishConfig(rid)?.ingredient_count) || 2;
    if (mats.length !== required || new Set(mats).size !== required)
        throw new Error(`试菜需 ${required} 个不同的食材 ID`);
    const reply = await rpc(RECIPE_SERVICE, 'TrialRecipe', 'RestaurantTrialRecipeRequest', {
        recipe_id: rid,
        material_item_ids: mats,
    }, 'RestaurantTrialRecipeReply', '餐厅试菜配方匹配');
    return {
        success: toNum(reply?.success) === 1 || Boolean(reply?.success),
        researchCost: wire.toItemDto(reply?.research_cost),
        trialProgress: reply?.trial_progress ? { field1: toNum(reply.trial_progress.field_1), field2: toNum(reply.trial_progress.field_2) } : null,
        echoItems: (reply?.echo_items || []).map((i: any) => ({ itemId: toNum(i.item_id), count: toNum(i.count) })),
    };
}

async function speedUpActiveResearch(): Promise<any> {
    const { recipes } = await getRecipeProgress();
    const active = recipes.find((r: any) => r.status === 4 && r.researchEndMs > Date.now());
    if (!active) return null;
    const { currencies } = await getRestaurantBag();
    if (!(currencies.clockSeconds >= 1) || active.researchEndMs <= Date.now()) return null;
    const reply = await rpc(RECIPE_SERVICE, 'SpeedUpRecipeResearch', 'SpeedUpRecipeResearchRequest', {
        recipe_id: active.recipeId, count: 1,
    }, 'SpeedUpRecipeResearchReply', '餐厅研发加速');
    return { recipeId: active.recipeId, costs: (reply.costs || []).map(wire.toItemDto) };
}

async function researchRecipe(recipeId: number | string): Promise<any> {
    const rid = Number(recipeId);
    if (!Number.isSafeInteger(rid) || rid <= 0) throw new Error('菜品 recipe_id 无效');
    const reply = await rpc(RECIPE_SERVICE, 'ResearchRecipe', 'RestaurantResearchRecipeRequest', {
        recipe_id: rid,
    }, 'RestaurantResearchRecipeReply', '餐厅菜谱研究');
    const p = reply?.progress;
    return {
        progress: p ? {
            recipeId: toNum(p.recipe_id),
            status: toNum(p.status),
            researchEndMs: toNum(p.research?.end_ms),
            researchDurationMs: toNum(p.research?.duration_ms),
        } : null,
        cost: wire.toItemDto(reply?.cost),
    };
}

async function replaceDish(slotId: number, recipeId: number): Promise<any> {
    if (!(Number(slotId) >= 1 && Number(slotId) <= 6) || !(Number(recipeId) > 0)) throw new Error('上架槽位(1~6)或菜品 ID 无效');
    const reply = await rpc(RECIPE_SERVICE, 'ReplaceDish', 'RestaurantReplaceDishRequest', {
        slot_id: Number(slotId), recipe_id: Number(recipeId),
    }, 'RestaurantReplaceDishReply', '餐厅上架换菜');
    const s = reply?.slot;
    return s ? { slotId: toNum(s.slot_id), kind: toNum(s.kind), recipeId: toNum(s.recipe_id), stock: toNum(s.stock), maxStock: toNum(s.max_stock) } : null;
}

async function markRecipeViewed(recipeIds: Array<number | string>): Promise<any> {
    const ids = (recipeIds || []).map(Number).filter(n => Number.isSafeInteger(n) && n > 0);
    if (!ids.length) return { ok: true };
    const reply = await rpc(RECIPE_SERVICE, 'MarkRecipeViewed', 'RestaurantMarkRecipeViewedRequest', {
        recipe_ids: ids,
    }, 'RestaurantMarkRecipeViewedReply', '餐厅菜谱标记已读');
    return { status: reply?.progress ? toNum(reply.progress.status) : undefined };
}

async function markResearchPopupViewed(recipeId: number): Promise<any> {
    await rpc(RECIPE_SERVICE, 'MarkResearchPopupViewed', 'RestaurantMarkResearchPopupViewedRequest', {
        recipe_id: Number(recipeId),
    }, 'RestaurantMarkResearchPopupViewedReply', '餐厅研究弹窗已读');
    return { ok: true };
}

// ---------- 清理垃圾与好友互动 ----------

async function cleanTrash(hostGid: number | string = 0): Promise<any> {
    const gid = Number(hostGid) || 0;
    if (gid < 0 || !Number.isSafeInteger(gid)) throw new Error('好友 gid 无效');
    const reply = await rpc(SOCIAL_SERVICE, 'CleanTrash', 'RestaurantCleanTrashRequest', {
        ...(gid > 0 ? { host_gid: gid } : {}),
        trash_ids: [],
    }, 'RestaurantCleanTrashReply', gid > 0 ? '好友餐厅清垃圾' : '餐厅清理垃圾');
    const rewards = wire.toItemList(reply?.rewards);
    const cleanedCount = toNum(reply?.cleaned_count);
    return {
        cleanedCount, // 实际计奖个数（好友家单次最多 10 个计奖，奖励为 5*cleanedCount 的 1104 经验）
        expGain: rewards.filter(r => r.id === RESTAURANT_EXP_ITEM_ID).reduce((s, r) => s + r.count, 0),
        rewards,
    };
}

// ---------- 背包、道具使用与外卖变现 ----------

function formatBagReply(reply: any): any {
    const items = (reply?.physical_items || []).map((i: any) => ({
        id: toNum(i.id),
        count: i.count !== undefined && i.count !== null ? toNum(i.count) : 0,
        uid: toNum(i.uid),
        isNew: Boolean(i.is_new),
    })).filter((i: any) => i.id > 0).map(enrichItem);
    const virtualItems = (reply?.virtual_items || []).map(wire.toItemDto).filter(Boolean);
    let restaurantGold = 0;
    let restaurantTicket = 0;
    let clockSeconds = 0;
    for (const v of virtualItems) {
        if (v.id === RESTAURANT_GOLD_ITEM_ID) restaurantGold = v.count;
        else if (v.id === RESTAURANT_TICKET_ITEM_ID) restaurantTicket = v.count;
        else if (v.id === RESTAURANT_CLOCK_ITEM_ID) clockSeconds = v.count;
    }
    return {
        items,
        virtualItems: virtualItems.map(enrichItem),
        currencies: { restaurantGold, restaurantTicket, clockSeconds },
        maxGridNum: toNum(reply?.max_grid_num),
        currGridNum: toNum(reply?.curr_grid_num),
    };
}

async function getRestaurantBag(): Promise<any> {
    const Req = types.RanchGetBagRequest;
    const Resp = types.RanchGetBagReply;
    if (!Req || !Resp) throw new Error('RanchGetBag 协议类型未加载');
    const body = Buffer.from(Req.encode(Req.create({ global_scene_id: RESTAURANT_SCENE_ID })).finish());
    const { body: replyBody } = await sendMsgAsync('gamepb.itempb.ItemService', 'GetBag', body, { ledgerLabel: '查询餐厅背包' });
    return formatBagReply(Resp.decode(replyBody));
}

function resolveUseConfigId(itemId: number, explicitUseConfigId?: number): number {
    const explicit = Number(explicitUseConfigId);
    if (Number.isSafeInteger(explicit) && explicit > 0) return explicit;
    const known = KNOWN_USE_CONFIG_IDS[itemId];
    if (known) return known;
    throw new Error(`物品 ${itemId} 的 use_config_id 未经抓包验证，请显式提供 useConfigId`);
}

const takeoutSizes = [
    { id: SMALL_TAKEOUT_ITEM_ID, key: 'restaurant_auto_use_takeout' },
    { id: 80042, key: 'restaurant_auto_use_medium_takeout' },
    { id: 80043, key: 'restaurant_auto_use_large_takeout' },
];

async function useRestaurantItem(input: { itemId: number | string; count?: number; hostGid?: number | string; useConfigId?: number }): Promise<any> {
    const itemId = Number(input?.itemId);
    const count = Math.max(1, Math.floor(Number(input?.count) || 1));
    const hostGid = Math.max(0, Number(input?.hostGid) || 0);
    if (!Number.isSafeInteger(itemId) || itemId <= 0) throw new Error('物品 ID 无效');
    const useConfigId = resolveUseConfigId(itemId, input?.useConfigId);
    const isTakeout = takeoutSizes.some(size => size.id === itemId);
    if (isTakeout && (hostGid || useConfigId !== KNOWN_USE_CONFIG_IDS[itemId]))
        throw new Error('外卖只能在自家餐厅按对应规格使用');
    const reply = await rpc('gamepb.itempb.ItemService', 'Use', 'UseRequest', {
        item: { id: itemId, count },
        target: { ...(hostGid > 0 ? { host_gid: hostGid } : {}), use_config_id: useConfigId },
    }, 'UseReply', isTakeout ? RESTAURANT_ITEM_NAMES[itemId] + '变现' : '使用餐厅互动道具');
    const takeout = reply?.takeout_result;
    const usedItems = wire.toItemList(reply?.used_items);
    if (isTakeout) {
        const used = toNum(takeout?.used_pack_count);
        const consumed = usedItems.find(item => item.id === itemId);
        if (!Number.isSafeInteger(used) || used <= 0 || used > count || (usedItems.length && consumed?.count !== used))
            throw new Error('外卖实际消耗未确认，请刷新背包核对');
    }
    return {
        itemId,
        requestedCount: count,
        usedItems,
        rewards: wire.toItemList(reply?.items).map(enrichItem),
        // 外卖实际消耗由服务端按产能裁剪，以 usedItems / takeoutResult.usedPackCount 为准
        takeoutResult: takeout ? {
            usedPackCount: toNum(takeout.used_pack_count),
            totalSoldPortions: toNum(takeout.total_sold_portions),
            goldGain: toNum(takeout.gold_gain),
            expGain: toNum(takeout.exp_gain),
            items: (takeout.items || []).map((t: any) => ({ recipeId: toNum(t.recipe_id), soldCount: toNum(t.sold_count), goldGain: toNum(t.gold_gain), expGain: toNum(t.exp_gain) })),
            slots: wire.flattenDishSlots(takeout.slots),
            goldBalance: toNum(takeout.gold_balance),
            expBalance: toNum(takeout.exp_balance),
        } : null,
    };
}

async function clearItemNewFlag(itemIds: Array<number | string>): Promise<any> {
    const ids = (itemIds || []).map(Number).filter(n => Number.isSafeInteger(n) && n > 0);
    if (!ids.length) return { itemIds: [] };
    const Req = types.CannelNewRequest;
    const Resp = types.CannelNewReply;
    const body = Buffer.from(Req.encode(Req.create({ item_ids: ids })).finish());
    const { body: replyBody } = await sendMsgAsync('gamepb.itempb.ItemService', 'CannelNew', body, { ledgerLabel: '清除餐厅道具NEW标记' });
    const decoded = Resp.decode(replyBody);
    return { itemIds: (decoded.item_ids || []).map(toNum) };
}

// ---------- 员工 ----------

async function getEmployOverview(): Promise<any> {
    const reply = await rpc(STAFF_SERVICE, 'GetEmployOverview', 'RestaurantGetEmployOverviewRequest', {}, 'RestaurantGetEmployOverviewReply');
    const info = reply?.employ_info;
    return {
        members: (info?.members || []).map(wire.toStaffDto),
        wageRecords: reply?.buff_state?.wage_records || [],
        maxStaffCount: toNum(info?.max_staff_count),
        postCounts: (info?.post_counts || []).map((c: any) => ({ postType: toNum(c.post_type), staffCount: toNum(c.staff_count), unlocked: toNum(c.unlocked) })),
        buff: reply?.buff_state?.buff ? {
            buffId: toNum(reply.buff_state.buff.buff_id),
            name: String(reply.buff_state.buff.name || ''),
            param: toNum(reply.buff_state.buff.param),
        } : null,
    };
}

async function getStaffCandidates(): Promise<any> {
    const reply = await rpc(STAFF_SERVICE, 'GetStaffCandidates', 'RestaurantGetStaffCandidatesRequest', {}, 'RestaurantGetStaffCandidatesReply');
    return {
        candidates: (reply?.candidates || []).map((c: any) => ({
            name: String(c.profile?.name || ''),
            gid: c.profile?.gid ? String(c.profile.gid) : '',
            profileType: toNum(c.profile?.profile_type),
            candidateType: toNum(c.candidate_type),
            npcCandidateId: toNum(c.npc_candidate_id),
            buffName: c.buff?.name ? String(c.buff.name) : '',
            ownRestaurantName: c.own_restaurant?.name ? String(c.own_restaurant.name) : '',
            hireOptions: (c.hire_options || []).map((o: any) => ({ optionId: toNum(o.option_id), price: toNum(o.price), durationSec: toNum(o.duration_sec) })),
        })),
    };
}

async function hireStaff(input: { candidateId: number | string; postType?: number; hireOptionId?: number; field1?: number }): Promise<any> {
    const candidateId = Number(input?.candidateId);
    const postType = Number(input?.postType) || 2;
    const hireOptionId = Number(input?.hireOptionId) || 1;
    if (!Number.isSafeInteger(candidateId) || candidateId <= 0) throw new Error('NPC 候选人 ID（npc_candidate_id）无效');
    if (![1, 2, 3].includes(postType)) throw new Error('岗位类型 post_type 必须是 1、2 或 3');
    const reply = await rpc(STAFF_SERVICE, 'HireStaff', 'RestaurantHireStaffRequest', {
        param: {
            field_1: Number(input?.field1) || 1,
            hire_option_id: hireOptionId,
            post_type: postType,
            candidate_id: candidateId,
        },
    }, 'RestaurantHireStaffReply', '餐厅雇佣员工');
    return {
        member: reply?.result?.member ? wire.toStaffDto(reply.result.member) : null,
        cost: wire.toItemDto(reply?.cost),
    };
}

// ---------- 学艺 ----------

async function optimizeStaff(auto: any) {
    const detail = await getRestaurant();
    if (!detail?.base) return;
    const staff = await getEmployOverview();
    const staffing = plan.staffPlan(detail.furnitures, staff);
    if (!staffing?.role) return;
    const { role, move } = staffing;
    const title = ['', '厨师', '服务员', '安保'][role];
    if (auto.restaurant_auto_reassign === true && move) {
        await rpc(STAFF_SERVICE, 'ChangeStaffJob', 'ChangeStaffJobRequest', {
            staff_id: require('long').fromString(move.staffInstanceUid, true), post_type: role,
        }, 'ChangeStaffJobReply', '餐厅员工调岗');
        const updated = await getEmployOverview();
        if (!updated.members.some((m: any) => m.staffInstanceUid === move.staffInstanceUid && m.postType === role))
            throw new Error('调岗结果未确认');
        return '已调岗至' + title;
    }
    if (auto.restaurant_auto_hire !== true || staff.members.length >= staff.maxStaffCount) return;
    const { candidates } = await getStaffCandidates();
    const choices = plan.selectNpcHireCandidates(candidates).flatMap((c: any) =>
        c.hireOptions.filter((o: any) => o.price > 0 && o.optionId > 0)
            .map((o: any) => ({ candidateId: c.npcCandidateId, price: o.price, hireOptionId: o.optionId,
                match: c.buffName.includes(title) })));
    const choice = choices.sort((a: any, b: any) => a.price - b.price || Number(b.match) - Number(a.match))[0];
    if (!choice) return;
    const { currencies } = await getRestaurantBag();
    if (!(currencies.restaurantGold >= choice.price + Number(auto.restaurant_auto_min_gold ?? 2000))) return;
    const result = await hireStaff({ ...choice, postType: role });
    if (!result.member) throw new Error('雇佣结果未确认');
    return '已雇佣' + title + '，报价 ' + choice.price + ' 餐厅金币';
}

async function getStudyDispatches(): Promise<any> {
    const reply = await rpc(STUDY_SERVICE, 'GetStudyDispatches', 'RestaurantGetStudyDispatchesRequest', {}, 'RestaurantGetStudyDispatchesReply');
    return {
        dispatches: (reply?.dispatches || []).map((d: any) => ({
            dispatchId: toNum(d.dispatch_id),
            hostGid: String(d.host_gid || 0),
            courseId: toNum(d.course_id),
            startTimeMs: toNum(d.start_time_ms),
            endTimeMs: toNum(d.end_time_ms),
            progressValue: toNum(d.progress_value),
            totalValue: toNum(d.total_value),
            nextSettleTimeMs: toNum(d.next_settle_time_ms),
            courseTier: toNum(d.course_tier),
            status: toNum(d.status_or_type),
        })),
    };
}

async function getHostLearners(): Promise<any> {
    const reply = await rpc(STUDY_SERVICE, 'GetHostLearners', 'RestaurantGetHostLearnersRequest', {}, 'RestaurantGetHostLearnersReply');
    return { rewardOrConfig: wire.toItemDto(reply?.reward_or_config) };
}

async function getStudyCourses(friendGid: number | string): Promise<any> {
    const gid = Number(friendGid);
    if (!Number.isSafeInteger(gid) || gid <= 0) throw new Error('好友 gid 无效');
    const query = (bot: boolean) => rpc(STUDY_SERVICE, 'GetStudyCandidates', 'RestaurantGetStudyCandidatesRequest',
        { friend_gid: gid, field_2: bot ? 1 : 0 }, 'RestaurantGetStudyCandidatesReply');
    let reply;
    try {
        reply = await query(botSceneGids.has(gid));
    } catch (err: any) {
        if (botSceneGids.has(gid) || !isHostParameterError(err)) throw err;
        reply = await query(true);
        botSceneGids.add(gid);
    }
    return {
        friendGid: String(gid),
        courses: (reply?.courses || []).map((c: any) => ({
            courseId: toNum(c.course_id),
            courseTier: toNum(c.course_tier),
            totalValue: toNum(c.config?.total_or_value),
            rewardPreview: wire.toItemDto(c.config?.reward_item),
            main: cfg.getRestaurantDishConfig(toNum(c.course_id))?.dish_type === '主餐',
        })).sort((a: any, b: any) => Number(b.main) - Number(a.main) || b.courseTier - a.courseTier),
    };
}

async function dispatchStudy(input: { friendGid: number | string; courseId: number | string; numOrOption?: number }): Promise<any> {
    const gid = Number(input?.friendGid);
    const courseId = Number(input?.courseId);
    if (!Number.isSafeInteger(gid) || gid <= 0) throw new Error('好友 gid 无效');
    if (!Number.isSafeInteger(courseId) || courseId <= 0) throw new Error('课程 course_id 无效');
    const isBot = await enterFriendScene(gid);
    let reply;
    try {
        reply = await rpc(STUDY_SERVICE, 'DispatchStudy', 'RestaurantDispatchStudyRequest', {
            friend_gid: gid,
            course_id: courseId,
            num_or_option: isBot ? 1 : 0,
        }, 'RestaurantDispatchStudyReply', '餐厅外出学艺');
    } finally {
        try { await leaveScene(gid, { isBot }); } catch { /* 避免离场失败导致重复派遣 */ }
    }
    return {
        dispatchId: toNum(reply?.dispatch_id),
        endTimeMs: toNum(reply?.end_time_ms),
        nextSettleTimeMs: toNum(reply?.next_settle_time_ms),
        rewardPreview: wire.toItemDto(reply?.config?.reward_item),
    };
}

// ---------- 装修 / 布局 ----------

async function getBuildInventory(): Promise<any> {
    const reply = await rpc(BUILD_SERVICE, 'GetBuildInventory', 'RestaurantGetBuildInventoryRequest', {}, 'RestaurantGetBuildInventoryReply');
    return {
        newFurniture: reply?.new_furniture ? {
            instanceId: toNum(reply.new_furniture.instance_id),
            itemId: toNum(reply.new_furniture.item_id),
            count: toNum(reply.new_furniture.count),
        } : null,
        categoryLimits: (reply?.category_limits || []).map((c: any) => ({ key: toNum(c.key), value: toNum(c.value) })),
        categoryCounts: (reply?.category_counts || []).map((c: any) => ({ key: toNum(c.key), value: toNum(c.value) })),
        ownedStyleCount: (reply?.owned_style_ids || []).length,
        shopGoodsCount: (reply?.shop_goods_8 || []).length + (reply?.shop_style_goods || []).length,
    };
}

async function getDecorLevelRewards(): Promise<any> {
    const reply = await rpc(BUILD_SERVICE, 'GetDecorLevelRewards', 'RestaurantGetDecorLevelRewardsRequest', {}, 'RestaurantGetDecorLevelRewardsReply');
    return {
        stages: (reply?.stages || []).map((s: any) => ({
            stage: toNum(s.stage),
            threshold: toNum(s.decor_score_threshold),
            rewards: (s.rewards || []).map((r: any) => ({ field1: toNum(r.field_1), count: toNum(r.count) })),
        })),
    };
}

/** 摆放单件未摆放的新家具到指定坐标：先 Preview 校验（不写库）成功后再 SaveLayout 落库。 */
async function placeFurnitureAt(input: { instanceId: number | string; itemId?: number; gridX: number; gridY: number; areaType?: number; rotation?: number }): Promise<any> {
    const instanceId = Number(input?.instanceId);
    const gridX = Math.max(1, Math.min(14, Math.floor(Number(input?.gridX))));
    const gridY = Math.max(1, Math.min(14, Math.floor(Number(input?.gridY))));
    if (!Number.isSafeInteger(instanceId) || instanceId <= 0) throw new Error('家具实例 instance_id 无效');
    const payload = {
        edit: {
            furniture: {
                instance_id: instanceId,
                pos: {
                    area_type: Number(input?.areaType) || 102, // 实测 18010001 桌椅区域类型为 102
                    grid_x: gridX,
                    grid_y: gridY,
                    rotation: Number(input?.rotation) || 2,
                },
            },
            extra: {},
        },
    };
    const preview = await rpc(BUILD_SERVICE, 'PreviewSaveLayout', 'RestaurantPreviewSaveLayoutRequest', payload, 'RestaurantPreviewSaveLayoutReply', '餐厅摆放预览');
    const cost = preview?.costs?.find((item: any) => toNum(item.count) > 0);
    if (cost) throw new Error(`装修预览需消耗 ${toNum(cost.count)} ${itemName(toNum(cost.id))}，已取消保存`);
    if (!preview?.result?.furnitures?.some((f: any) => toNum(f.instance_id) === instanceId))
        throw new Error('装修预览未确认目标家具，已取消保存');
    const saved = await rpc(BUILD_SERVICE, 'SaveLayout', 'RestaurantSaveLayoutRequest', payload, 'RestaurantSaveLayoutReply', '餐厅保存布局');
    const furnitures = (saved?.layout?.furnitures || []).map(wire.toFurnitureDto);
    const placed = furnitures.find((f: any) => f.instanceId === instanceId);
    if (!placed) throw new Error('布局回包未确认目标家具，请刷新核对');
    return { version: toNum(saved.layout.version), placed };
}

const rejectedUntil = new Map<string, number>();

function coolingDown(key: string): boolean {
    const now = Date.now();
    for (const [id, expiry] of rejectedUntil) if (expiry <= now) rejectedUntil.delete(id);
    return rejectedUntil.has(key);
}

async function placeNewFurnitureAuto(): Promise<any> {
    const [detail, inv] = await Promise.all([getRestaurant(), getBuildInventory()]);
    if (!detail) throw new Error('尚未创建餐厅');
    const nf = inv.newFurniture;
    if (!nf || !nf.instanceId) return { placed: false, reason: '当前没有待摆放的新家具实例' };
    const peers = detail.furnitures.filter((f: any) => f.itemId === nf.itemId && f.pos?.areaType);
    const used = new Set(detail.furnitures.filter((f: any) => f.pos).map((f: any) => [f.pos.areaType, f.pos.gridX, f.pos.gridY].join(':')));
    for (const { pos } of peers) {
        for (const { pos: other } of peers) {
            if (pos.areaType !== other.areaType || pos.rotation !== other.rotation) continue;
            if (pos.gridX !== other.gridX && pos.gridY !== other.gridY) continue;
            const gridX = 2 * pos.gridX - other.gridX;
            const gridY = 2 * pos.gridY - other.gridY;
            const point = [pos.areaType, gridX, gridY].join(':');
            const key = 'place:' + nf.instanceId + ':' + point;
            if (gridX < 1 || gridY < 1 || gridX > 14 || gridY > 14 || used.has(point) || coolingDown(key)) continue;
            try {
                const result = await placeFurnitureAt({ instanceId: nf.instanceId, itemId: nf.itemId, gridX, gridY, areaType: pos.areaType, rotation: pos.rotation });
                return { placed: true, ...result };
            } catch (err: any) {
                if (!/1054405|家具占格/.test(String(err))) throw err;
                rejectedUntil.set(key, Date.now() + 86400000);
                return { placed: false, reason: '候选位置不可用，跳过该位置' };
            }
        }
    }
    return { placed: false, reason: '缺少可用的同类家具布局，请手动摆放' };
}

// ---------- 场景会话与 Misc 开关 ----------

async function enterScene(hostGid: number | string, options: { isBot?: boolean; reason?: number } = {}): Promise<any> {
    const gid = Number(hostGid);
    if (!Number.isSafeInteger(gid) || gid <= 0) throw new Error('好友 gid 无效');
    const payload: any = { host_gid: gid, global_scene_id: RESTAURANT_SCENE_ID, reason: Number(options.reason) || 2 };
    if (options.isBot) payload.host_type_or_bot = 1;
    const reply = await rpc('gamepb.visitpb.VisitService', 'EnterScene', 'EnterSceneRequest', payload, 'EnterSceneReply');
    return {
        globalSceneId: toNum(reply?.global_scene_id),
        hostName: reply?.session?.basic?.nickname || '',
    };
}

async function leaveScene(hostGid: number | string, options: { isBot?: boolean } = {}): Promise<void> {
    const gid = Number(hostGid);
    if (!Number.isSafeInteger(gid) || gid <= 0) return;
    const payload: any = { host_gid: gid, global_scene_id: RESTAURANT_SCENE_ID };
    if (options.isBot) payload.host_type_or_bot = 1;
    await rpc('gamepb.visitpb.VisitService', 'LeaveScene', 'LeaveSceneRequest', payload, 'LeaveSceneReply');
}

const botSceneGids = new Set<number>();

function isHostParameterError(err: any) {
    return Number(err?.code ?? err?.errorCode) === 1000020 || /\bcode\s*[:=]\s*1000020\b/i.test(String(err?.message || ''));
}

async function enterFriendScene(hostGid: number, options: { isBot?: boolean } = {}): Promise<boolean> {
    if (options.isBot === true || (options.isBot === undefined && botSceneGids.has(hostGid))) {
        await enterScene(hostGid, { isBot: true });
        return true;
    }
    try {
        await enterScene(hostGid, { isBot: options.isBot });
        return false;
    } catch (err: any) {
        if (options.isBot !== undefined || !isHostParameterError(err)) throw err;
        try {
            await enterScene(hostGid, { isBot: true });
        } catch (retryErr: any) {
            const retryCode = Number(retryErr?.code ?? retryErr?.errorCode);
            if (retryCode === 1000020 || /\bcode=1000020\b/.test(String(retryErr?.message || ''))) throw err;
            botSceneGids.add(hostGid);
            throw retryErr;
        }
        botSceneGids.add(hostGid);
        return true;
    }
}

/** 好友餐厅串门清垃圾完整链路：EnterScene -> CleanTrash -> LeaveScene（finally 确保退出会话）。 */
async function visitFriendAndCleanTrash(hostGid: number | string, options: { isBot?: boolean } = {}): Promise<any> {
    const gid = Number(hostGid);
    if (!Number.isSafeInteger(gid) || gid <= 0) throw new Error('好友 gid 无效');
    let entered = false;
    let enteredBot = false;
    try {
        enteredBot = await enterFriendScene(gid, options);
        entered = true;
        const result = await cleanTrash(gid);
        return { hostGid: String(gid), ...result };
    } catch (err: any) {
        const detail = String(err?.errorMessage || err?.error_message || err?.message || err);
        const message = `好友 ${gid}：${detail}`;
        const code = err?.code ?? err?.errorCode;
        throw Object.assign(new Error(message), {
            errorMessage: message,
            ...(code !== undefined && code !== null ? { code, errorCode: code } : {}),
        });
    } finally {
        if (entered) {
            try { await leaveScene(gid, { isBot: enteredBot }); } catch { /* 忽略退出失败 */ }
        }
    }
}

async function getSceneFriendsBrief(): Promise<number[]> {
    const Req = types.GetBriefInfoRequest;
    const Resp = types.GetBriefInfoReply;
    if (!Req || !Resp) return [];
    const body = Buffer.from(Req.encode(Req.create({ global_scene_id: RESTAURANT_SCENE_ID })).finish());
    const { body: replyBody } = await sendMsgAsync('gamepb.friendpb.FriendService', 'GetBriefInfo', body, {});
    const decoded = Resp.decode(replyBody);
    return (decoded.gids || []).map(toNum).filter(n => n > 0);
}

let genericSettingsCache: { at: number; value: Record<string, any> } | null = null;
async function getGenericSettings(keys: string[], force = false): Promise<Record<string, any>> {
    if (!force && genericSettingsCache && Date.now() - genericSettingsCache.at < 30 * 60 * 1000) {
        return genericSettingsCache.value;
    }
    try {
        const reply = await rpc('gamepb.miscpb.MiscService', 'GetGenericSettings', 'GetGenericSettingsRequest', {
            keys: keys.length ? keys : ['default_globalscene', 'wx_recommend', 'disable_bigfarm', 'disable_restaurant'],
        }, 'GetGenericSettingsReply');
        const map: Record<string, any> = {};
        for (const entry of reply?.settings || []) {
            if (!entry?.key) continue;
            map[entry.key] = entry.value?.str_value ? String(entry.value.str_value) : toNum(entry.value?.int_value);
        }
        genericSettingsCache = { at: Date.now(), value: map };
        return map;
    } catch {
        // 查询失败不阻断餐厅玩法
        return genericSettingsCache?.value || {};
    }
}

// ---------- 综合概览与一键经营 ----------

async function getRestaurantOverview(): Promise<any> {
    let restaurant: any = null;
    try {
        restaurant = await getRestaurant();
    } catch (err: any) {
        return {
            available: false,
            disabled: false,
            reason: err?.message || '餐厅数据读取失败（可能尚未创建餐厅或未开放）',
            restaurant: null,
        };
    }
    if (!restaurant || !restaurant.base) {
        return { available: false, disabled: false, reason: '尚未创建餐厅，请先在官方客户端创建餐厅', restaurant: null };
    }

    const attempt = async (fn: () => Promise<any>): Promise<PromiseSettledResult<any>> => {
        try { return { status: 'fulfilled', value: await fn() }; }
        catch (reason) { return { status: 'rejected', reason }; }
    };
    // 网关串行处理业务请求，并发发出 5 个只读查询只会堆出排队压力告警。
    const recipeRes = await attempt(getRecipeProgress);
    const staffRes = await attempt(getEmployOverview);
    const studyRes = await attempt(getStudyDispatches);
    const bagRes = await attempt(getRestaurantBag);
    const buildRes = await attempt(getBuildInventory);
    const unwrap = (res: PromiseSettledResult<any>, fallback: any) => res.status === 'fulfilled' ? res.value : fallback;
    const bag = unwrap(bagRes, null);
    const staff = unwrap(staffRes, null);
    const build = unwrap(buildRes, null);
    const study = unwrap(studyRes, { dispatches: [] });

    // 若 GetBag 未成功返回余额，使用 network.ts 里 ItemNotify 实时缓存兜底
    let currencies = bag?.currencies;
    if (!currencies) {
        try {
            const net = require('../utils/network');
            const wallet = typeof net.getRestaurantWallet === 'function' ? net.getRestaurantWallet() : null;
            if (wallet) currencies = { restaurantGold: wallet.gold, restaurantTicket: wallet.ticket, clockSeconds: wallet.clockSeconds };
        } catch { /* 忽略 */ }
    }

    const busyTables = new Set<number>(restaurant.activeOrders.map((o: any) => o.tableInstanceId));
    const tables = restaurant.furnitures
        .filter((f: any) => f.itemId === plan.TABLE_FURNITURE_ITEM_ID)
        .map((f: any) => ({ instanceId: f.instanceId, busy: busyTables.has(f.instanceId) }));

    const level = Number(restaurant.base?.level || 1);
    const nextLevelExp = getNextLevelExp(level);
    return {
        available: true,
        disabled: false,
        cuisineName: restaurant.base.cuisineId ? String(cfg.getRestaurantCuisineConfig(restaurant.base.cuisineId)?.name || '') : '',
        restaurant: { ...restaurant.base, nextLevelExp, currentLevelExp: toNum(cfg.getRestaurantLevelConfig(level)?.exp) },
        dishCatalog: cfg.getRestaurantDishConfigs().map((d: any) => ({ recipeId: toNum(d.dish_id), name: String(d.name || ''), cuisineId: toNum(d.cuisine_id) })),
        decorScore: restaurant.decorScore,
        currencies: currencies || { restaurantGold: 0, restaurantTicket: 0, clockSeconds: 0 },
        staff: staff?.members || restaurant.staff,
        staffPlan: plan.staffPlan(restaurant.furnitures, staff),
        maxStaffCount: staff?.maxStaffCount || 3,
        buff: staff?.buff || null,
        lowStockSlotCount: plan.findSlotsNeedingRestock(restaurant.slots).length,
        recentBusiness: require('./restaurant-auto').recentBusiness(),
        lastAutomation: require('./restaurant-auto').getLastRestaurantRun(),
        slots: restaurant.slots,
        mainSlots: restaurant.mainSlots,
        sideSlots: restaurant.sideSlots,
        activeOrders: restaurant.activeOrders,
        tables,
        idleTableCount: tables.filter((t: any) => !t.busy).length,
        placedFurnitureCount: restaurant.furnitures.length,
        layout: restaurant.layout && {
            version: restaurant.layout.version,
            furnitures: restaurant.furnitures.map((item: any) => ({
                ...item,
                name: cfg.getRestaurantFurnitureName(item.itemId),
                canDrag: cfg.canDragRestaurantFurniture(item.itemId),
            })),
        },
        newFurniture: build?.newFurniture || null,
        recipes: unwrap(recipeRes, { recipes: [] }).recipes || [],
        studyDispatches: study.dispatches || [],
        items: bag?.items || [],
        sectionErrors: [
            recipeRes.status === 'rejected' ? '菜谱进度读取失败' : '',
            staffRes.status === 'rejected' ? '员工信息读取失败' : '',
            studyRes.status === 'rejected' ? '学艺记录读取失败' : '',
            bagRes.status === 'rejected' ? '餐厅道具背包读取失败' : '',
        ].filter(Boolean),
    };
}

function sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, Math.max(0, ms)));
}

/**
 * 一键经营（UI 按钮与后台自动化共用同一引擎）：
 * 补货（按低库存槽位 + 金币保底保护） -> 结算到期订单 -> 空闲餐桌建单 -> （可选）清自家垃圾。
 * 所有步骤独立容错，单步失败不阻断后续收益结算。
 */
async function runRestaurantBusinessCycle(options: Record<string, any> = {}): Promise<any> {
    const restock = options.restock !== false;
    const settle = options.settle !== false;
    const create = options.create !== false;
    const cleanSelf = options.cleanSelf !== false;
    const maxSettle = Math.max(1, Math.min(30, Number(options.maxSettle) || 12));
    const maxCreate = Math.max(0, Math.min(12, Number(options.maxCreate ?? 4)));
    const minRestockGold = Math.max(0, Number(options.minRestockGold ?? 2000));
    const restockThresholdPercent = plan.normalizeRestockThresholdPercent(options.restockThresholdPercent);
    const intervalMs = Math.max(0, Number(options.intervalMs ?? 80));

    const summary: any = {
        ok: true,
        available: true,
        restocked: false,
        restockAdded: 0,
        restockCost: 0,
        restockSkippedReason: '',
        settledCount: 0,
        settledGold: 0,
        settledExp: 0,
        createAttempts: 0,
        createdOrders: 0,
        pendingOrders: [] as any[],
        cleanedTrash: 0,
        cleanExpGain: 0,
        skippedReasons: [] as string[],
    };

    let detail: any = null;
    try {
        detail = await getRestaurant();
    } catch (err: any) {
        return { ...summary, ok: false, available: false, reason: err?.message || '餐厅读取失败' };
    }
    if (!detail || !detail.base) {
        return { ...summary, ok: false, available: false, reason: '尚未创建餐厅' };
    }

    let currentSlots = detail.slots;
    let currentOrders = detail.activeOrders;

    // 1. 智能补货：仅在有槽位库存低于阈值时执行，并检查 1034 保底余额
    if (restock) {
        const lowSlots = plan.findSlotsNeedingRestock(currentSlots, restockThresholdPercent);
        if (!lowSlots.length) {
            summary.restockSkippedReason = '库存充足，无需补货';
        } else {
            let goldBalance: number | null = null;
            try {
                const bag = await getRestaurantBag();
                goldBalance = bag.currencies.restaurantGold;
            } catch { /* 余额未知时跳过本轮补货，仍继续结算。 */ }
            // restock_all 会补齐全部已上架槽位，不能只按触发阈值的槽位估价。
            let estimate = 0;
            for (const slot of currentSlots) {
                if (!slot.recipeId || slot.stock >= slot.maxStock) continue;
                const price = String(cfg.getRestaurantDishConfig(slot.recipeId)?.buy_price || '').match(/^1034:(\d+)$/);
                if (!price) {
                    estimate = NaN;
                    break;
                }
                estimate += Number(price[1]) * (slot.maxStock - slot.stock);
            }
            if (goldBalance === null || !Number.isSafeInteger(estimate) || goldBalance < minRestockGold + estimate) {
                summary.restockSkippedReason = goldBalance === null ? '餐厅金币余额未知，跳过补货'
                    : !Number.isSafeInteger(estimate) ? '补货单价未知，跳过补货'
                    : `餐厅金币 ${goldBalance} 不足以支付全补预估 ${estimate} 并保留 ${minRestockGold}`;
                summary.skippedReasons.push(summary.restockSkippedReason);
            } else {
                try {
                    const r = await restockDishAll();
                    summary.restockCost = r.cost?.id === RESTAURANT_GOLD_ITEM_ID ? r.cost.count : 0;
                    currentSlots = currentSlots.map((slot: any) => {
                        const updated = r.slots.find((s: any) => s.slotId === slot.slotId && s.recipeId === slot.recipeId);
                        if (!updated || updated.stock <= slot.stock) return slot;
                        summary.restockAdded += updated.stock - slot.stock;
                        return { ...slot, stock: updated.stock };
                    });
                    summary.restocked = summary.restockAdded > 0;
                    if (!summary.restocked) {
                        summary.restockSkippedReason = '补货回包未确认库存增量';
                        summary.skippedReasons.push(summary.restockSkippedReason);
                    }
                } catch (err: any) {
                    summary.restockSkippedReason = `补货失败: ${err?.message || err}`;
                    summary.skippedReasons.push(summary.restockSkippedReason);
                }
            }
        }
    }

    // 2. 结算到期订单（逐笔发单与官方客户端一致）
    if (settle) {
        const dueIds = plan.selectDueOrderIds(currentOrders, Date.now(), options.clockSkewMs ?? plan.DEFAULT_SERVER_CLOCK_SKEW_MS, maxSettle);
        if (dueIds.length) {
            try {
                const r = await processOrdersSettle(dueIds, { intervalMs });
                summary.skippedReasons.push(...r.errors);
                summary.settledCount = r.settledCount;
                summary.settledGold = r.goldGain;
                summary.settledExp = r.expGain;
                const settledSet = new Set(r.settled.map((s: any) => s.orderId));
                currentOrders = currentOrders.filter((o: any) => !settledSet.has(o.orderId));
                if (r.slots.length) currentSlots = r.slots;
            } catch (err: any) {
                summary.skippedReasons.push(`结算失败: ${err?.message || err}`);
            }
        }
    }

    // 3. 空闲餐桌建单（只在布局存在已验证餐桌实例时进行）
    if (create && maxCreate > 0) {
        const idleTables = plan.selectIdleTableInstanceIds(detail.furnitures, currentOrders, plan.TABLE_FURNITURE_ITEM_ID, maxCreate);
        // 即使本轮已结清全部订单，也保留进入本轮时见过的最高计数。
        let cursor = plan.nextOrderCountParam(detail.activeOrders);
        for (const tableId of idleTables) {
            try {
                summary.createAttempts++;
                const r = await processOrdersCreate(tableId, cursor);
                summary.settledCount += r.settled.length;
                summary.settledGold += r.goldGain;
                summary.settledExp += r.expGain;
                if (r.settled.length) {
                    const done = new Set(r.settled.map((s: any) => s.orderId));
                    currentOrders = currentOrders.filter((o: any) => !done.has(o.orderId));
                }
                if (r.slots.length) currentSlots = r.slots;
                const order = r.createdOrder;
                if (!order?.orderId || order.tableInstanceId !== tableId || currentOrders.some((o: any) => o.orderId === order.orderId)) {
                    summary.skippedReasons.push(`餐桌 ${tableId} 建单未确认，暂停本轮接单`);
                    break;
                }
                summary.createdOrders++;
                currentOrders.push(order);
                cursor = plan.nextOrderCountParam([order], cursor);
            } catch (err: any) {
                summary.skippedReasons.push(`餐桌 ${tableId} 建单失败: ${err?.message || err}`);
                break; // 建单被拒（如库存不足）时停止本轮继续建单
            }
            await sleep(intervalMs);
        }
    }

    // 4. 清理自家垃圾（零成本给餐厅经验 1104）
    if (cleanSelf) {
        try {
            const c = await cleanTrash(0);
            summary.cleanedTrash = c.cleanedCount;
            summary.cleanExpGain = c.expGain;
        } catch (err: any) {
            summary.skippedReasons.push(`清垃圾失败: ${err?.message || err}`);
        }
    }

    if (settle) summary.pendingOrders = currentOrders.filter((o: any) => o.orderId > 0 && o.endMs > 0);
    summary.slots = currentSlots;
    return summary;
}

module.exports = {
    RESTAURANT_SCENE_ID,
    RESTAURANT_GOLD_ITEM_ID,
    RESTAURANT_CLOCK_ITEM_ID,
    RESTAURANT_TICKET_ITEM_ID,
    RESTAURANT_EXP_ITEM_ID,
    SMALL_TAKEOUT_ITEM_ID,
    KNOWN_USE_CONFIG_IDS,
    RESTAURANT_ITEM_NAMES,
    itemName,
    getRestaurant,
    createRestaurant,
    getVisitorView,
    processOrdersCreate,
    processOrdersSettle,
    getRecipeProgress,
    restockDishAll,
    restockDishOne,
    trialRecipe,
    researchRecipe,
    speedUpActiveResearch,
    replaceDish,
    markRecipeViewed,
    markResearchPopupViewed,
    cleanTrash,
    getRestaurantBag,
    useRestaurantItem,
    clearItemNewFlag,
    getEmployOverview,
    getStaffCandidates,
    hireStaff,
    optimizeStaff,
    getStudyDispatches,
    getHostLearners,
    getStudyCourses,
    dispatchStudy,
    getBuildInventory,
    getRestaurantTasks,
    restaurantTaskList,
    claimRestaurantTask,
    claimRestaurantDailyTasks,
    getRestaurantMall,
    buyRestaurantGoods,
    getDecorLevelRewards,
    placeFurnitureAt,
    placeNewFurnitureAuto,
    enterScene,
    leaveScene,
    visitFriendAndCleanTrash,
    getSceneFriendsBrief,
    getGenericSettings,
    getRestaurantOverview,
    runRestaurantBusinessCycle,
};

// ============================================================================
// 参考社区实现补充的功能（GitHub yinyouzhu/qq-farm-bot-custom、7hgyk/qq-farm-bot-render）
// 说明：
//   - 返回均为可 JSON 序列化的纯对象，写操作均带中文 ledgerLabel；
//   - 部分写接口在本场抓包中未直接命中，已在名称/返回 source 字段标明来源为社区实现。
// ============================================================================

const cfg = require('../config/restaurant-config');

function sleepMs(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, Math.max(0, ms)));
}

/** 餐厅全量菜品目录（含静态配置名称、菜系、解锁等级、研发成本、候选食材）+ 服务端进度合并。 */
async function getRestaurantDishCatalog(): Promise<any> {
    const dishes = cfg.getRestaurantDishConfigs() || [];
    const progressRes = await getRecipeProgress().catch(() => ({ recipes: [] }));
    const progressMap = new Map<number, any>((progressRes.recipes || []).map((r: any) => [r.recipeId, r]));
    const items = dishes.map((d: any) => {
        const dishId = toNum(d.dish_id);
        const p = progressMap.get(dishId);
        return {
            recipeId: dishId,
            name: String(d.name || `菜品${dishId}`),
            cuisineId: toNum(d.cuisine_id),
            dishType: String(d.dish_type || ''),
            cond: String(d.cond || ''),
            unlockLevel: cfg.parseRestaurantLevelCond(d.cond),
            researchCost: cfg.getDishResearchCost1034(dishId),
            ingredientCount: toNum(d.ingredient_count),
            candidateIngredients: String(d.candidate_ingredients || '').split(';').map(Number).filter(Boolean).map(id => ({
                id,
                name: cfg.getRestaurantIngredientName(id),
            })),
            exp: toNum(d.exp),
            diningTimeMs: toNum(d.dining_time),
            sellPrice: String(d.sell_price || ''),
            description: String(d.description || ''),
            status: p ? p.status : null,
            statusText: p ? p.statusText : '未下发',
            levelOrProf: p ? p.levelOrProf : 0,
            trialPassed: p ? p.trialPassed : false,
            trialField1: p ? p.trialField1 : 0,
            researchEndMs: p ? p.researchEndMs : 0,
        };
    }).sort((a, b) => a.recipeId - b.recipeId);

    return {
        cuisines: (cfg.getRestaurantCuisineConfigs() || []).map((c: any) => ({
            cuisineId: toNum(c.cuisine_id),
            name: String(c.name || ''),
            initialRecipeId: toNum(c.initial_recipe_id),
            description: String(c.description || ''),
        })),
        dishes: items,
    };
}

/** 读取某等级升级所需累计经验（静态表 RSTRestaurantLevel.json）。 */
function getNextLevelExp(level: number): number {
    const next = cfg.getRestaurantLevelConfig(Number(level) + 1);
    return next ? toNum(next.exp) : 0;
}

// 各账号独立 worker 内只记录服务端明确判定失败的组合，网络异常不消耗候选。
const failedTrials = new Map<number, Set<string>>();
const researchQuotes = new Map<number, number>();

function* ingredientSets(pool: number[], count: number, start = 0, picked: number[] = []): Generator<number[]> {
    if (picked.length === count) {
        yield picked;
        return;
    }
    for (let i = start; i <= pool.length - (count - picked.length); i++)
        yield* ingredientSets(pool, count, i + 1, [...picked, pool[i]]);
}

/**
 * 菜谱研发状态机（综合本地抓包与 yinyouzhu/7hgyk 社区实现）：
 * 本地抓包实证：试菜匹配成功(TrialRecipeReply.success=1)后调 ResearchRecipe 即进入 status=4，
 * 研发完成时 status 已是 2 且 research 子块带 viewed_or_state_flag=1（再 MarkRecipeViewed 清除）。
 * 社区实现另有 RevealRecipe 步骤；本函数提供可选手动入口，自动循环只用本地实证路径：
 *   1) status=4 且 end_ms <= now + skew：调 markRecipeViewed([id]) 确认完成（免费、幂等）；
 *   2) 无进行中研发（status=4 且 end_ms 未到）时：优先对 trialPassed=true 的 status=1 菜品发 ResearchRecipe；
 *      若未通过试菜且开启 trial 开关，按候选食材组合试菜（默认 2 次/轮），
 *      匹配成功立即发起 ResearchRecipe。
 * 花费保护：发起研究前检查 1034 余额 >= cost + minGold，余额不足直接跳过。
 */
async function runRecipeResearchStep(options: { minGold?: number; maxTrialPerRun?: number; autoTrial?: boolean } = {}): Promise<any> {
    const summary: any = { ok: true, markedViewed: [] as number[], trialed: 0, matchedTrial: 0, startedRecipeId: 0, reason: '' };
    const currentGold = async (): Promise<number> => {
        try { return (await getRestaurantBag()).currencies.restaurantGold; }
        catch {
            try { return Number(require('../utils/network').getRestaurantWallet().gold || 0); } catch { return 0; }
        }
    };
    const overview = await getRecipeProgress();
    const list = overview.recipes || [];
    const now = Date.now();
    const minGold = Math.max(0, Number(options.minGold ?? 2000) || 0);

    // 1) 收尾已到期但仍在 status=4 的研究（抓包中服务端稍后转 status=2 + f4=1）
    for (const r of list) {
        if (r.status === 4 && r.researchEndMs > 0 && r.researchEndMs <= now + 10000) {
            try {
                await markRecipeViewed([r.recipeId]);
                summary.markedViewed.push(r.recipeId);
            } catch { /* ignore */ }
        } else if (r.status === 2 && r.researchEndMs > 0) {
            // 抓包：研究刚完成待查看阶段 research={4:1}，调用 MarkRecipeViewed 清除
            try {
                const bagList = await markRecipeViewed([r.recipeId]);
                if (bagList?.status) summary.markedViewed.push(r.recipeId);
            } catch { /* ignore */ }
        }
    }

    // 2) 检查是否仍有未到期研究
    const stillResearching = list.some((r: any) => r.status === 4 && (!r.researchEndMs || r.researchEndMs > now + 10000));
    if (stillResearching) {
        summary.reason = '有菜品正在研发中';
        return summary;
    }

    // 3) 并发位：抓包 cfg field_1=5000/500 与 param_1=3，保守最多同时推进 1 个新研究，保证串行稳定
    const candidates = list
        .filter((r: any) => r.status === 1)
        .sort((a: any, b: any) => Number(b.trialPassed) - Number(a.trialPassed) || b.recipeId - a.recipeId);
    for (const cand of candidates) {
        const dishId = cand.recipeId;
        const researchKey = 'research:' + dishId;
        if (coolingDown(researchKey)) continue;
        let matched = false;
        let cost = researchQuotes.get(dishId) ?? cfg.getDishResearchCost1034(dishId);
        if (!cand.trialPassed && options.autoTrial !== false) {
            const dish = cfg.getRestaurantDishConfig(dishId);
            const need = toNum(dish?.ingredient_count);
            const pool = [...new Set(String(dish?.candidate_ingredients || '').split(';').map(Number).filter(id => id > 0))];
            if (need < 2 || need > 4 || pool.length < need) continue;
            const maxTrial = Math.max(0, Math.min(3, Number(options.maxTrialPerRun ?? 2) || 0));
            const failed = failedTrials.get(dishId) || new Set<string>();
            for (const picked of ingredientSets(pool, need)) {
                if (summary.trialed >= maxTrial) break;
                const key = picked.join(',');
                if (failed.has(key)) continue;
                summary.trialed++;
                try {
                    const t = await trialRecipe(dishId, picked);
                    if (t.success) {
                        failedTrials.delete(dishId);
                        matched = true;
                        summary.matchedTrial++;
                        if (t.researchCost) {
                            cost = t.researchCost.id === RESTAURANT_GOLD_ITEM_ID ? t.researchCost.count : 0;
                            researchQuotes.set(dishId, cost);
                            if (cost <= 0) {
                                summary.reason = '研发报价无法确认，暂停研发';
                                return summary;
                            }
                        }
                        break;
                    }
                    failed.add(key);
                    failedTrials.set(dishId, failed);
                } catch (err: any) {
                    summary.reason = `试菜失败：${err?.message || err}`;
                    return summary;
                }
                if (summary.trialed < maxTrial) await sleepMs(150);
            }
        }

        if (!matched && !cand.trialPassed) continue;
        // 重新读取该菜品状态（试菜可能已将其标为 trialPassed=1）
        const freshOverview = await getRecipeProgress().catch(() => overview);
        const fresh = (freshOverview.recipes || []).find((r: any) => r.recipeId === dishId) || cand;
        if (fresh.status !== 1 || (!fresh.trialPassed && !matched)) continue;
        if (cost <= 0) continue;
        const balance = await currentGold();
        if (balance < minGold || (cost > 0 && balance < cost + minGold)) {
            summary.reason = `餐厅金币 ${balance} 不足（需研发 ${cost} + 保底 ${minGold}）`;
            return summary;
        }
        try {
            const r = await researchRecipe(dishId);
            researchQuotes.delete(dishId);
            summary.startedRecipeId = dishId;
            summary.cost = r.cost;
            summary.reason = `已发起研发菜品 ${dishId}`;
            return summary;
        } catch (err: any) {
            if (/1054208|请先试配成功/.test(String(err))) rejectedUntil.set(researchKey, Date.now() + 3600000);
            summary.reason = `发起研发 ${dishId} 失败: ${err?.message || err}`;
        }
    }
    if (!summary.reason) summary.reason = '暂无可研发菜品';
    return summary;
}

/** 根据静态菜品类型和已开放餐槽选择未上架菜品。 */
async function autoReplaceBetterDishes(): Promise<any> {
    const detail = await getRestaurant();
    const overview = await getRecipeProgress();
    const mastered = (overview.recipes || [])
        .filter((r: any) => r.status === 2)
        .map((r: any) => r.recipeId)
        .sort((a: number, b: number) => b - a);
    const mainIds = mastered.filter(id => cfg.getRestaurantDishConfig(id)?.dish_type === '主餐');
    const sideIds = mastered.filter(id => cfg.getRestaurantDishConfig(id)?.dish_type === '配餐');
    const slots = (detail?.slots || []).slice().sort((a: any, b: any) => a.slotId - b.slotId);
    const used = new Set<number>(slots.map((s: any) => Number(s.recipeId)).filter(Boolean));
    const replaced: Array<{ slotId: number; from: number; to: number }> = [];

    for (const slot of slots) {
        if (!slot.slotId || !slot.maxStock || ![1, 2].includes(slot.kind)) continue;
        const slotKey = 'slot:' + slot.slotId + ':' + slot.recipeId;
        if (coolingDown(slotKey)) continue;
        const pool = slot.kind === 1 ? mainIds : sideIds;
        if (!pool.length) continue;
        const cur = Number(slot.recipeId) || 0;
        // 空槽优先选最优质未使用菜品；已有菜只换同类型且更高 ID 且未使用的菜品
        const better = cur > 0
            ? pool.find((id: number) => id > cur && !used.has(id))
            : pool.find((id: number) => !used.has(id));
        if (!better) continue;
        try {
            await replaceDish(slot.slotId, better);
            if (cur) used.delete(cur);
            used.add(better);
            replaced.push({ slotId: slot.slotId, from: cur, to: better });
        } catch (err: any) {
            if (!/105421[12]|餐槽/.test(String(err))) throw err;
            rejectedUntil.set(slotKey, Date.now() + 3600000);
        }
        await sleepMs(120);
    }
    return { ok: true, replacedCount: replaced.length, replaced };
}

async function autoUseTakeout(maxCount = 5, settings?: Record<string, unknown>): Promise<any> {
    const enabled = takeoutSizes.filter(size => settings ? settings[size.key] === true : size.id === SMALL_TAKEOUT_ITEM_ID);
    if (!enabled.length) return { ok: true, usedCount: 0 };
    const bag = await getRestaurantBag();
    for (const size of enabled) {
        const pack = bag.items.find((i: any) => i.id === size.id && i.count > 0);
        if (!pack) continue;
        const count = Math.min(pack.count, Math.floor(Number(maxCount)));
        if (!Number.isSafeInteger(count) || count < 1) throw new Error('外卖数量无效');
        const result = await useRestaurantItem({ itemId: size.id, count });
        return { ok: true, usedCount: result.takeoutResult.usedPackCount, result };
    }
    return { ok: true, usedCount: 0 };
}

function studyKey(d: any): string {
    return ['study', d.dispatchId, d.hostGid, d.courseId, d.endTimeMs].join(':');
}

/**
 * 学艺结算与召回（社区实现 yinyouzhu：完成学习后 RecallStudy；有未付学费则 PayStudyTuition）。
 * 本地抓包实证课程 300 秒到期（end_time_ms）。仅在到期后且未召回时执行。
 */
async function runStudyMaintenance(): Promise<any> {
    const { dispatches } = await getStudyDispatches();
    const now = Date.now();
    const requested = new Map<string, number>();
    let pendingCount = 0;
    let failedCount = 0;
    for (const d of dispatches) {
        const id = d.dispatchId;
        if (!(id > 0) || !(d.endTimeMs > 0 && d.endTimeMs <= now || d.status === 2)) continue;
        const key = studyKey(d);
        if (coolingDown(key)) {
            pendingCount++;
            continue;
        }
        try {
            await rpc(STUDY_SERVICE, 'PayStudyTuition', 'PayStudyTuitionRequest', { dispatch_id: id }, 'PayStudyTuitionReply', '餐厅支付学艺学费');
        } catch { /* 无待付学费时忽略 */ }
        try {
            await rpc(STUDY_SERVICE, 'RecallStudy', 'RecallStudyRequest', { dispatch_id: id }, 'RecallStudyReply', '餐厅召回学艺');
        } catch {
            failedCount++;
            continue;
        }
        requested.set(key, id);
        rejectedUntil.set(key, Date.now() + 1800000);
    }
    const recalled: number[] = [];
    if (requested.size) {
        const remaining = new Set((await getStudyDispatches()).dispatches.map(studyKey));
        for (const [key, id] of requested) {
            if (remaining.has(key)) pendingCount++;
            else {
                recalled.push(id);
                rejectedUntil.delete(key);
            }
        }
    }
    return { ok: !failedCount, recalledCount: recalled.length, recalled, pendingCount, failedCount };
}

/**
 * 好友串门扩展：清垃圾 + 可选蹭饭(MoochDish) + 派遣学艺(DispatchStudy)。
 * 每次均使用 VisitService.EnterScene / LeaveScene 会话包裹，finally 退出。
 */
async function visitFriendRestaurantActions(hostGid: number | string, options: { cleanTrash?: boolean; mooch?: boolean; isBot?: boolean } = {}): Promise<any> {
    const gid = Number(hostGid);
    if (!Number.isSafeInteger(gid) || gid <= 0) throw new Error('好友 gid 无效');
    const out: any = { hostGid: String(gid), cleanedCount: 0, expGain: 0, moochCoin: 0, moochExp: 0, moochDishes: 0 };
    const moochKey = 'mooch:' + gid;
    const canMooch = options.mooch && !coolingDown('mooch:stage') && !coolingDown(moochKey);
    if (!canMooch && options.cleanTrash === false) return out;
    let entered = false;
    let enteredBot = false;
    try {
        enteredBot = await enterFriendScene(gid, options);
        entered = true;
        if (options.cleanTrash !== false) {
            try {
                const c = await cleanTrash(gid);
                out.cleanedCount = c.cleanedCount || 0;
                out.expGain = c.expGain || 0;
            } catch (err: any) {
                out.cleanError = String(err?.message || err);
            }
        }
        if (canMooch) {
            try {
                const m = await rpc(SOCIAL_SERVICE, 'MoochDish', 'MoochDishRequest', { host_gid: gid }, 'MoochDishReply', '餐厅好友蹭饭');
                out.moochCoin = toNum(m?.coin);
                out.moochExp = toNum(m?.exp);
                out.moochDishes = 1;
            } catch (err: any) {
                out.moochError = String(err?.message || err);
                const code = String(err?.code || '') + ' ' + out.moochError;
                if (/\b1054605\b/.test(code)) {
                    rejectedUntil.set('mooch:stage', Date.now() + 1800000);
                } else if (/10546(12|07)/.test(code)) {
                    rejectedUntil.set(moochKey, Date.now() + (/1054612/.test(code) ? 21600000 : 1800000));
                }
            }
        }
        return out;
    } finally {
        if (entered) {
            await leaveScene(gid, { isBot: enteredBot }).catch(() => {});
        }
    }
}

async function claimDueWages() {
    const { wageRecords } = await getEmployOverview();
    const ids = new Set<string>();
    for (const record of wageRecords) {
        const id = String(record.employment_id);
        const end = toNum(record.end_sec);
        if (record.wage_state === 2 && end > 0 && end * 1000 <= Date.now() && /^[1-9]\d*$/.test(id))
            ids.add(id);
    }
    if (!ids.size) return null;
    const employment_ids = Array.from(ids, id => require('long').fromString(id, true));
    const reply = await rpc(STAFF_SERVICE, 'ClaimWage', 'ClaimWageRequest', { employment_ids }, 'ClaimWageReply', '餐厅兼职领薪');
    const confirmed = new Set((reply.employment_ids || []).map(String));
    const wage = wire.toItemDto(reply.wage);
    if (confirmed.size !== ids.size || [...ids].some(id => !confirmed.has(id)) || wage?.id !== 1034 || !(wage.count > 0))
        throw new Error('兼职领薪回包未完整确认，请刷新兼职记录核对');
    return { count: ids.size, gold: wage.count };
}

async function claimStaffWageAndRewards(employmentIds: Array<number | string> = []): Promise<any> {
    const ids = [...new Set((employmentIds || []).map(Number).filter(n => Number.isSafeInteger(n) && n > 0))];
    if (!ids.length) return { ok: true, claimedWage: null, claimedRewards: 0, reason: '未提供 employmentIds（本场抓包未下发兼职记录结构）' };
    let claimedWage: any = null;
    let claimedRewards = 0;
    try {
        const w = await rpc(STAFF_SERVICE, 'ClaimWage', 'ClaimWageRequest', { employment_ids: ids }, 'ClaimWageReply', '领取餐厅员工工资');
        claimedWage = w?.wage ? wire.toItemDto(w.wage) : null;
    } catch { /* ignore */ }
    try {
        const r = await rpc(STAFF_SERVICE, 'ClaimEmploymentReward', 'ClaimEmploymentRewardRequest', { employment_ids: ids }, 'ClaimEmploymentRewardReply', '领取餐厅雇佣奖励');
        claimedRewards = (r?.rewards || []).length;
    } catch { /* ignore */ }
    return { ok: true, claimedWage, claimedRewards };
}

module.exports.getRestaurantDishCatalog = getRestaurantDishCatalog;
module.exports.getNextLevelExp = getNextLevelExp;
module.exports.runRecipeResearchStep = runRecipeResearchStep;
module.exports.autoReplaceBetterDishes = autoReplaceBetterDishes;
module.exports.autoUseTakeout = autoUseTakeout;
module.exports.runStudyMaintenance = runStudyMaintenance;
module.exports.visitFriendRestaurantActions = visitFriendRestaurantActions;
module.exports.claimStaffWageAndRewards = claimStaffWageAndRewards;
module.exports.claimDueWages = claimDueWages;
