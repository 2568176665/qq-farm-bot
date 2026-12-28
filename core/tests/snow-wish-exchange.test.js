const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

// 雪乡围炉 · 星尘兑换商店（子活动 2026122202，星尘 1055，ExchangeShop operate_type=1）回归锁。
// 运行方式与 snow-wish-actions.test.js 一致：require ../dist/services/snow-wish（先由主代理统一 build），
// 通过 require.cache 注入 proto/network/warehouse/mall/utils mock，隔离真实网络与背包。

const NOW_SEC = 1798600000; // 2026-12-30 落在雪乡活动窗口内
const SHOP_ID = 2026122202;
const WISH_ID = 2026122201;
const STARDUST_ID = 1055;

async function loadTypes() {
    const root = new protobuf.Root();
    await root.load([
        path.join(__dirname, '../src/proto/activitypb.proto'),
        path.join(__dirname, '../src/proto/snow-wish.proto'),
        path.join(__dirname, '../src/proto/autumn-activities.proto'),
        path.join(__dirname, '../src/proto/milk-tea.proto'),
        path.join(__dirname, '../src/proto/pet-diary.proto'),
        path.join(__dirname, '../src/proto/corepb.proto'),
    ], { keepCase: true });
    return {
        root,
        types: {
            GetGroupRequest: root.lookupType('gamepb.activitypb.GetGroupRequest'),
            GetGroupReply: root.lookupType('gamepb.activitypb.GetGroupReply'),
            ExchangeShopRequest: root.lookupType('gamepb.activitypb.ExchangeShopRequest'),
            ActivityOperateReply: root.lookupType('gamepb.activitypb.ActivityOperateReply'),
        },
        ShopGroupReply: root.lookupType('gamepb.activitypb.SnowWishShopGroupReply'),
    };
}

function goodsFixture(overrides = {}) {
    return {
        goods_id: 11,
        item: [{ item_id: 91001, count: 2 }],
        cost: [{ item_id: STARDUST_ID, count: 30 }],
        status: 5, // ShopGoodsInfo 字段 4：限购上限
        owned: 2, // ShopGoodsInfo 字段 5：已购次数
        sort_order: 1,
        name: Buffer.from('雪乡小屋礼包', 'utf8'),
        ...overrides,
    };
}

function groupFixture(goods, overrides = {}) {
    return {
        activity: { activity_id: 2026122200, begin_time: NOW_SEC - 3600, end_time: NOW_SEC + 86400, name: '雪乡围炉' },
        children: [
            {
                activity: { activity_id: WISH_ID, type: 36, begin_time: NOW_SEC - 3600, end_time: NOW_SEC + 86400, name: '雪乡围炉' },
                wish: { total_wish_count: 3, daily_wish_count: 1 },
            },
            {
                activity: { activity_id: SHOP_ID, type: 3, begin_time: NOW_SEC - 3600, end_time: NOW_SEC + 86400, name: '星尘兑换' },
                catalog: { goods },
            },
        ],
        ...overrides,
    };
}

function toNum(value) {
    if (value == null) return 0;
    if (typeof value.toNumber === 'function') return value.toNumber();
    return Number(value) || 0;
}

