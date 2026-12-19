const test = require('node:test');
const assert = require('node:assert/strict');

const { createQingMeiActivityService } = require('../dist/services/activity-center/qingmei');

function createHarness(overrides = {}) {
    const purchases = [];
    const req = () => ({ create: v => v, encode: m => ({ finish: () => Buffer.from(JSON.stringify(m)) }) });
    const types = {
        QueryActivityRequest: req(),
        GetGroupRequest: req(),
        ClaimQingMeiDailySeedRequest: req(),
        StartQingMeiBrewRequest: req(),
        ContinueQingMeiBrewRequest: req(),
        SettleQingMeiBrewRequest: req(),
        GetGroupReply: { decode: () => ({ group: { children: [{ activity: { activity_id: '2026121701' }, qingmei_daily_seed: { claimed: false } }] } }) },
        ActivityOperateReply: {
            decode: () => ({
                data: {
                    activity: { activity_id: '2026121702' },
                    qingmei_brew: { base_gold: '100', base_price: '10000', quote_prices: ['11000'], max_rounds: '3' },
                },
            }),
        },
    };
    const mutantEffects = {
        1: { name: '暗化', actions: '3:2' },
        2: { name: '湿润', actions: '2:2' },
        3: { name: '冰冻', actions: '3:3' },
    };
    const service = createQingMeiActivityService({
        types,
        sendMsgAsync: async () => ({ body: Buffer.from('{}') }),
        GatewayError: Error,
        getBag: async () => ({ items: [{ id: 40017, uid: '1', count: 10, mutant_types: ['1', '2', '3'] }] }),
        getBagItems: r => r.items || [],
        getMutantEffectsByIds: ids => ids.map(id => mutantEffects[id]).filter(Boolean),
        getMutantEffectById: id => mutantEffects[id],
        getActivityWindows: async () => [{ id: '2026121700', beginTime: 1, endTime: 9999999999 }],
        getSystemDateKey: () => '2026-12-19',
        getUserState: () => ({ gid: '1001' }),
        reportActivityShare: async () => {},
        getMallCatalog: async () => ({
            goods: [
                {
                    id: 9901,
                    name: '黑布林点券礼包',
                    rewards: [{ id: 20017, count: 10, name: '黑布林种子' }],
                    price: { id: 1002, name: '点券', count: 50, balance: 200 },
                    limit: { type: 1, bought: 0, max: 1, remaining: 1 },
                    purchasable: true,
                },
            ],
        }),
        purchaseMallProduct: async (...args) => {
            purchases.push(args);
            return { purchase: { goodsId: args[0], count: args[1] } };
        },
        int64String: v => (v == null ? '0' : String(v)),
        int64Number: v => Number(v || 0),
        bytesToText: v => String(v || ''),
        itemDto: item => ({ itemId: String(item?.item_id ?? item?.id ?? 0), count: String(item?.count ?? 0) }),
        textContent: () => ({ title: '', paragraphs: [] }),
        businessError: (code, msg) => Object.assign(new Error(msg), { code }),
        positiveDecimal: v => String(v),
        activityWindowIsActive: () => true,
        serializeMutation: fn => fn(),
        getActivityCenterSnapshot: async () => ({}),
        ...overrides,
    });
    return { service, purchases };
}

test('琼酿官方口径单价仅连乘售价变异(type=3)并按报价倍率估算可卖金豆', async () => {
    const h = createHarness();
    const state = await h.service.getCurrentQingMeiActivity();
    assert.equal(state.ingredients[0].qingMeiUnitGold, 6);
    assert.equal(state.ingredients[0].qingMeiMutantCount, 3);
    assert.equal(state.quoteRate, 1.1);
    assert.equal(state.estimatedBaseGold, 60);
    assert.equal(state.estimatedSellGold, 66);
    assert.equal(state.mallOffers.length, 1);
    assert.equal(state.mallOffers[0].kind, 'coupon');
});

test('琼酿特惠礼包购买走实时报价校验，余额不足拒绝请求', async () => {
    const ok = createHarness();
    const res = await ok.service.purchaseQingMeiMallOffer('coupon');
    assert.equal(ok.purchases.length, 1);
    assert.equal(ok.purchases[0][0], '9901');
    assert.equal(res.offer.kind, 'coupon');

    const poor = createHarness({
        getMallCatalog: async () => ({
            goods: [{
                id: 9901,
                name: '黑布林点券礼包',
                rewards: [{ id: 20017, count: 10 }],
                price: { id: 1002, name: '点券', count: 50, balance: 10 },
                limit: { type: 1, bought: 0, max: 1, remaining: 1 },
                purchasable: true,
            }],
        }),
    });
    await assert.rejects(() => poor.service.purchaseQingMeiMallOffer('coupon'), err => err.code === 'QINGMEI_MALL_INSUFFICIENT_BALANCE');
    assert.equal(poor.purchases.length, 0);
});
