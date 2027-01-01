const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const auto = require('../dist/services/rare-shop-auto');

const AUTO_CFG = { rare_shop_auto_refresh: true, rare_shop_allow_gold: true };

function shelf(itemId, nextRefreshTime, extra = {}) {
    return {
        nextRefreshTime,
        goods: [{
            index: 1,
            reward: { id: itemId, name: `种子${itemId}` },
            price: { id: 1001, count: 10, balance: 1000, name: '金币' },
            remaining: 2,
            available: true,
            affordable: true,
            ...extra,
        }],
    };
}

function makeHarness(handlers) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rare-refresh-'));
    const filePath = path.join(dir, 'state.json');
    return {
        filePath,
        run(extra = {}) {
            return auto.checkRareShopTick({
                filePath,
                accountId: 'acc-1',
                automation: AUTO_CFG,
                ...handlers,
                ...extra,
            });
        },
        readState() {
            return JSON.parse(fs.readFileSync(filePath, 'utf8'))['acc-1'];
        },
        cleanup() {
            fs.rmSync(dir, { recursive: true, force: true });
        },
    };
}

test('开启后先买当前货架 → 广告刷新 → 再买新货架；同一货架轮次后续轮询不再重复刷新', async () => {
    const events = [];
    let refreshes = 0;
    const shelfA = shelf(42, 2_000_000_000);
    const shelfB = shelf(43, 2_000_000_000); // 手动广告刷新只改货架 status，自然轮换时间不变
    let current = shelfA;
    const h = makeHarness({
        getShop: async () => current,
        buy: async (index, count) => { events.push(`buy:${index}`); return {}; },
        refresh: async () => { refreshes++; events.push('refresh'); current = shelfB; return shelfB; },
    });
    try {
        const r1 = await h.run({ nowMs: 1_000_000, automation: { ...AUTO_CFG, rare_shop_purchase_notify: true } });
        assert.equal(r1.refreshed, true);
        assert.equal(refreshes, 1);
        assert.equal(r1.bought.length, 2);
        assert.deepEqual(events, ['buy:1', 'refresh', 'buy:1']);
        assert.equal(r1.notifications.length, 1);
        assert.equal(h.readState().refreshed, true);

        // 30 分钟后下一轮轮询：不再次广告刷新，也不重复买已买过的货架位
        events.length = 0;
        const r2 = await h.run({ nowMs: 1_000_000 + 31 * 60_000, getShop: async () => current });
        assert.equal(r2.refreshed, false);
        assert.equal(r2.bought.length, 0);
        assert.equal(refreshes, 1);
        assert.deepEqual(events, []);
    } finally {
        h.cleanup();
    }
});

test('广告次数用完 / 广告不可用 / 广告未观看完成：本轮次不再重试刷新，下一货架轮次自动恢复', async () => {
    for (const code of ['RARE_SHOP_AD_PERIOD_USED', 'RARE_SHOP_AD_UNAVAILABLE', 'RARE_SHOP_AD_NOT_COMPLETED']) {
        let refreshes = 0;
        let nextTime = 2_000_000_000;
        const h = makeHarness({
            getShop: async () => ({ nextRefreshTime: nextTime, goods: [] }),
            refresh: async () => {
                refreshes++;
                throw Object.assign(new Error('ad rejected'), { code });
            },
        });
        try {
            const r1 = await h.run({ nowMs: 10_000_000 });
            assert.equal(r1.refreshed, false);
            assert.equal(refreshes, 1);
            assert.equal(h.readState().refreshed, true);
            assert.equal(h.readState().refreshFailures, 0);

            await h.run({ nowMs: 10_000_000 + 2 * 3600_000 });
            assert.equal(refreshes, 1, `${code} 本轮次不应重试`);

            // 新自然轮换周期开始后重新允许刷新
            nextTime += 86_400;
            await h.run({ nowMs: 10_000_000 + 3 * 3600_000 });
            assert.equal(refreshes, 2, `${code} 新轮次应恢复刷新`);
        } finally {
            h.cleanup();
        }
    }
});

