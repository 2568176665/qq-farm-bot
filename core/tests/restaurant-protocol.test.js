const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

const hex = (value) => Buffer.from(String(value || ''), 'hex');

test('ProcessOrders 现场回包：区分餐桌实例与客流计数，按服务端时间结算', async () => {
    const { processOrdersReply } = await loadRestaurantTypes();
    const { toActiveOrderDto } = require('../dist/services/restaurant-wire');
    // 001233 和 001237 的订单字段，省略库存与同步信息。
    const created = processOrdersReply.decode(hex('0a1f08d73b10b10118a3937420fcfe73288efb8f94ad3430b6be9194ad3438be01'));
    const order = toActiveOrderDto(created.created_order);
    assert.deepEqual([order.tableInstanceId, order.countParam, order.endMs - order.startMs], [177, 190, 25000]);
    const [paid] = processOrdersReply.decode(hex('1a1408d33b10be0118a3937420be0228e40130fcfe73')).settled;
    assert.deepEqual([paid.order_id, paid.gold_gain, paid.exp_gain], [7635, 318, 228]);
});

/**
 * 餐厅玩法（1.19.0.2_20261228）协议与自动化决策回归。
 *
 * 字节取自官方客户端实机协议监听抓包 session-1798437769638，并经 TSDK 解密：
 *   ProcessOrders 模式 A 请求 0a05088c011003120018d9a685daab34
 *   RestockDish 一键全补请求 1200
 *   HireStaff 请求 0a080801180120023012
 *   ItemService.CannelNew 请求 08a9f104（单值 varint item_id=80041，不是嵌套 Item）
 *   ShareService.ClaimShareReward 请求 08cc01（share_id=204）
 *   InteractService.GetInteractInfo 请求 0801；回包 080110feefb2d9061801
 *
 * 餐厅活动数据（ActivityData.124 等）不走固定字段号声明，而是经 raw wire 提取后再
 * decode 独立 message；这里只验证这些独立 message 的编解码与自动化纯函数。
 */
async function loadRestaurantTypes() {
    const root = new protobuf.Root();
    await root.load([
        path.join(__dirname, '../src/proto/corepb.proto'),
        path.join(__dirname, '../src/proto/restaurantpb.proto'),
    ], { keepCase: true });
    return {
        processOrdersRequest: root.lookupType('gamepb.restaurantpb.ProcessOrdersRequest'),
        processOrdersReply: root.lookupType('gamepb.restaurantpb.ProcessOrdersReply'),
        settled: root.lookupType('gamepb.restaurantpb.SettledOrderResult'),
        restockRequest: root.lookupType('gamepb.restaurantpb.RestockDishRequest'),
        hireRequest: root.lookupType('gamepb.restaurantpb.HireStaffRequest'),
        trialRequest: root.lookupType('gamepb.restaurantpb.TrialRecipeRequest'),
        activeOrder: root.lookupType('gamepb.restaurantpb.ActiveOrder'),
    };
}

async function loadOtherTypes() {
    const root = new protobuf.Root();
    await root.load([
        path.join(__dirname, '../src/proto/corepb.proto'),
        path.join(__dirname, '../src/proto/itempb.proto'),
        path.join(__dirname, '../src/proto/sharepb.proto'),
        path.join(__dirname, '../src/proto/interactpb.proto'),
        path.join(__dirname, '../src/proto/restaurant-activities.proto'),
    ], { keepCase: true });
    return {
        cannelRequest: root.lookupType('gamepb.itempb.CannelNewRequest'),
        claimShareRequest: root.lookupType('gamepb.sharepb.ClaimShareRewardRequest'),
        interactRequest: root.lookupType('gamepb.interactpb.GetInteractInfoRequest'),
        interactReply: root.lookupType('gamepb.interactpb.GetInteractInfoReply'),
        openTaskClaimReq: root.lookupType('gamepb.activitypb.OpenTaskClaimReq'),
        operateRequest: root.lookupType('gamepb.activitypb.RestaurantActivityOperateRequest'),
        openTaskRsp: root.lookupType('gamepb.activitypb.OpenTaskClaimRsp'),
        boomTrackClaimReq: root.lookupType('gamepb.activitypb.BoomOrderTrackClaimReq'),
        reunionQueryReq: root.lookupType('gamepb.activitypb.ReunionQueryReq'),
    };
}

