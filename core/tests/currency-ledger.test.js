const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { observeBalance, readCurrencyLedger } = require('../dist/services/currency-ledger');

test('货币流水按余额差值记账并自动去重重复推送', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-farm-currency-ledger-'));
    try {
        const now = Date.now();
        // 首次只建基线，不产生虚高收入
        assert.equal(observeBalance('acc-1', 'gold', 1000, 'login_sync', { baseDir: dir, now }), null);
        // 余额未变化，自动去重
        assert.equal(observeBalance('acc-1', 'gold', 1000, 'item_notify', { baseDir: dir, now: now + 1000 }), null);
        // 收入 250，支出 100
        const inc = observeBalance('acc-1', 'gold', 1250, 'gamepb.plantpb.PlantService.Harvest', { baseDir: dir, now: now + 2000 });
        assert.equal(inc.delta, 250);
        assert.equal(inc.reason, '收获作物');
        const dec = observeBalance('acc-1', 'gold', 1150, 'gamepb.mallpb.MallService.BuyGoods', { baseDir: dir, now: now + 3000 });
        assert.equal(dec.delta, -100);
        assert.equal(dec.reason, '商城购买');

        // 另一货币独立计算
        observeBalance('acc-1', 'coupon', 50, 'login_sync', { baseDir: dir, now });
        observeBalance('acc-1', 'coupon', 80, 'gamepb.taskpb.TaskService.ClaimTaskReward', { baseDir: dir, now: now + 4000 });

        const all = readCurrencyLedger('acc-1', { days: 7, baseDir: dir, now: now + 5000 });
        assert.equal(all.entries.length, 3);
        assert.deepEqual(all.summary.gold, { income: 250, expense: 100, net: 150, count: 2 });
        assert.deepEqual(all.summary.coupon, { income: 30, expense: 0, net: 30, count: 1 });
        assert.equal(all.balances.gold, 1150);

        const onlyCoupon = readCurrencyLedger('acc-1', { currency: 'coupon', days: 7, baseDir: dir, now: now + 5000 });
        assert.equal(onlyCoupon.entries.length, 1);
        assert.equal(onlyCoupon.entries[0].currency, 'coupon');
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});
