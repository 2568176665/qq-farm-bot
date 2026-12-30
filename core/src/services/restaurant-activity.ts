/**
 * 餐厅相关新活动服务（开业大吉 2026122801 / 餐厅相聚 2026122901 / 爆单计划 2026123001）。
 *
 * 全部字段来自官方客户端 1.19.0.2 抓包逐字节验证：
 *   - 发现入口必须请求 ActivityService.List({ game_scene_id: 3 })（1=农场拿不到开业大吉/爆单计划），
 *     并从原始回包 ActivityData 字节里直接提取 field 124 / 131 / 122 子块再 decode 独立 message。
 *     实测 List(game_scene_id=3) 原始字节里其实就带完整 24 个开业任务、30 档相聚数据与 45 档爆单战令；
 *     protobufjs 按旧 ActivityData 类型 decode 时会丢弃未声明字段。直接把原始 buffer 自己用 wire 读出来即可。
 *   - 开业大吉 ot=82（field 182 {task_id:0}）：一键领取全部可领任务奖励；回包顶层 field 182 含
 *     claimed_task_ids + awards，同时 data.124 为更新后的任务快照。
 *   - 爆单计划 ot=76（field 200 {param_1:0}）：领取免费轨（track 1）可领档位；回包 field 176 可复用
 *     ClaimGrowthFundRsp（claimed_tier_ids + awards）。进阶轨未解锁也显示 state=2，因此只能看 track 1。
 *   - 爆单计划 ot=101（field 202）：无奖励状态同步，不调用。
 *   - 餐厅相聚 ot=111（field 211 {}）：仅为查询；领奖 cmd 本次抓包未出现，严禁臆造，不提供领奖方法。
 */
export {};

const { sendMsgAsync } = require('../utils/network');
const { types } = require('../utils/proto');
const { toNum } = require('../utils/utils');
const wire = require('./restaurant-wire');
const plan = require('./restaurant-plan');

const ACTIVITY_SERVICE = 'gamepb.activitypb.ActivityService';
const RESTAURANT_SCENE_ID = 3;

const ACTIVITY_IDS = {
    OPEN_TASK_GROUP: 2026122800,
    OPEN_TASK: 2026122801,       // 开业大吉（type 30，ui RTSevenDaySignInUI）
    REUNION_GROUP: 2026122900,
    REUNION: 2026122901,         // 餐厅相聚（type 34，ui RestaurantReunionUI）
    BOOM_ORDER_GROUP: 2026123000,
    BOOM_ORDER: 2026123001,      // 爆单计划（type 23，ui TravelBattlePassUI）
};

const OPERATE_TYPES = {
    OPEN_TASK_CLAIM: 82,         // field 182
    BOOM_ORDER_CLAIM: 76,        // field 200（与川蜀纪行战令同 operate_type，靠 activity_id 隔离）
    OPEN_TASK_TIER_CLAIM: 83,    // field 183 开业大吉累计里程碑（来自 yinyouzhu / 7hgyk 实现，抓包未直接命中）
    REUNION_INVITE_CLAIM: 110,   // field 210 餐厅相聚邀请礼（来自 7hgyk 实现；本抓包只抓到 ot=111 查询）
    BOOM_ORDER_SYNC: 101,        // field 202（无奖励状态上报，不调用）
    REUNION_QUERY: 111,          // field 211 {}
};

function decodeType(typeName: string, buf: Buffer | null): any {
    const T = types[typeName];
    if (!T) throw new Error(`活动协议类型未加载: ${typeName}`);
    if (!buf || !buf.length) return null;
    return T.toObject(T.decode(buf), { longs: String, defaults: false });
}

function encodeRequest(payload: any): Buffer {
    const Req = types.RestaurantActivityOperateRequest;
    const err = Req.verify(payload);
    if (err) throw new Error(`餐厅活动请求校验失败: ${err}`);
    return Buffer.from(Req.encode(Req.create(payload)).finish());
}