function harness(options = {}) {
    const { root, types, ShopGroupReply } = options.loaded;
    const group = options.group || groupFixture([
        goodsFixture(),
        goodsFixture({ goods_id: 12, status: 1, owned: 1, sort_order: 2, name: Buffer.from('已兑完商品', 'utf8') }),
        goodsFixture({ goods_id: 13, status: 0, owned: 7, cost: [{ item_id: STARDUST_ID, count: 200 }], sort_order: 3, name: Buffer.from('高价不限购', 'utf8') }),
        goodsFixture({ goods_id: 14, is_hide: true, sort_order: 4, name: Buffer.from('隐藏商品', 'utf8') }),
    ]);
    let bagItems = (options.stardust ?? 100) !== null
        ? [{ id: STARDUST_ID, count: options.stardust ?? 100 }, { id: 1056, count: 25 }]
        : [];
    const operateCalls = [];
    const getGroupCalls = [];
    const logs = [];
    let activeOperate = 0;
    let maxConcurrentOperate = 0;

    const sendMsgAsync = async (_service, method, bytes) => {
        if (method === 'GetGroup') {
            getGroupCalls.push(bytes);
            const payload = ShopGroupReply.encode(ShopGroupReply.create({ group })).finish();
            return { body: payload };
        }
        assert.equal(method, 'Operate');
        const req = types.ExchangeShopRequest.decode(bytes);
        const reqObj = types.ExchangeShopRequest.toObject(req, { longs: String });
        operateCalls.push(reqObj);
        activeOperate++;
        maxConcurrentOperate = Math.max(maxConcurrentOperate, activeOperate);
        try {
            if (options.beforeReply) await options.beforeReply(operateCalls.length);
            if (options.onOperate) {
                const custom = await options.onOperate(reqObj, { bagItems, group });
                if (custom?.throw) throw custom.throw;
                return { body: custom.body };
            }
            const goodsList = group.children[1].catalog.goods;
            const row = goodsList.find(g => String(g.goods_id) === String(reqObj.exchange_shop_operate.goods_id));
            const unitCost = Number(row.cost[0].count);
            const count = Number(reqObj.exchange_shop_operate.count);
            bagItems = bagItems.map(it => it.id === STARDUST_ID ? { ...it, count: it.count - unitCost * count } : it);
            row.owned = Number(row.owned) + count;
            const replyPayload = {
                activity_id: options.replyActivityId ?? SHOP_ID,
                operate_type: options.replyOperateType ?? 1,
                weather_exchange_result: { item: { id: row.item[0].item_id, count: Number(row.item[0].count) * count } },
            };
            const body = types.ActivityOperateReply.encode(types.ActivityOperateReply.create(replyPayload)).finish();
            return { body };
        } finally {
            activeOperate--;
        }
    };

    const mock = (name, exports) => {
        const id = require.resolve(name);
        require.cache[id] = { id, filename: id, loaded: true, exports };
    };
    mock('../dist/utils/proto', { types });
    mock('../dist/utils/utils', { getServerTimeSec: () => NOW_SEC, toNum, log: (...args) => logs.push(args) });
    mock('../dist/utils/network', { sendMsgAsync });
    mock('../dist/services/warehouse', { getBag: async () => ({ item_bag: { items: bagItems } }) });
    mock('../dist/services/mall', { getMallGoodsList: async () => [], purchaseMallGoods: async () => { throw new Error('不应在星尘兑换中调用商城购买'); } });
    mock('../dist/config/gameConfig', {
        getItemById: (id) => ({ 1055: { name: '星尘' }, 1056: { name: '祈愿券' }, 91001: { name: '雪乡小屋' } })[Number(id)] || { name: `物品#${id}` },
        getItemImageById: (id) => `img/${id}.png`,
    });

    const serviceId = require.resolve('../dist/services/snow-wish');
    delete require.cache[serviceId];
    const service = require(serviceId);
    return {
        service,
        types,
        ShopGroupReply,
        root,
        group,
        operateCalls,
        getGroupCalls,
        logs,
        maxConcurrency: () => maxConcurrentOperate,
        bag: () => bagItems,
        setStardust: (count) => { bagItems = [{ id: STARDUST_ID, count }]; },
    };
}

let cachedLoaded = null;
async function createHarness(options = {}) {
    if (!cachedLoaded) cachedLoaded = await loadTypes();
    return harness({ ...options, loaded: cachedLoaded });
}

test('exchange proto messages encode ShopGoodsInfo list and ExchangeShopRequest field 101', async () => {
    const { types, ShopGroupReply } = await loadTypes();
    const T = types.ExchangeShopRequest;
    const hex = Buffer.from(T.encode({ activity_id: SHOP_ID, operate_type: 1, exchange_shop_operate: { goods_id: '12', count: 2 } }).finish()).toString('hex');
    assert.equal(hex, '08dad790c6071001aa0604080c1002');

    const groupBytes = ShopGroupReply.encode(ShopGroupReply.create({ group: groupFixture([goodsFixture()]) })).finish();
    const decoded = ShopGroupReply.decode(groupBytes);
    const goods = decoded.group.children[1].catalog.goods[0];
    assert.equal(goods.item.length, 1);
    assert.equal(goods.cost.length, 1);
    assert.equal(toNum(goods.owned), 2); // int64 已购次数，不被 bool 截断
    assert.equal(toNum(goods.status), 5);
});

