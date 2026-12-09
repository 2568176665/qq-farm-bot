const assert = require('node:assert/strict');
const test = require('node:test');
const network = require('../src/utils/network');
const { loadProto, types } = require('../src/utils/proto');
const calls = [];
let stock = 4;
network.sendMsgAsync = async (_service, method) => {
    calls.push(method);
    if (method === 'RefreshShopInfo') return { body: types.RefreshShopInfoReply.encode({ goods_list: [{ index: 1, item_id: 20304, item_count: stock, bought_count: 4, price_id: 1001, price: 40000 }], ad_remaining: 1 }).finish() };
    if (method === 'RequestAd') return { body: types.RequestAdReply.encode({ token: 'token' }).finish() };
    if (method === 'ReportAd') return { body: types.ReportAdReply.encode({ success: true }).finish() };
    throw new Error(`unexpected ${method}`);
};
const shop = require('../src/services/rare-shop');

test('稀有商店协议解析库存及价格，超过库存不下单', async () => {
    await loadProto();
    const info = await shop.getShopInfo();
    assert.deepEqual([info.goods[0].itemId, info.goods[0].remaining, info.goods[0].price], [20304, 4, 40000]);
    await assert.rejects(shop.buySlot(1, 5), { code: 'RARE_SHOP_LIMIT_EXCEEDED' });
    assert.equal(calls.includes('RefreshShopBuy'), false);
});

test('广告刷新不可用时不向服务端提交广告请求', async () => {
    calls.length = 0;
    await assert.rejects(shop.refreshWithAd(), { code: 'RARE_SHOP_AD_UNAVAILABLE' });
    assert.deepEqual(calls, []);
});