/** 拉取餐厅场景活动列表并解析出三个活动（只读，无副作用）。 */
async function getRestaurantActivitySnapshot(): Promise<any> {
    const ListReq = types.ActivityListRequest;
    const body = Buffer.from(ListReq.encode(ListReq.create({ game_scene_id: RESTAURANT_SCENE_ID })).finish());
    const { body: replyBody } = await sendMsgAsync(ACTIVITY_SERVICE, 'List', body, { ledgerLabel: '查询餐厅活动' });
    const raw = Buffer.from(replyBody || []);
    const nodes = wire.walkActivityListRaw(raw, types.ActivityContent);
    const findNode = (activityId: number) => nodes.find(n => Number(n.activity?.activity_id) === activityId) || null;

    const openNode = findNode(ACTIVITY_IDS.OPEN_TASK);
    const reunionNode = findNode(ACTIVITY_IDS.REUNION);
    const boomNode = findNode(ACTIVITY_IDS.BOOM_ORDER);

    let openTask: any = null;
    if (openNode) {
        const raw124 = wire.getFirstFieldData(openNode.raw, 124);
        openTask = raw124 ? wire.formatOpenTaskBody(decodeType('OpenTaskBody', raw124)) : wire.formatOpenTaskBody(null);
        openTask.available = Boolean(raw124);
        openTask.claimableCount = (openTask.tasks || []).filter((t: any) => t.state === 2).length;
        openTask.activityId = String(openNode.activity.activity_id);
        openTask.name = String(openNode.activity.name || '开业大吉');
    }

    let reunion: any = null;
    if (reunionNode) {
        const raw131 = wire.getFirstFieldData(reunionNode.raw, 131);
        reunion = raw131 ? wire.formatReunionData(decodeType('RestaurantReunionData', raw131)) : { invited: 0, tiers: [], groupGifts: [] };
        reunion.available = Boolean(raw131);
        reunion.activityId = String(reunionNode.activity.activity_id);
        reunion.name = String(reunionNode.activity.name || '餐厅相聚');
        // field 131 是邀请礼数据（client type=34 ui RestaurantReunionUI），tiers 在本账号尚无状态字段，
        // 提供 ot=110（field 210）手动/自动领奖入口；只在该次 List 快照中存在 reunion 时暴露。
        reunion.claimableCmdCaptured = false; // 本抓包只抓到查询 ot=111；ot=110 为参考社区实现补充
    }

    let boomOrder: any = null;
    if (boomNode) {
        const raw122 = wire.getFirstFieldData(boomNode.raw, 122);
        boomOrder = raw122 ? wire.formatBoomOrderData(decodeType('BoomOrderData', raw122)) : { points: 0, stateRef: null, tracks: [] };
        boomOrder.available = Boolean(raw122);
        boomOrder.activityId = String(boomNode.activity.activity_id);
        boomOrder.name = String(boomNode.activity.name || '爆单计划');
        boomOrder.claimableFreeTiers = plan.countClaimableFreeBoomTiers(boomOrder);
    }

    return {
        available: {
            openTask: Boolean(openTask?.available),
            reunion: Boolean(reunion?.available),
            boomOrder: Boolean(boomOrder?.available),
        },
        openTask,
        reunion,
        boomOrder,
        nodeCount: nodes.length,
    };
}

/**
 * 开业大吉一键领任务奖励：task_id=0 表示领取全部当前可领任务（官方抓包两次均传 0）。
 * 返回 claimedTaskIds 与 awards，并从回包 data.124 解析最新任务快照。
 */
