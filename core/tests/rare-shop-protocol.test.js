const assert = require('node:assert/strict');
const test = require('node:test');
const network = require('../dist/utils/network');
const { loadProto, types } = require('../dist/utils/proto');
const calls = [];
let stock = 4;
network.sendMsgAsync = async (_service, method) => {
    calls.push(method);
    if (method === 'RefreshShopInfo') return { body: types.RefreshShopInfoReply.encode({ goods_list: [{ index: 1, item_id: 20304, item_count: stock, bought_count: 4, price_id: 1001, price: 40000 }], ad_remaining: 1 }).finish() };
    if (method === 'RequestAd') return { body: types.RequestAdReply.encode({ token: 'token' }).finish() };
    if (method === 'ReportAd') return { body: types.ReportAdReply.encode({ success: true }).finish() };
    throw new Error(`unexpected ${method}`);
};
const shop = require('../dist/services/rare-shop');

test('稀有商店协议解析库存及价格，超过库存不下单', async () => {
    await loadProto();
    const info = await shop.getShopInfo();
    assert.deepEqual([info.goods[0].itemId, info.goods[0].remaining, info.goods[0].price], [20304, 4, 40000]);
    await assert.rejects(shop.buySlot(1, 5), { code: 'RARE_SHOP_LIMIT_EXCEEDED' });
    assert.equal(calls.includes('RefreshShopBuy'), false);
});

test('广告上报成功但货架未变化时不宣称刷新成功', async () => {
    calls.length = 0;
    await assert.rejects(shop.refreshWithAd(), { code: 'RARE_SHOP_REFRESH_UNCONFIRMED' });
    assert.deepEqual(calls, ['RefreshShopInfo', 'RequestAd', 'ReportAd', 'RefreshShopInfo', 'RefreshShopInfo']);
});
