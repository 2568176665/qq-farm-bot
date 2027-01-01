const test = require('node:test');
const assert = require('node:assert/strict');

function mock(path, exports) {
    const id = require.resolve(path);
    require.cache[id] = { id, filename: id, loaded: true, exports };
}

const calls = [];
const replies = {};
const codec = { verify: () => null, create: x => x, encode: x => ({ finish: () => Buffer.from(JSON.stringify(x)) }), decode: x => JSON.parse(x) };
mock('../src/utils/proto', { types: new Proxy({}, { get: () => codec }) });
mock('../src/utils/network', { sendMsgAsync: async (_, method, body) => {
    calls.push([method, JSON.parse(body)]);
    return { body: Buffer.from(JSON.stringify(replies[method] || {})) };
} });
const restaurant = require('../src/services/restaurant');

test('建单同时返回的结算收益和待到期订单均保留', async () => {
    replies.GetRestaurant = { data: { base: {}, layout: { furnitures: [{ instance_id: 3, item_id: 18010001 }] } } };
    replies.ProcessOrders = { created_order: { order_id: 8, table_instance_id: 3, end_ms: 12345 }, settled: [{ order_id: 7, gold_gain: 12, exp_gain: 5 }] };
    const summary = await restaurant.runRestaurantBusinessCycle({ restock: false, cleanSelf: false, intervalMs: 0 });
    assert.deepEqual([summary.settledCount, summary.settledGold, summary.settledExp], [1, 12, 5]);
    assert.deepEqual(summary.pendingOrders.map(o => o.orderId), [8]);
});

test('按静态类型上架主餐，跳过无容量槽位和配餐槽', async () => {
    replies.GetRestaurant = { data: { base: {}, slots: { main_slots: [{ slot_id: 1, kind: 1 }, { slot_id: 2, kind: 1, max_stock: 40 }], side_slots: [{ slot_id: 4, kind: 2, max_stock: 40 }] } } };
    replies.GetAllRecipeProgress = { recipes: [{ progress: { recipe_id: 1901001, status: 2 } }] };
    const result = await restaurant.autoReplaceBetterDishes();
    assert.deepEqual(result.replaced, [{ slotId: 2, from: 0, to: 1901001 }]);
    assert.equal(calls.filter(([method]) => method === 'ReplaceDish').length, 1);
});

test('未达到邀请档位不领取', async () => {
    mock('../src/services/restaurant-activity', { queryReunionActivity: async () => ({ reunion: { invited: 0, tiers: [{ tierId: 1, threshold: 1 }] } }) });
    const result = await require('../src/services/restaurant-auto').checkRestaurantTick({ restaurant_auto_reunion_invite_claim: true });
    assert.deepEqual(result.errors, []);
});

test('最近自动经营保留本轮结果，未开业时覆盖旧结果', async () => {
    const auto = require('../src/services/restaurant-auto');
    replies.GetRestaurant = { data: { base: {} } };
    const { run } = await auto.checkRestaurantTick({ restaurant_auto_restock: true });
    const settlement = { settledCount: 4, goldGain: 266, expGain: 556, errors: [] };
    auto.recordDueSettlement(run, settlement);
    const due = auto.getLastRestaurantRun().dueSettlement;
    assert.deepEqual([due.count, due.gold, due.exp, due.errors], [4, 266, 556, 0]);
    assert.equal(auto.getLastRestaurantRun().restock, '库存充足，无需补货');
    assert.equal(auto.getLastRestaurantRun().created, 0);
    replies.GetRestaurant = {};
    await auto.checkRestaurantTick({});
    assert.equal(auto.getLastRestaurantRun().reason, '尚未创建餐厅');
    assert.equal(auto.getLastRestaurantRun().created, undefined);
    auto.recordDueSettlement(run, settlement);
    assert.equal(auto.getLastRestaurantRun().dueSettlement, undefined);
});

test('开业领奖失败仍领取爆单，空回包不报成功，里程碑复用最新进度', async t => {
    const auto = require('../src/services/restaurant-auto');
    delete require.cache[require.resolve('../src/services/restaurant-activity')];
    const activity = require('../src/services/restaurant-activity');
    t.mock.method(restaurant, 'getRestaurant', async () => ({ base: {} }));
    t.mock.method(restaurant, 'runRestaurantBusinessCycle', async () => ({ ok: true }));
    const openTask = { claimableCount: 1, milestones: [] };
    const updated = { milestones: [{ id: 3, state: 2 }] };
    t.mock.method(activity, 'getRestaurantActivitySnapshot', async () => ({ openTask, boomOrder: { claimableFreeTiers: 1 } }));
    let failed = true;
    t.mock.method(activity, 'claimOpenTaskRewards', async () => {
        if (failed) throw new Error('开业失败');
        return { claimedTaskIds: [2], openTask: updated };
    });
    t.mock.method(activity, 'claimBoomOrderTiers', async () => ({ claimedTierIds: [], awards: [] }));
    const milestones = t.mock.method(activity, 'claimOpenTaskMilestones', async () => ({ errors: [] }));
    const config = { restaurant_auto_enabled: true, restaurant_auto_claim_open_tasks: true,
        restaurant_auto_claim_boom_tiers: true, restaurant_auto_claim_open_milestones: true };
    const first = await auto.checkRestaurantTick(config);
    assert.ok(first.boomOrder);
    assert.equal(first.errors.length, 2);
    assert.equal(milestones.mock.callCount(), 0);
    failed = false;
    await auto.checkRestaurantTick(config);
    assert.equal(milestones.mock.calls[0].arguments[1], updated);
});

test('近一小时经营统计合并延迟结算并移除过期数据', async t => {
    let now = Date.now() + 3600001;
    t.mock.method(Date, 'now', () => now);
    const auto = require('../src/services/restaurant-auto');
    t.mock.method(restaurant, 'getRestaurant', async () => ({ base: {} }));
    t.mock.method(restaurant, 'runRestaurantBusinessCycle', async () => ({
        ok: true, createdOrders: 2, createAttempts: 3, settledCount: 1, settledGold: 15, restockCost: 8,
    }));
    const { run } = await auto.checkRestaurantTick({});
    now += 1000;
    auto.recordDueSettlement(run, { settledCount: 2, goldGain: 35 });
    assert.deepEqual(auto.recentBusiness(), { attempts: 3, created: 2, settled: 3, gold: 50, restock: 8 });
    now += 3599000;
    assert.equal(auto.recentBusiness().gold, 35);
    now += 1000;
    assert.equal(auto.recentBusiness().gold, 0);
});