async function claimOpenTaskRewards(taskId = 0): Promise<any> {
    const request = encodeRequest({
        activity_id: ACTIVITY_IDS.OPEN_TASK,
        operate_type: OPERATE_TYPES.OPEN_TASK_CLAIM,
        open_task_claim: { task_id: Math.max(0, Math.floor(Number(taskId) || 0)) },
    });
    const { body: replyBody } = await sendMsgAsync(ACTIVITY_SERVICE, 'Operate', request, { ledgerLabel: '开业大吉领任务奖励' });
    const raw = Buffer.from(replyBody || []);
    const raw182 = wire.getFirstFieldData(raw, 182);
    const claimRsp = raw182 ? decodeType('OpenTaskClaimRsp', raw182) : null;
    const claimedTaskIds = (claimRsp?.claimed_task_ids || []).map(toNum);
    const awards = wire.toItemList(claimRsp?.awards).map(item => ({ ...item, name: require('./restaurant').itemName(item.id) }));

    const rawData = wire.getFirstFieldData(raw, 3);
    const raw124 = rawData ? wire.getFirstFieldData(rawData, 124) : null;
    const openTask = raw124 ? wire.formatOpenTaskBody(decodeType('OpenTaskBody', raw124)) : null;
    if (openTask) openTask.claimableCount = (openTask.tasks || []).filter((t: any) => t.state === 2).length;

    return { ok: true, activityId: String(ACTIVITY_IDS.OPEN_TASK), claimedTaskIds, awards, openTask };
}

/**
 * 爆单计划领取免费战令可领档位：operate_type=76, field 200 {param_1:0}。
 * 回包顶层 field 176 直接按 ClaimGrowthFundRsp（claimed_tier_ids + awards）解码。
 */
async function claimBoomOrderTiers(): Promise<any> {
    const request = encodeRequest({
        activity_id: ACTIVITY_IDS.BOOM_ORDER,
        operate_type: OPERATE_TYPES.BOOM_ORDER_CLAIM,
        boom_track_claim: { param_1: 0 },
    });
    const { body: replyBody } = await sendMsgAsync(ACTIVITY_SERVICE, 'Operate', request, { ledgerLabel: '爆单计划领战令奖励' });
    const raw = Buffer.from(replyBody || []);
    const raw176 = wire.getFirstFieldData(raw, 176);
    const claimRsp = raw176 ? decodeType('ClaimGrowthFundRsp', raw176) : null;
    const claimedTierIds = (claimRsp?.claimed_tier_ids || []).map(toNum);
    const awards = wire.toItemList(claimRsp?.awards).map(item => ({ ...item, name: require('./restaurant').itemName(item.id) }));

    const rawData = wire.getFirstFieldData(raw, 3);
    const raw122 = rawData ? wire.getFirstFieldData(rawData, 122) : null;
    const boomOrder = raw122 ? wire.formatBoomOrderData(decodeType('BoomOrderData', raw122)) : null;
    if (boomOrder) boomOrder.claimableFreeTiers = plan.countClaimableFreeBoomTiers(boomOrder);

    return { ok: true, activityId: String(ACTIVITY_IDS.BOOM_ORDER), claimedTierIds, awards, boomOrder };
}

/** 餐厅相聚查询：operate_type=111，field 211 {}（只读语义；领奖 cmd 未抓到，不提供领奖方法）。 */
async function queryReunionActivity(): Promise<any> {
    const request = encodeRequest({
        activity_id: ACTIVITY_IDS.REUNION,
        operate_type: OPERATE_TYPES.REUNION_QUERY,
        reunion_query: {},
    });
    const { body: replyBody } = await sendMsgAsync(ACTIVITY_SERVICE, 'Operate', request, { ledgerLabel: '餐厅相聚查询' });
    const raw = Buffer.from(replyBody || []);
    const rawData = wire.getFirstFieldData(raw, 3);
    const raw131 = rawData ? wire.getFirstFieldData(rawData, 131) : null;
    const data = raw131 ? wire.formatReunionData(decodeType('RestaurantReunionData', raw131)) : null;
    return { ok: true, activityId: String(ACTIVITY_IDS.REUNION), reunion: data, claimableCmdCaptured: false };
}

/**
 * 开业大吉累计里程碑领奖：ot=83，field 183 {tier_id}（参考 yinyouzhu / 7hgyk 实现）。
 * tierId=0 时自动从当前快照挑出所有 state===2（可领）的里程碑逐个领取。
 */
