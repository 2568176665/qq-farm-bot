const test = require('node:test');
const assert = require('node:assert/strict');

function mock(path, exports) {
    const id = require.resolve(path);
    require.cache[id] = { id, filename: id, loaded: true, exports };
}

const calls = [];
const replies = {};
const codec = { verify: () => null, create: x => x, encode: x => ({ finish: () => Buffer.from(JSON.stringify(x)) }), decode: x => JSON.parse(x) };
mock('../dist/utils/proto', { types: new Proxy({}, { get: () => codec }) });
mock('../dist/utils/network', { sendMsgAsync: async (_, method, body) => {
    calls.push([method, JSON.parse(body)]);
    return { body: Buffer.from(JSON.stringify(replies[method] || {})) };
} });
const restaurant = require('../dist/services/restaurant');

test('建单同时返回的结算收益和待到期订单均保留', async () => {
    replies.GetRestaurant = { data: { base: {}, layout: { furnitures: [{ instance_id: 3, item_id: 18010001 }] } } };
    replies.ProcessOrders = { created_order: { order_id: 8, end_ms: 12345 }, settled: [{ order_id: 7, gold_gain: 12, exp_gain: 5 }] };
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
    mock('../dist/services/restaurant-activity', { queryReunionActivity: async () => ({ reunion: { invited: 0, tiers: [{ tierId: 1, threshold: 1 }] } }) });
    const result = await require('../dist/services/restaurant-auto').checkRestaurantTick({ restaurant_auto_reunion_invite_claim: true });
    assert.deepEqual(result.errors, []);
});

test('最近自动经营保留本轮结果，未开业时覆盖旧结果', async () => {
    const auto = require('../dist/services/restaurant-auto');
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
