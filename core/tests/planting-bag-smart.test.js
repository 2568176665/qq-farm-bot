'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { selectBagSmartPlan, getPlantingStrategyLabel } = require('../dist/services/farm/planting');
const { normalizeBagSeedFallbackStrategy } = require('../dist/models/store/shared-state');
const { normalizeAccountConfig, DEFAULT_ACCOUNT_CONFIG } = require('../dist/models/store/shared-state');

// 与 fork 实测一致的夹具（移植自 muyuewang/qq-farm-bot-404 da53e6a1 的纯函数用例）。
const RANKINGS = [
    { seedId: 20161, name: '秋菊（黄色）', expPerHour: 81, goldPerHour: 950, profitPerHour: 851 },
    { seedId: 20017, name: '黑布林', expPerHour: 120, goldPerHour: 0.83, profitPerHour: -82.5 },
    { seedId: 20522, name: '金币果', expPerHour: 28, goldPerHour: 2016, profitPerHour: 1849.33 },
    { seedId: 20523, name: '经验蘑菇', expPerHour: 252, goldPerHour: 224, profitPerHour: 57.33 },
    { seedId: 26086, name: '鹤望兰', expPerHour: 140, goldPerHour: 1120, profitPerHour: 953.33 },
    { seedId: 20533, name: '金魔芋', expPerHour: 140, goldPerHour: 5, profitPerHour: -161.67 },
    { seedId: 20264, name: '帝王血', expPerHour: 120, goldPerHour: 960, profitPerHour: 876.67 },
    { seedId: 20025, name: '银杏树苗', expPerHour: 120, goldPerHour: 960, profitPerHour: 876.67 },
    { seedId: 26127, name: '凌霄', expPerHour: 140, goldPerHour: 1120, profitPerHour: 953.33 },
    { seedId: 20375, name: '木槿', expPerHour: 140, goldPerHour: 1120, profitPerHour: 953.33 },
    { seedId: 21037, name: '银星海棠', expPerHour: 140, goldPerHour: 1120, profitPerHour: 953.33 },
];
const BAG = [
    { seedId: 20017, name: '黑布林', count: 46, requiredLevel: 41, plantSize: 1 },
    { seedId: 26086, name: '鹤望兰', count: 30, requiredLevel: 41, plantSize: 1 },
    { seedId: 20533, name: '金魔芋', count: 24, requiredLevel: 41, plantSize: 1 },
    { seedId: 20264, name: '帝王血', count: 12, requiredLevel: 21, plantSize: 1 },
    { seedId: 20522, name: '金币果', count: 12, requiredLevel: 41, plantSize: 1 },
    { seedId: 20523, name: '经验蘑菇', count: 12, requiredLevel: 41, plantSize: 1 },
    { seedId: 20025, name: '银杏树苗', count: 8, requiredLevel: 200, plantSize: 1 },
    { seedId: 26127, name: '凌霄', count: 6, requiredLevel: 41, plantSize: 1 },
    { seedId: 20375, name: '木槿', count: 5, requiredLevel: 41, plantSize: 1 },
    { seedId: 21037, name: '银星海棠', count: 4, requiredLevel: 41, plantSize: 1 },
];
const SHOP_QIUJU = [{ goodsId: 20161, seedId: 20161, price: 792, requiredLevel: 25 }];
const STATE = { level: 26, gold: 100000, exp: 0, gid: 0, wsError: 'none' };

test('bag_smart 已加入策略枚举与标签，且不能作为背包回退项', () => {
    assert.match(getPlantingStrategyLabel('bag_smart'), /背包智能/);
    const cfg = normalizeAccountConfig({ plantingStrategy: 'bag_smart' }, DEFAULT_ACCOUNT_CONFIG);
    assert.equal(cfg.plantingStrategy, 'bag_smart', '归一化应保留 bag_smart');
    assert.equal(normalizeBagSeedFallbackStrategy('bag_smart', 'level'), 'level', 'bag_smart 不得作回退项');
});

test('活动种子永远优先：即使经验金币低于商店最佳也先种', () => {
    const rankings = RANKINGS.map(r => r.seedId === 20017 ? { ...r, expPerHour: 10, goldPerHour: 0, profitPerHour: -500 } : r);
    const plan = selectBagSmartPlan(BAG, SHOP_QIUJU, rankings, [20017], STATE);
    assert.equal(plan.bagSeedIds[0], 20017);
    assert.ok(plan.bagSeedIds.includes(20017));
    assert.ok(!plan.bagSeedIds.includes(20522), '金币果经验 28 < 秋菊 81，应留在背包');
    assert.equal(plan.skipped.find(s => s.seedId === 20522).reason, 'exp_below_shop_best');
});

test('金币果经验低于秋菊：留在背包不种，商店最佳为秋菊', () => {
    const plan = selectBagSmartPlan([BAG.find(s => s.seedId === 20522)], SHOP_QIUJU, RANKINGS, [], STATE);
    assert.deepEqual(plan.bagSeedIds, []);
    assert.equal(plan.skipped.length, 1);
    assert.equal(plan.skipped[0].seedId, 20522);
    assert.equal(plan.skipped[0].reason, 'exp_below_shop_best');
    assert.equal(plan.bestShop.seedId, 20161);
    assert.equal(plan.bestShopExpPerHour, 81);
});

test('当前背包在 Lv26 的入选顺序：活动黑布林 > 经验蘑菇 > 140 组按金币 > 120 组；金币果排除', () => {
    const plan = selectBagSmartPlan(BAG, SHOP_QIUJU, RANKINGS, [20017], STATE);
    assert.deepEqual(plan.bagSeedIds, [20017, 20523, 20375, 21037, 26086, 26127, 20533, 20025, 20264]);
    assert.deepEqual(plan.skipped.map(s => s.seedId), [20522]);
});

test('经验/时相同则比金币收益：背包种子用毛收益，商店种子用净收益', () => {
    const plan = selectBagSmartPlan([BAG.find(s => s.seedId === 20533), BAG.find(s => s.seedId === 26086)], SHOP_QIUJU, RANKINGS, [], STATE);
    assert.deepEqual(plan.bagSeedIds, [26086, 20533]);
    const customRankings = [...RANKINGS, { seedId: 99991, expPerHour: 81, goldPerHour: 100, profitPerHour: 100 }, { seedId: 99992, expPerHour: 81, goldPerHour: 900, profitPerHour: 900 }];
    const low = selectBagSmartPlan([{ seedId: 99991, name: '低金币', count: 1, plantSize: 1 }], SHOP_QIUJU, customRankings, [], STATE);
    assert.deepEqual(low.bagSeedIds, []);
    assert.equal(low.skipped[0].reason, 'gold_below_shop_best_on_equal_exp');
    const high = selectBagSmartPlan([{ seedId: 99992, name: '高金币', count: 1, plantSize: 1 }], SHOP_QIUJU, customRankings, [], STATE);
    assert.deepEqual(high.bagSeedIds, [99992]);
});

test('商店没有买得起的种子时，背包种子全部可用（含金币果）', () => {
    const plan = selectBagSmartPlan([BAG.find(s => s.seedId === 20522)], SHOP_QIUJU, RANKINGS, [], { ...STATE, gold: 100 });
    assert.equal(plan.bestShop, null);
    assert.deepEqual(plan.bagSeedIds, [20522]);
});
