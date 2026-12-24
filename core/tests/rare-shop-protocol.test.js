const assert = require('node:assert/strict');
const test = require('node:test');
const network = require('../src/utils/network');
const { loadProto, types } = require('../src/utils/proto');
const calls = [];
let stock = 4;
let status = 1;
let adError = null;
network.sendMsgAsync = async (_service, method, body) => {
    calls.push({ method, body });
    if (method === 'RefreshShopInfo') return { body: types.RefreshShopInfoReply.encode({ status, goods_list: [{ index: 1, item_id: 20304, item_count: stock, bought_count: 4, price_id: 1001, price: 40000 }], ad_remaining: 1 }).finish() };
    if (method === 'RequestAd') {
        if (adError) throw adError;
        return { body: types.RequestAdReply.encode({ token: 'token-123' }).finish() };
    }
    if (method === 'ReportAd') {
        status = 2;
        stock = 4;
        return { body: types.ReportAdReply.encode({ success: true }).finish() };
    }
    if (method === 'RefreshShopBuy') {
        return { body: types.RefreshShopBuyReply.encode({ goods: { index: 1, item_id: 20304, item_count: 3, bought_count: 4, price_id: 1001, price: 40000 }, get_item: { id: 20304, count: 1 }, cost_item: { id: 1001, count: 40000 } }).finish() };
    }
    throw new Error(`unexpected ${method}`);
};
const shop = require('../src/services/rare-shop');

test('decodeShop 按 ad_unit_id 判断是否开放广告刷新，不把缺失的 ad_remaining 当次数用完', () => {
    const unsupported = shop.decodeShop({ status: 1, goods_list: [] });
    assert.equal(unsupported.adSupported, false);
    assert.equal(unsupported.adRemaining, 0);
    const supported = shop.decodeShop({ status: 1, goods_list: [], ad_unit_id: 10002, ad_remaining: 0 });
    assert.equal(supported.adSupported, true);
    assert.equal(supported.adUnitId, 10002);
});

test('稀有商店协议解析库存及价格，超过库存不下单', async () => {
    await loadProto();
    calls.length = 0;
    status = 1;
    stock = 4;
    const info = await shop.getShopInfo();
    assert.deepEqual([info.goods[0].itemId, info.goods[0].remaining, info.goods[0].price], [20304, 4, 40000]);
    await assert.rejects(shop.buySlot(1, 5), { code: 'RARE_SHOP_LIMIT_EXCEEDED' });
    assert.equal(calls.some(call => call.method === 'RefreshShopBuy'), false);
});

test('广告刷新走 scene=1 上报并等待换架，1004019 映射为周期已用完', async () => {
    await loadProto();
    calls.length = 0;
    status = 1;
    adError = null;
    const refreshed = await shop.refreshWithAd({ timeoutMs: 200, pollIntervalMs: 10 });
    assert.equal(refreshed.status, 2);
    const reqAd = types.RequestAdRequest.decode(calls.find(c => c.method === 'RequestAd').body);
    assert.equal(Number(reqAd.scene), 1);
    const reportAd = types.ReportAdRequest.decode(calls.find(c => c.method === 'ReportAd').body);
    assert.equal(reportAd.token, 'token-123');

    calls.length = 0;
    adError = Object.assign(new Error('used'), { code: 1004019 });
    await assert.rejects(shop.refreshWithAd({ timeoutMs: 100, pollIntervalMs: 10 }), { code: 'RARE_SHOP_AD_PERIOD_USED' });
    adError = null;
});

test('广告未完成 1044006 映射为 RARE_SHOP_AD_NOT_COMPLETED', async () => {
    await loadProto();
    calls.length = 0;
    status = 1;
    adError = Object.assign(new Error('ad not completed'), { code: 1044006 });
    await assert.rejects(shop.refreshWithAd({ timeoutMs: 100, pollIntervalMs: 10 }), error => {
        assert.equal(error.code, 'RARE_SHOP_AD_NOT_COMPLETED');
        assert.match(error.message, /广告未观看完成/);
        return true;
    });
    assert.equal(shop.AD_NOT_COMPLETED_CODE, 1044006);
    adError = null;
});

test('广告刷新后的货架 status=2，购买请求 source 跟随货架 status', async () => {
    await loadProto();
    calls.length = 0;
    status = 2;
    stock = 4;
    assert.equal(shop.resolveBuySource({ status: 1 }), 1);
    assert.equal(shop.resolveBuySource({ status: 2 }), 2);
    await shop.buySlot(1, 1);
    const buy = calls.find(c => c.method === 'RefreshShopBuy');
    assert.ok(buy);
    const req = types.RefreshShopBuyRequest.decode(buy.body);
    assert.equal(Number(req.source), 2);
    assert.equal(Number(req.index), 1);
    assert.equal(Number(req.count), 1);
});
