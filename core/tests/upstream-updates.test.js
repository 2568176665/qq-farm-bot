const assert = require('node:assert/strict');
const test = require('node:test');
require('tsx/cjs');
const stats = require('../src/services/stats.ts');
const mystery = require('../src/services/mystery-shop-auto.ts');
const proto = require('../src/utils/proto.ts');

test('护主犬礼包按领取数量记录', () => {
    const before = stats.getStats({}, {}, false, {}).operations.guardGift;
    stats.recordOperation('guardGift', 3);
    assert.equal(stats.getStats({}, {}, false, {}).operations.guardGift, before + 3);
});

test('已购买的神秘商人商品不会再次自动下单', () => {
    const result = mystery.decideMysteryShopTick({
        active: true, activeTime: 1000,
        npc: { id: 7, bought: true, reward: { id: 1, count: 1 }, price: { id: 1001, count: 1, balance: 100 } },
    }, { mystery_shop_auto_buy: true, mystery_shop_allow_gold: true }, mystery.createMysteryShopAutoState());
    assert.equal(result.shouldBuy, false);
    assert.equal(result.skipBuyReason, 'purchase_pending');
});

test('神秘商人购买回包保留购买状态与奖励', async () => {
    await proto.loadProto();
    const type = proto.types.MysteryShopBuyReply;
    const reply = type.decode(type.encode({ items: [{ id: 123, count: 2 }], npc: { npc_id: 7, is_bought: true } }).finish());
    assert.equal(reply.npc.is_bought, true);
    assert.equal(Number(reply.items[0].count), 2);
});

test('牧场巡查让路时推迟下次巡查，较短退避不会提前调度', () => {
    const transportPath = require.resolve('../src/services/ranch/transport.ts');
    const storePath = require.resolve('../src/models/store/index.ts');
    const originalTransport = require.cache[transportPath];
    const originalStore = require.cache[storePath];
    require.cache[transportPath] = { id: transportPath, filename: transportPath, loaded: true, exports: { isUnlocked: () => true } };
    require.cache[storePath] = { id: storePath, filename: storePath, loaded: true, exports: { getAutomation: () => ({ ranch_activate_shed: true }) } };
    try {
        const ranch = require('../src/services/ranch/automation.ts');
        ranch.resetSchedule();
        const start = Date.now();
        ranch.deferPatrol(30000);
        const first = ranch.getRoutineState().nextCheckAt;
        ranch.deferPatrol(1000);
        assert.ok(first >= start + 30000);
        assert.equal(ranch.getRoutineState().nextCheckAt, first);
    } finally {
        if (originalTransport) require.cache[transportPath] = originalTransport; else delete require.cache[transportPath];
        if (originalStore) require.cache[storePath] = originalStore; else delete require.cache[storePath];
    }
});