test('ProcessOrders 模式 A 请求抓包 hex 逐字段可解', async () => {
    const types = await loadRestaurantTypes();
    const req = types.processOrdersRequest.decode(hex('0a05088c011003120018d9a685daab34'));
    assert.equal(Number(req.create.table_instance_id), 140);
    assert.equal(Number(req.create.count_param), 3);
    assert.equal(req.order_ids.length, 0);
    assert.ok(Number(req.client_ts_ms) > 0);
    // 抓包请求里官方客户端显式写了空 order_ids（12 00）；protobufjs 对空 repeated 会省略，
    // 语义等价，decode 后均为空列表。
    assert.equal(req.order_ids.length, 0);
    const encoded = types.processOrdersRequest.encode(types.processOrdersRequest.create({
        create: { table_instance_id: 140, count_param: 3 },
        client_ts_ms: req.client_ts_ms,
    })).finish();
    assert.equal(encoded.toString('hex'), '0a05088c01100318d9a685daab34');
    assert.deepEqual(types.processOrdersRequest.decode(encoded).order_ids, []);
});

test('ProcessOrders 模式 B 结算回包 settled 解码为金币/经验增加', async () => {
    const types = await loadRestaurantTypes();
    const settledBytes = types.settled.encode(types.settled.create({
        order_id: 1,
        table_instance_id: 140,
        main_recipe_id: 1903001,
        gold_gain: 10,
        exp_gain: 100,
    })).finish();
    // ProcessOrdersReply field 3（tag 0x1a, len）包一条 settled
    const replyBytes = Buffer.concat([hex('1a'), Buffer.from([settledBytes.length]), settledBytes]);
    const reply = types.processOrdersReply.decode(replyBytes);
    assert.equal(reply.settled.length, 1);
    const s = reply.settled[0];
    assert.equal(Number(s.order_id), 1);
    assert.equal(Number(s.table_instance_id), 140);
    assert.equal(Number(s.main_recipe_id), 1903001);
    assert.equal(Number(s.gold_gain), 10);
    assert.equal(Number(s.exp_gain), 100);
});

test('RestockDish 一键全补是空 restock_all 子消息，线格式 12 00', async () => {
    const types = await loadRestaurantTypes();
    const bytes = types.restockRequest.encode(types.restockRequest.create({
        restock_all: {},
    })).finish();
    assert.equal(bytes.toString('hex'), '1200');
    const decoded = types.restockRequest.decode(hex('1200'));
    assert.ok(decoded.restock_all);
    assert.equal(decoded.one, null);
});

test('HireStaff 请求抓包 hex = param{1,1,2,18}', async () => {
    const types = await loadRestaurantTypes();
    const req = types.hireRequest.decode(hex('0a080801180120023012'));
    assert.equal(Number(req.param.field_1), 1);
    assert.equal(Number(req.param.hire_option_id), 1);
    assert.equal(Number(req.param.post_type), 2);
    assert.equal(Number(req.param.candidate_id), 18);
});

test('TrialRecipe 材料列表 packed varint，2 个材料', async () => {
    const types = await loadRestaurantTypes();
    const bytes = types.trialRequest.encode(types.trialRequest.create({
        recipe_id: 1903001,
        material_item_ids: [40099, 40065],
    })).finish();
    const decoded = types.trialRequest.decode(bytes);
    assert.equal(Number(decoded.recipe_id), 1903001);
    assert.deepEqual(decoded.material_item_ids.map(Number), [40099, 40065]);
});

test('CannelNew 请求 08a9f104 是单值 varint item_id=80041（不是嵌套 Item）', async () => {
    const types = await loadOtherTypes();
    const req = types.cannelRequest.decode(hex('08a9f104'));
    assert.deepEqual(req.item_ids.map(Number), [80041]);
    const encoded = types.cannelRequest.encode(types.cannelRequest.create({ item_ids: [80041] })).finish();
    assert.equal(encoded.toString('hex'), '08a9f104');
});

test('ClaimShareReward 抓包请求 08cc01 = share_id 204（旧 proto 误为 bool/嵌套 Item）', async () => {
    const types = await loadOtherTypes();
    const req = types.claimShareRequest.decode(hex('08cc01'));
    assert.equal(Number(req.share_id), 204);
    const encoded = types.claimShareRequest.encode(types.claimShareRequest.create({ share_id: 204 })).finish();
    assert.equal(encoded.toString('hex'), '08cc01');
});

test('GetInteractInfo 抓包请求/回包为顶层标量字段，不再误把标量当 repeated InteractInfo', async () => {
    const types = await loadOtherTypes();
    const req = types.interactRequest.decode(hex('0801'));
    assert.equal(Number(req.field_1), 1);
    const req3 = types.interactRequest.decode(hex('0803'));
    assert.equal(Number(req3.field_1), 3);
    const reply = types.interactReply.decode(hex('080110feefb2d9061801'));
    assert.equal(Number(reply.field_1), 1);
    assert.equal(Number(reply.field_2), 1798092798);
    assert.equal(Number(reply.field_3), 1);
});