test('getSnowWishState exposes stardust balance, rewards, costs and limit progress', async () => {
    const h = await createHarness();
    const state = await h.service.getSnowWishState();
    assert.equal(state.tickets, 25);
    assert.equal(state.active, true);
    assert.ok(state.shop);
    assert.equal(state.shop.activityId, SHOP_ID);
    assert.equal(state.shop.stardustBalance, 100);
    assert.equal(state.shop.stardust.name, '星尘');
    assert.equal(state.shop.goods.length, 3); // is_hide 商品被过滤

    const [first, soldOut, expensive] = state.shop.goods;
    assert.equal(first.goodsId, 11);
    assert.equal(first.name, '雪乡小屋礼包');
    assert.deepEqual(first.items[0], { id: 91001, count: 2, name: '雪乡小屋', image: 'img/91001.png' });
    assert.equal(first.stardustCost, 30);
    assert.equal(first.purchaseLimit, 5);
    assert.equal(first.purchasedCount, 2);
    assert.equal(first.remaining, 3);
    assert.equal(first.limitReached, false);
    assert.equal(first.exchangeable, true);
    assert.equal(first.affordable, true);
    assert.equal(first.canExchange, true);

    assert.equal(soldOut.limitReached, true);
    assert.equal(soldOut.remaining, 0);
    assert.equal(soldOut.canExchange, false);

    assert.equal(expensive.stardustCost, 200);
    assert.equal(expensive.remaining, null); // 不限购
    assert.equal(expensive.affordable, false);
    assert.equal(expensive.canExchange, false);
    assert.match(expensive.reason, /不足/);
});

test('manual exchange sends ExchangeShop operate_type=1 field 101, verifies reply and refreshes state', async () => {
    const h = await createHarness();
    const result = await h.service.operateSnowWishActivity('exchange', { goodsId: 11, count: 2 });

    assert.equal(h.operateCalls.length, 1);
    const req = h.operateCalls[0];
    assert.equal(String(req.activity_id), String(SHOP_ID));
    assert.equal(Number(req.operate_type), 1);
    assert.equal(String(req.exchange_shop_operate.goods_id), '11');
    assert.equal(Number(req.exchange_shop_operate.count), 2);

    assert.equal(result.goodsId, 11);
    assert.equal(result.count, 2);
    assert.equal(result.stardustCost, 60);
    assert.deepEqual(result.rewards, [{ id: 91001, count: 4, name: '雪乡小屋', image: 'img/91001.png' }]);
    assert.match(result.message, /兑换成功/);
    assert.ok(result.state);
    assert.equal(result.state.shop.stardustBalance, 40);
    assert.equal(result.state.shop.goods[0].purchasedCount, 4);
    assert.equal(result.state.shop.goods[0].remaining, 1);
    assert.ok(h.logs.some(entry => String(entry[1]).includes('星尘兑换成功')));

    // 默认 count 缺省为 1
    h.setStardust(100);
    const single = await h.service.operateSnowWishActivity('exchange', { goodsId: 11 });
    assert.equal(single.count, 1);
    assert.equal(Number(h.operateCalls[1].exchange_shop_operate.count), 1);
});