test('临时未知失败按 1 小时、4 小时退避，连续 3 次失败后本轮次停刷但自动购买照常', async () => {
    let refreshes = 0;
    let buys = 0;
    const t0 = 50_000_000;
    const h = makeHarness({
        getShop: async () => shelf(42, 2_000_000_000, { remaining: 1 }),
        refresh: async () => { refreshes++; throw new Error('network timeout'); },
        buy: async () => { buys++; return {}; },
    });
    try {
        await h.run({ nowMs: t0 });
        assert.equal(refreshes, 1);
        assert.equal(buys, 1);
        assert.equal(h.readState().refreshFailures, 1);
        assert.equal(h.readState().nextRefreshAt, t0 + 60 * 60_000);

        // 30 分钟轮询仍在 1h 冷却内：不刷新，但货架商品未买过仍可触发购买尝试（此处同 slot 已记录所以不再买）
        await h.run({ nowMs: t0 + 30 * 60_000 });
        assert.equal(refreshes, 1);

        // 推进到 1h 之后 → 第 2 次失败，退避 4h
        const t2 = t0 + 61 * 60_000;
        await h.run({ nowMs: t2 });
        assert.equal(refreshes, 2);
        assert.equal(h.readState().refreshFailures, 2);
        assert.equal(h.readState().nextRefreshAt, t2 + 4 * 60 * 60_000);

        // 4h 退避内不重试
        await h.run({ nowMs: t2 + 60 * 60_000 });
        assert.equal(refreshes, 2);

        // 4h 后第 3 次失败 → 本轮次达到上限不再刷新
        const t3 = t2 + 4 * 60 * 60_000 + 60_000;
        await h.run({ nowMs: t3 });
        assert.equal(refreshes, 3);
        assert.equal(h.readState().refreshFailures, 3);

        await h.run({ nowMs: t0 + 20 * 3600_000 });
        assert.equal(refreshes, 3);
        assert.equal(h.readState().refreshed, false);

        // 换新货架轮次后失败计数清零、退避解除
        const rNew = await h.run({
            nowMs: t0 + 21 * 3600_000,
            getShop: async () => ({ nextRefreshTime: 2_000_086_400, goods: [] }),
        });
        assert.equal(rNew.refreshed, false);
        assert.equal(refreshes, 4, '新轮次应立即尝试刷新（mock 再次抛临时错误）');
        assert.equal(h.readState().refreshFailures, 1, '新轮次失败计数重新从 1 计');
        assert.equal(h.readState().nextRefreshAt, (t0 + 21 * 3600_000) + 60 * 60_000, '新轮次退避回到 1 小时');
    } finally {
        h.cleanup();
    }
});

test('默认 refresh 走 commerce.refreshRareShop 广告链路，而非拒绝刷新的本地旧桩', async () => {
    const source = fs.readFileSync(path.resolve(__dirname, '../src/services/rare-shop-auto.ts'), 'utf8');
    assert.match(source, /options\.refresh \|\| \(\(\) => commerce\.refreshRareShop\(\)\)/);
    assert.doesNotMatch(source, /shouldRefresh:\s*false\s*,\s*buyCandidates,\s*dateKey,\s*cycleKey\s*};\s*\n}/);
});

test('保留基础防呆：钻石仍不参与自动购买、损坏状态文件在请求商店前拒绝', async () => {
    assert.equal(auto.isCurrencyAllowed(1004, { rare_shop_allow_gold: true, rare_shop_allow_diamond: true }), false);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rare-corrupt-'));
    const filePath = path.join(dir, 'state.json');
    fs.writeFileSync(filePath, '{');
    let shopCalls = 0;
    try {
        await assert.rejects(
            auto.checkRareShopTick({ filePath, accountId: 'acc-1', automation: AUTO_CFG, getShop: async () => { shopCalls++; } }),
        );
        assert.equal(shopCalls, 0);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('稀有商店未开放时静默跳过巡查', async (t) => {
    const h = makeHarness({
        getShop: async () => { throw Object.assign(new Error('未开放'), { code: 1004015 }); },
    });
    t.after(() => h.cleanup());
    const result = await h.run();
    assert.equal(result.skipped, 'not_open');
    assert.deepEqual(result.bought, []);
});
