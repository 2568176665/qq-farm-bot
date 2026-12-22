const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const auto = require('../src/services/rare-shop-auto');

test('未知购买结果当日不重复执行，不发起广告刷新', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rare-auto-'));
    const filePath = path.join(dir, 'state.json');
    let buys = 0;
    let refreshes = 0;
    const options = {
        filePath, accountId: 'test',
        automation: { rare_shop_auto_refresh: true, rare_shop_allow_gold: true },
        getShop: async () => ({ goods: [{ index: 1, reward: { id: 42 }, price: { id: 1001, count: 5, balance: 100 }, remaining: 2, available: true, affordable: true }] }),
        buy: async () => { buys++; throw new Error('结果未知'); },
        refresh: async () => { refreshes++; throw new Error('结果未知'); },
    };
    try {
        await auto.checkRareShopTick(options);
        await auto.checkRareShopTick(options);
        assert.equal(buys, 1);
        assert.equal(refreshes, 0);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('图鉴未知时不自动购买，旧配置的钻石自动购买开关不再生效', () => {
    const decision = auto.decideRareShopTick({ goods: [{ available: true, affordable: true, reward: { id: 42 }, price: { id: 1001 } }] },
        { rare_shop_auto_refresh: true, rare_shop_allow_gold: true, rare_shop_only_missing_illustrated: true },
        auto.emptyState(), '2026-01-01', { unlockedIllustratedSeedIds: null });
    assert.deepEqual(decision.buyCandidates, []);
    assert.equal(auto.isCurrencyAllowed(auto.GOLD_ITEM_ID, { rare_shop_allow_gold: true }), true);
    assert.equal(auto.isCurrencyAllowed(1004, { rare_shop_allow_gold: true, rare_shop_allow_diamond: true }), false);
    const diamond = auto.decideRareShopTick({
        goods: [{ available: true, affordable: true, reward: { id: 42 }, price: { id: 1004, count: 12 } }],
    }, { rare_shop_auto_refresh: true, rare_shop_allow_gold: true, rare_shop_allow_diamond: true }, auto.emptyState(), '2026-01-01');
    assert.deepEqual(diamond.buyCandidates, []);
});

test('自动购买当前货架时不发起广告刷新', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rare-auto-'));
    const filePath = path.join(dir, 'state.json');
    const calls = [];
    try {
        const result = await auto.checkRareShopTick({ filePath, accountId: 'test',
            automation: { rare_shop_auto_refresh: true, rare_shop_allow_gold: true },
            getShop: async () => ({ goods: [{ index: 1, reward: { id: 42 }, price: { id: 1001, count: 5, balance: 100 }, remaining: 2, available: true, affordable: true }] }),
            buy: async (...args) => { calls.push(args); return {}; },
            refresh: async () => { throw new Error('不应发起广告请求'); },
        });
        assert.equal(calls.length, 1);
        assert.equal(result.bought.length, 1);
        assert.equal(result.refreshed, false);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('状态文件损坏时不执行任何操作', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rare-auto-'));
    const filePath = path.join(dir, 'state.json');
    fs.writeFileSync(filePath, '{');
    let calls = 0;
    try {
        await assert.rejects(auto.checkRareShopTick({ filePath, accountId: 'test', automation: { rare_shop_auto_refresh: true }, getShop: async () => { calls++; } }));
        assert.equal(calls, 0);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