test('invalid params, window, limit and stardust checks reject before sending Operate', async () => {
    const h = await createHarness();
    await assert.rejects(h.service.operateSnowWishActivity('exchange', { goodsId: 0, count: 1 }), err => err.code === 'INVALID_SHOP_GOODS_ID');
    await assert.rejects(h.service.operateSnowWishActivity('exchange', { goodsId: 'abc', count: 1 }), err => err.code === 'INVALID_SHOP_GOODS_ID');
    await assert.rejects(h.service.operateSnowWishActivity('exchange', { goodsId: 11, count: 0 }), err => err.code === 'INVALID_EXCHANGE_COUNT');
    await assert.rejects(h.service.operateSnowWishActivity('exchange', { goodsId: 11, count: 1.5 }), err => err.code === 'INVALID_EXCHANGE_COUNT');
    assert.equal(h.operateCalls.length, 0);

    // 超限购剩余（剩 3，兑 4）
    await assert.rejects(h.service.operateSnowWishActivity('exchange', { goodsId: 11, count: 4 }), err => err.code === 'SNOW_WISH_SHOP_LIMIT');
    // 已达限购
    await assert.rejects(h.service.operateSnowWishActivity('exchange', { goodsId: 12, count: 1 }), err => err.code === 'SNOW_WISH_SHOP_LIMIT');
    // 商品不存在 / 隐藏商品
    await assert.rejects(h.service.operateSnowWishActivity('exchange', { goodsId: 999, count: 1 }), err => err.code === 'SNOW_WISH_SHOP_GOODS_NOT_FOUND');
    await assert.rejects(h.service.operateSnowWishActivity('exchange', { goodsId: 14, count: 1 }), err => err.code === 'SNOW_WISH_SHOP_GOODS_NOT_FOUND');
    // 星尘余额不够买 2 份（需 60，仅 50）
    const poor = await createHarness({ stardust: 50 });
    await assert.rejects(poor.service.operateSnowWishActivity('exchange', { goodsId: 11, count: 2 }), err => err.code === 'SNOW_WISH_STARDUST_NOT_ENOUGH');
    assert.equal(poor.operateCalls.length, 0);

    const notFound = await createHarness();
    await assert.rejects(notFound.service.operateSnowWishActivity('exchange', { goodsId: 999, count: 1 }), err => err.code === 'SNOW_WISH_SHOP_GOODS_NOT_FOUND');

    // 商店子活动窗口未开始
    const closedGroup = groupFixture([goodsFixture()]);
    closedGroup.children[1].activity.begin_time = NOW_SEC + 100;
    closedGroup.children[1].activity.end_time = NOW_SEC + 2000;
    const closed = await createHarness({ group: closedGroup });
    await assert.rejects(closed.service.operateSnowWishActivity('exchange', { goodsId: 11, count: 1 }), err => err.code === 'SNOW_WISH_SHOP_NOT_OPEN');
    assert.equal(closed.operateCalls.length, 0);

    // 主活动已结束
    const endedGroup = groupFixture([goodsFixture()]);
    endedGroup.children[0].activity.end_time = NOW_SEC - 10;
    const ended = await createHarness({ group: endedGroup });
    await assert.rejects(ended.service.operateSnowWishActivity('exchange', { goodsId: 11, count: 1 }), err => err.code === 'SNOW_WISH_ENDED');
    assert.equal(ended.operateCalls.length, 0);

    assert.equal(h.operateCalls.length, 0);
    await assert.rejects(h.service.operateSnowWishActivity('unknown-exchange', {}), err => err.code === 'INVALID_SNOW_WISH_ACTION');
});

test('mismatched exchange reply envelope fails without auto retry', async () => {
    const wrongActivity = await createHarness({ replyActivityId: WISH_ID });
    await assert.rejects(wrongActivity.service.operateSnowWishActivity('exchange', { goodsId: 11, count: 1 }), err => err.code === 'SNOW_WISH_RESPONSE_INVALID');
    assert.equal(wrongActivity.operateCalls.length, 1);

    const wrongOperate = await createHarness({ replyOperateType: 106 });
    await assert.rejects(wrongOperate.service.operateSnowWishActivity('exchange', { goodsId: 11, count: 1 }), err => err.code === 'SNOW_WISH_RESPONSE_INVALID');
    assert.equal(wrongOperate.operateCalls.length, 1);
});

test('concurrent manual exchanges are serialized through mutationTail', async () => {
    const h = await createHarness();
    const results = await Promise.all([
        h.service.operateSnowWishActivity('exchange', { goodsId: 11, count: 1 }),
        h.service.operateSnowWishActivity('exchange', { goodsId: 11, count: 1 }),
    ]);
    assert.equal(results.length, 2);
    assert.equal(h.operateCalls.length, 2);
    assert.equal(h.maxConcurrency(), 1);
    assert.equal(h.group.children[1].catalog.goods[0].owned, 4); // 2 -> 4 逐次累加
    assert.equal(results[1].state.shop.stardustBalance, 40);
});
