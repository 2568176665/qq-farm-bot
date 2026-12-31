// 显式归因 helper、旧 ledgerLabel 桥接与网络层透传契约。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { buildLedgerAttribution } = require('../dist/utils/ledger-attribution');
const { runWithLedgerSource } = require('../dist/utils/request-context');

const ROOT = path.resolve(__dirname, '../..');
const read = relative => fs.readFileSync(path.join(ROOT, relative), 'utf8');

test('显式归因 helper：手工默认来源与自动来源前缀、动作+商品分组键', () => {
    const manual = buildLedgerAttribution({
        domain: 'travel',
        defaultSource: '宠物旅行',
        action: 'buy_food',
        detail: '已购买「宠物香肠」×1（金币 10000）',
        summaryAction: '购买「宠物香肠」',
        method: 'TravelService.BuyGoods',
        goodsId: 8010011,
    });
    assert.deepEqual(manual, {
        key: 'travel.manual.buy_food:8010011',
        label: '宠物旅行 已购买「宠物香肠」×1（金币 10000）',
        summary: '宠物旅行 购买「宠物香肠」',
        method: 'TravelService.BuyGoods',
    });

    const auto = runWithLedgerSource('宠物旅行自动', () => buildLedgerAttribution({
        domain: 'travel',
        defaultSource: '宠物旅行',
        action: 'buy_food',
        detail: '已购买「宠物香肠」×1（金币 10000）',
        summaryAction: '购买「宠物香肠」',
        method: 'TravelService.BuyGoods',
        goodsId: 8010011,
    }));
    assert.equal(auto.key, 'travel.auto.buy_food:8010011');
    assert.equal(auto.label, '宠物旅行自动 已购买「宠物香肠」×1（金币 10000）');
    assert.equal(auto.summary, '宠物旅行自动 购买「宠物香肠」');
});

test('归因来源随异步调用链传播，离开作用域后恢复手工默认', async () => {
    const inside = await runWithLedgerSource('稀有商店自动', async () => {
        await Promise.resolve();
        return buildLedgerAttribution({
            domain: 'rare_shop',
            defaultSource: '稀有商店',
            action: 'buy',
            detail: '已购买「紫薇种子」×1（金币 40000）',
            summaryAction: '购买「紫薇种子」',
            goodsId: 21353,
        });
    });
    assert.equal(inside.key, 'rare_shop.auto.buy:21353');
    assert.equal(inside.label, '稀有商店自动 已购买「紫薇种子」×1（金币 40000）');

    const outside = buildLedgerAttribution({
        domain: 'rare_shop',
        defaultSource: '稀有商店',
        action: 'buy',
        detail: '已购买「紫薇种子」×1（金币 40000）',
        summaryAction: '购买「紫薇种子」',
        goodsId: 21353,
    });
    assert.equal(outside.key, 'rare_shop.manual.buy:21353');
    assert.equal(outside.label, '稀有商店 已购买「紫薇种子」×1（金币 40000）');
});

test('网络层把显式归因快照进在途/最近完成/无回包请求，并兼容旧 ledgerLabel', () => {
    const source = read('core/src/utils/network.ts');
    assert.match(source, /ledgerAttribution\?: LedgerAttributionHint/);
    assert.match(source, /ledgerLabel\?: string/);
    assert.match(source, /legacyLedgerAttribution/);
    assert.match(source, /key: `label\.\$\{clean\}`/);
    assert.match(source, /ledgerAttribution: request\.ledgerAttribution/);
    assert.match(source, /ledgerAttribution: pending\.ledgerAttribution/);
    assert.match(source, /rememberNoReplyRequest\(request\)/);
    assert.match(source, /ledgerAttribution: item\.ledgerAttribution/);
    assert.match(source, /recordLedgerItemChange\('gold', count, delta, previousGold\)/);
    assert.match(source, /recordLedgerBalance\('gold', nextGold, nextGold > previousGold \? 'in' : nextGold < previousGold \? 'out' : undefined\)/);
    assert.match(source, /sendMsgNoReply[\s\S]{0,400}ledgerAttribution/);
});

test('ActivityService.Operate 写入口带中文标签或显式归因', () => {
    for (const file of [
        'core/src/services/activity-center/charity.ts',
        'core/src/services/activity-center/pet-diary.ts',
        'core/src/services/activity-center/qingmei.ts',
        'core/src/services/activity-center/qixi.ts',
        'core/src/services/activity-center/stellar.ts',
        'core/src/services/activity-center/travel.ts',
        'core/src/services/activity-center/yishuhuanfu.ts',
        'core/src/services/autumn-activities.ts',
        'core/src/services/milk-tea.ts',
        'core/src/services/muge-activity.ts',
        'core/src/services/share-reward-activity.ts',
        'core/src/services/weather-activity.ts',
    ]) {
        const source = read(file);
        assert.match(source, /ledgerLabel|ledgerAttribution/, `${file} 需要流水归因标签`);
    }
});