test('餐厅活动 Operate 请求字段号：开业大吉 182 / 爆单 200 / 餐厅相聚 211', async () => {
    const types = await loadOtherTypes();
    const openTask = types.operateRequest.encode(types.operateRequest.create({
        activity_id: 2026122801,
        operate_type: 82,
        open_task_claim: {},
    })).finish();
    const decodedOpen = types.operateRequest.decode(openTask);
    assert.equal(Number(decodedOpen.activity_id), 2026122801);
    assert.equal(Number(decodedOpen.operate_type), 82);
    assert.ok(decodedOpen.open_task_claim);
    assert.equal(Number(decodedOpen.open_task_claim.task_id), 0);
    // field 182 tag = (182 << 3) | 2 = 1458 -> varint b2 0b，后面 len 00 -> b20b00
    assert.ok(openTask.toString('hex').endsWith('b20b00'));

    const boom = types.operateRequest.encode(types.operateRequest.create({
        activity_id: 2026123001,
        operate_type: 76,
        boom_track_claim: { param_1: 0 },
    })).finish();
    // field 200 tag = 1602 -> varint c2 0c
    assert.ok(boom.toString('hex').includes('c20c'));
    const decodedBoom = types.operateRequest.decode(boom);
    assert.equal(Number(decodedBoom.boom_track_claim.param_1), 0);

    const reunion = types.operateRequest.encode(types.operateRequest.create({
        activity_id: 2026122901,
        operate_type: 111,
        reunion_query: {},
    })).finish();
    // field 211 tag = 1690 -> varint 9a 0d
    assert.ok(reunion.toString('hex').includes('9a0d'));
    const decodedReunion = types.operateRequest.decode(reunion);
    assert.ok(decodedReunion.reunion_query);
});

test('开业里程碑实包一次领取两档', async () => {
    const { operateRequest } = await loadOtherTypes();
    const body = operateRequest.encode({ activity_id: 2026122801, operate_type: 83, task_tier_claim: { tier_id: 0 } }).finish();
    assert.equal(Buffer.from(body).toString('hex'), '08b1dc90c6071053ba0b020800');
    const response = operateRequest.root.lookupType('gamepb.activitypb.TaskTierClaimRsp')
        .decode(hex('0a020607120708added008100112090895a88eb5a0051001'));
    assert.deepEqual(response.claimed_tier_ids.map(Number), [6, 7]);
    assert.equal(response.awards.length, 2);
});

test('社区参考实现补充消息编解码：ot=83 里程碑(183) 与 ot=110 邀请礼(210)', async () => {
    const types = await loadOtherTypes();
    const reqMilestone = types.operateRequest.encode(types.operateRequest.create({
        activity_id: 2026122801,
        operate_type: 83,
        task_tier_claim: { tier_id: 3 },
    })).finish();
    const decodedM = types.operateRequest.decode(reqMilestone);
    assert.equal(Number(decodedM.operate_type), 83);
    assert.equal(Number(decodedM.task_tier_claim.tier_id), 3);

    const reqInvite = types.operateRequest.encode(types.operateRequest.create({
        activity_id: 2026122901,
        operate_type: 110,
        invite_gift_claim_all: { tier_ids: [101, 102] },
    })).finish();
    const decodedI = types.operateRequest.decode(reqInvite);
    assert.equal(Number(decodedI.operate_type), 110);
    assert.deepEqual(decodedI.invite_gift_claim_all.tier_ids.map(Number), [101, 102]);
});