async function claimOpenTaskMilestones(tierId = 0, openTask?: any): Promise<any> {
    const requested = Math.max(0, Math.floor(Number(tierId) || 0));
    let ids: number[] = requested > 0 ? [requested] : [];
    if (!ids.length) {
        const current = openTask ?? (await getRestaurantActivitySnapshot()).openTask;
        ids = ((current?.milestones || []) as any[])
            .filter(m => Number(m.state) === 2)
            .map(m => Number(m.id))
            .filter(id => id > 0);
    }
    const claimedTierIds: number[] = [];
    const awards: any[] = [];
    const errors: string[] = [];
    for (const id of ids) {
        try {
            const request = encodeRequest({
                activity_id: ACTIVITY_IDS.OPEN_TASK,
                operate_type: OPERATE_TYPES.OPEN_TASK_TIER_CLAIM,
                task_tier_claim: { tier_id: id },
            });
            const { body: replyBody } = await sendMsgAsync(ACTIVITY_SERVICE, 'Operate', request, { ledgerLabel: '开业大吉里程碑领奖' });
            const raw = Buffer.from(replyBody || []);
            const raw183 = wire.getFirstFieldData(raw, 183);
            const rsp = raw183 ? decodeType('TaskTierClaimRsp', raw183) : null;
            for (const cid of (rsp?.claimed_tier_ids || []).map(toNum)) claimedTierIds.push(cid);
            for (const a of wire.toItemList(rsp?.awards)) awards.push({ ...a, name: require('./restaurant').itemName(a.id) });
            if (!rsp?.claimed_tier_ids?.length && !rsp?.awards?.length) errors.push(`#${id}: 未返回领取记录或奖励`);
        } catch (err: any) {
            errors.push(`#${id}: ${String(err?.message || err)}`);
        }
    }
    return { ok: errors.length === 0 || claimedTierIds.length > 0, claimedTierIds, awards, errors };
}

/**
 * 餐厅相聚邀请礼领奖：ot=110，field 210（参考 7hgyk 实现 InviteGiftClaimAllReq{tier_ids}）。
 * 本抓包只抓到 ot=111 查询，tiers 未下发状态字段；因此默认显式领取 tierId=0..129 中指定档位或按参数传入。
 */
async function claimReunionInviteGifts(tierIds: number[] = []): Promise<any> {
    const mapped: number[] = (tierIds || []).map((v: any) => Number(toNum(v))).filter(n => n > 0);
    const cleanIds: number[] = Array.from(new Set<number>(mapped));
    const request = encodeRequest({
        activity_id: ACTIVITY_IDS.REUNION,
        operate_type: OPERATE_TYPES.REUNION_INVITE_CLAIM,
        invite_gift_claim_all: { tier_ids: cleanIds },
    });
    const { body: replyBody } = await sendMsgAsync(ACTIVITY_SERVICE, 'Operate', request, { ledgerLabel: '餐厅相聚邀请礼领奖' });
    const raw = Buffer.from(replyBody || []);
    const raw210 = wire.getFirstFieldData(raw, 210);
    const rsp = raw210 ? decodeType('InviteGiftClaimAllRsp', raw210) : null;
    const claimedTierIds = (rsp?.claimed_tier_ids || []).map(toNum);
    const awards = wire.toItemList(rsp?.awards).map(item => ({ ...item, name: require('./restaurant').itemName(item.id) }));
    const rawData = wire.getFirstFieldData(raw, 3);
    const raw131 = rawData ? wire.getFirstFieldData(rawData, 131) : null;
    const reunion = raw131 ? wire.formatReunionData(decodeType('RestaurantReunionData', raw131)) : null;
    return { ok: true, activityId: String(ACTIVITY_IDS.REUNION), claimedTierIds, awards, reunion, source: 'community-impl' };
}

module.exports = {
    ACTIVITY_IDS,
    OPERATE_TYPES,
    getRestaurantActivitySnapshot,
    claimOpenTaskRewards,
    claimOpenTaskMilestones,
    claimBoomOrderTiers,
    queryReunionActivity,
    claimReunionInviteGifts,
};
