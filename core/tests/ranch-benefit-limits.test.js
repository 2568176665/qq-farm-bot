const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function createService(goods, replyCount) {
    const calls = [];
    const source = fs.readFileSync(path.join(__dirname, '../src/services/ranch/daily-benefit.ts'), 'utf8');
    const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    const model = { quantity: value => String(value ?? 0), itemDto: value => value, signature: value => JSON.stringify(value), error: (_code, message) => Error(message) };
    const box = { module: { exports: {} }, exports: {}, require: name => ({
        './transport': { inScene: fn => fn(), rpc: async (method, input) => {
            calls.push({ method, input });
            return method === 'canShop' ? { goods_list: goods } : { success: true, goods_id: input.goods_id, reward_items: goods[0].reward_items, purchase_limit: { limit_type: 1, bought_count: replyCount } };
        } },
        './model': model,
        './daily-share': { getState: () => ({ dateKey: 'today' }) },
        '../../config/gameConfig': { getItemById: () => undefined },
        '../operation-ledger': { recordLedger: () => {} },
        './operation-state': { forCurrentAccount: () => ({ withLock: fn => fn(), spend: (_input, fn) => fn() }) },
    })[name] };
    vm.runInNewContext(code, box);
    return { service: box.module.exports, calls };
}

function gift(bought = 0, limit = 3) {
    return { goods_id: '2013', is_free: true, price: { count: 0 }, is_available: true,
        purchase_limit: { limit_type: 1, limit_count: limit, bought_count: bought }, reward_items: [{ id: 80021, count: 5 }] };
}

test('每日限额大于一时按实际计数确认并继续领取', async () => {
    const first = createService([gift(0)], 1);
    assert.equal((await first.service.claim()).claimed, false);
    assert.equal(first.calls.find(call => call.method === 'buyCan').input.goods_id, '2013');
    const last = createService([gift(2)], 3);
    assert.equal((await last.service.claim()).claimed, true);
    const finished = createService([gift(3)], 3);
    assert.equal((await finished.service.claim()).skipped, true);
    assert.equal(finished.calls.some(call => call.method === 'buyCan'), false);
});

test('回包计数未准确增加时拒绝确认', async () => {
    for (const count of [1, 3, 4]) {
        const { service } = createService([gift(1)], count);
        await assert.rejects(service.claim(), /每日福利领取回包未能确认/);
    }
});

test('多个匹配的免费罐头商品时不自动领取', async () => {
    const { service, calls } = createService([gift(), { ...gift(), goods_id: '2014' }], 1);
    assert.equal((await service.claim()).skipped, true);
    assert.equal(calls.some(call => call.method === 'buyCan'), false);
});
