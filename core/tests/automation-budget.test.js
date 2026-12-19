const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { automationBudget, nextShanghaiDaySec } = require('../dist/services/automation-budget');

test('按账号预算支持预扣、超额拦截、回执退还与跨日清零', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-farm-budget-'));
    try {
        const day1 = 1797650000;
        const limit = { key: 'ranch_exchange:7002', limit: 10n };
        const budget = automationBudget('acc-1', dir, day1);
        assert.equal(budget.remaining(limit), 10n);

        const settle1 = budget.reserve([{ ...limit, amount: 6n }]);
        assert.equal(budget.remaining(limit), 4n);
        assert.throws(() => budget.reserve([{ ...limit, amount: 5n }]), err => err.code === 'AUTOMATION_BUDGET');

        // 明确未发出或部分消耗时退还差额；重复 settle 幂等
        settle1(2n);
        settle1(0n);
        assert.equal(budget.remaining(limit), 8n);

        // 其他账号相互隔离
        const other = automationBudget('acc-2', dir, day1);
        assert.equal(other.remaining(limit), 10n);

        // 跨上海时间零点后自动清零
        const nextDay = automationBudget('acc-1', dir, nextShanghaiDaySec(day1));
        assert.equal(nextDay.remaining(limit), 10n);

        // limit=0 表示不限制
        const unlimited = { key: 'ranch_exchange:1008', limit: 0n };
        const noop = budget.reserve([{ ...unlimited, amount: 9999n }]);
        noop(0n);
        assert.ok(budget.remaining(unlimited) > 0n);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('用量文件损坏时拒绝继续扣减避免误超花', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-farm-budget-corrupt-'));
    try {
        const account = 'acc-bad';
        const hash = require('node:crypto').createHash('sha256').update(account).digest('hex');
        const usageDir = path.join(dir, 'automation-usage');
        fs.mkdirSync(usageDir, { recursive: true });
        fs.writeFileSync(path.join(usageDir, `${hash}.json`), '{broken-json');

        const budget = automationBudget(account, dir, 1797650000);
        assert.throws(() => budget.reserve([{ key: 'ranch_exchange:7002', limit: 5n, amount: 1n }]));
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});