test('官方静态配置表 RSTRestaurantLevel / RSTRestaurantDish 与试菜抓包证据交叉一致', () => {
    const fs = require('node:fs');
    const dishes = JSON.parse(fs.readFileSync(path.join(__dirname, '../src/gameConfig/RSTRestaurantDish.json'), 'utf8'));
    const levels = JSON.parse(fs.readFileSync(path.join(__dirname, '../src/gameConfig/RSTRestaurantLevel.json'), 'utf8'));
    const byId = new Map(dishes.map(d => [Number(d.dish_id), d]));

    // 抓包试菜：1903002 用 [40099, 40065] 一次匹配成功，研究成本 1034x500，全部来自候选食材列表
    const d1903002 = byId.get(1903002);
    assert.equal(d1903002.name, '白灼油菜');
    const cands2 = String(d1903002.candidate_ingredients).split(';');
    assert.ok(cands2.includes('40099') && cands2.includes('40065'));
    assert.equal(d1903002.research_cost, '1034:500');

    // 1903003 试菜成功组合（抓包 seq 4/8 之一）为 [1999014, 40096]（试菜序号第 4 次 f1=3,f2=1），研究成本 1034x2200
    const d1903003 = byId.get(1903003);
    const cands3 = String(d1903003.candidate_ingredients).split(';');
    for (const id of [1999028, 1999027, 1999026, 40096, 1999029, 1999014]) assert.ok(cands3.includes(String(id)));
    assert.equal(d1903003.research_cost, '1034:2200');

    // 1903004 匹配成功组合 [40071, 40050]，研究成本 1034x3400
    const d1903004 = byId.get(1903004);
    const cands4 = String(d1903004.candidate_ingredients).split(';');
    for (const id of [40059, 40154, 40071, 40068, 40050]) assert.ok(cands4.includes(String(id)));
    assert.equal(d1903004.research_cost, '1034:3400');

    // 官方升级表 Lv2->3 为 7000、Lv3->4 为 15000、Lv4->5 为 27000（修正抓包内嵌时间估算偏差）
    const lv = (n) => levels.find(l => Number(l.level) === n);
    assert.equal(Number(lv(3).exp), 7000);
    assert.equal(Number(lv(4).exp), 15000);
    assert.equal(Number(lv(5).exp), 27000);
});

test('餐厅自动化纯函数：到期订单、空闲餐桌、补货槽位、免费轨领奖、count_param 单调', () => {
    const plan = require('../dist/services/restaurant-plan');

    // 到期订单：client 时钟比服务端慢 ~8s，容差 10s
    const now = 1000000;
    const due = plan.selectDueOrderIds([
        { orderId: 1, tableInstanceId: 140, mainRecipeId: 1903001, sideRecipeId: 0, startMs: now - 26000, endMs: now - 1000, countParam: 3 },
        { orderId: 2, tableInstanceId: 99, mainRecipeId: 1903001, sideRecipeId: 0, startMs: now, endMs: now + 60000, countParam: 4 },
        { orderId: 1, tableInstanceId: 140, mainRecipeId: 1903001, sideRecipeId: 0, startMs: 0, endMs: now - 1000, countParam: 3 },
    ], now);
    assert.deepEqual(due, [1]);

    // 空闲餐桌必须是 item_id=18010001 且未被进行中订单占用
    const idle = plan.selectIdleTableInstanceIds([
        { instanceId: 140, itemId: 18010001 },
        { instanceId: 99, itemId: 18010001 },
        { instanceId: 177, itemId: 18020001 },
        { instanceId: 178, itemId: 18010001 },
    ], [{ orderId: 2, tableInstanceId: 99, mainRecipeId: 1903001, sideRecipeId: 0, startMs: 0, endMs: 0, countParam: 1 }]);
    assert.deepEqual(idle, [140, 178]);

    // 补货只针对上架且库存低于阈值的槽位
    const restockCandidates = [
        { slotId: 1, kind: 1, recipeId: 1903001, stock: 5, maxStock: 500 },
        { slotId: 2, kind: 1, recipeId: 1903002, stock: 490, maxStock: 500 },
        { slotId: 3, kind: 1, recipeId: 1903003, stock: 100, maxStock: 500 },
        { slotId: 4, kind: 2, recipeId: 0, stock: 0, maxStock: 300 },
    ];
    const slots = plan.findSlotsNeedingRestock(restockCandidates, 20);
    assert.deepEqual(slots.map(s => s.slotId), [1, 3]);
    assert.deepEqual(plan.findSlotsNeedingRestock(restockCandidates, 0).map(s => s.slotId), [1, 2, 3], '阈值 0 = 不满就补');
    assert.deepEqual(plan.findSlotsNeedingRestock(restockCandidates, 30).map(s => s.slotId), [1, 3], '库存 <= 30% 才补');
    assert.equal(plan.normalizeRestockThresholdPercent('bad'), 20);
    assert.equal(plan.normalizeRestockThresholdPercent(120), 99);

    // 未解锁进阶轨即使 state=2 也不计入；只统计免费轨 track_id=1
    const claimable = plan.countClaimableFreeBoomTiers({
        tracks: [
            { trackId: 1, unlocked: true, tiers: [{ state: 2 }, { state: 2 }, { state: 3 }] },
            { trackId: 2, unlocked: false, tiers: [{ state: 2 }, { state: 2 }] },
        ],
    });
    assert.equal(claimable, 2);

    // count_param 取当前最大值 +2，不放大
    assert.equal(plan.nextOrderCountParam([
        { countParam: 3 }, { countParam: 17 }, { countParam: 9 },
    ]), 19);
});
