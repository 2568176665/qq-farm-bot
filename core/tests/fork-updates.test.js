const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('自动投放匹配字符串库存 ID，未指定道具时自动选择可用道具', async () => {
    const source = fs.readFileSync(path.join(__dirname, '../dist/services/friend/scheduler.js'), 'utf8');
    const start = source.indexOf('async function runFriendItemAutoPlacement(');
    const end = source.indexOf('\nasync function ', start + 1);
    assert.ok(start >= 0 && end > start);
    const calls = [];
    let selected = [6011];
    const box = {
        friendItemPlaceRunning: false, friendItemPlaceDate: '', lastFriendItemPlaceAt: 0,
        isAutomationOn: () => true, process: { env: {} },
        getFriendItemAutoPlaceConfig: () => ({ gids: [123], itemIds: selected, intervalMinutes: 30 }),
        getSystemDateKey: () => 'today', inFriendQuietHours: () => false,
        isGatewayHealthyForBusiness: () => true, getGatewayLoad: () => ({}),
        getFriendBlacklist: () => [], canScanFriend: () => true, toNum: v => v || 0,
        require: () => ({ getFriendInteractionItems: async () => ({ items: [{ itemId: '6011', targetKind: 'farm' }] }),
            useFriendFarmInteractionItem: async (gid, id) => { calls.push([gid, id]); return { successCount: 1 }; } }),
        runExclusiveAutomationTask: async (_name, fn) => fn(), randomDelay: async () => {},
        log: () => {}, logWarn: () => {}, isGatewayYieldError: () => false,
    };
    vm.runInNewContext(`${source.slice(start, end)}; this.run = runFriendItemAutoPlacement`, box);
    await box.run([{ gid: 123 }]);
    assert.deepEqual(calls, [[123, 6011]]);
    box.lastFriendItemPlaceAt = 0;
    selected = [];
    await box.run([{ gid: 123 }]);
    assert.deepEqual(calls, [[123, 6011], [123, 6011]]);
    box.lastFriendItemPlaceAt = 0;
    selected = [9999];
    await box.run([{ gid: 123 }]);
    assert.equal(calls.length, 2);
});

test('牧场福利只领取免费每日罐头并核对返回商品', async () => {
    const filename = require.resolve('../dist/services/ranch/daily-benefit');
    const source = fs.readFileSync(filename, 'utf8');
    const good = { goods_id: '2002', is_free: true, price: { count: 0 }, is_available: true,
        purchase_limit: { limit_type: 1, limit_count: 1, bought_count: 0 }, reward_items: [{ id: 80021, count: 5 }] };
    let goods = [good];
    const calls = [];
    const rpc = async (method, input) => {
        calls.push([method, input]);
        return method === 'canShop' ? { goods_list: goods } : { success: true, goods_id: input.goods_id,
            reward_items: good.reward_items, purchase_limit: { limit_type: 1, bought_count: 1 } };
    };
    const model = { quantity: v => String(v ?? 0), itemDto: v => v, signature: v => JSON.stringify(v), error: (_c, m) => Error(m) };
    const box = { module: { exports: {} }, exports: {}, require: name => ({
        '../../config/gameConfig': { getItemById: () => undefined },
        './transport': { rpc, inScene: fn => fn() }, './model': model,
        './daily-share': { getState: () => ({ dateKey: 'today' }) },
        '../operation-ledger': { recordLedger: () => {} },
        './operation-state': { forCurrentAccount: () => ({ withLock: fn => fn(), spend: (_input, fn) => fn() }) },
    })[name] };
    vm.runInNewContext(source, box);
    const service = box.module.exports;
    assert.equal((await service.claim()).claimed, true);
    assert.deepEqual(calls.filter(([method]) => method === 'buyCan').map(([, input]) => input.goods_id), ['2002']);
    calls.length = 0;
    goods = [{ ...good, price: { count: 1 } }];
    assert.equal((await service.claim()).skipped, true);
    assert.ok(calls.length && calls.every(([method]) => method === 'canShop'));
    calls.length = 0;
    goods = [good, { ...good, goods_id: '2003' }];
    assert.equal((await service.claim()).skipped, true);
    assert.ok(calls.length && calls.every(([method]) => method === 'canShop'));
});

test('藏品未获得时未解锁，已激活且数量为零仍保持解锁', () => {
    const { normalizeCollections } = require('../dist/services/collections');
    const snapshot = rows => normalizeCollections({ details: [{ category: 1, collections: rows, current_score: 0, claimed_reward_score: 0 }] });
    const first = snapshot([]).series.flatMap(series => series.items)[0];
    assert.equal(first.unlocked, false);
    assert.ok(first.requirements.length);
    const item = snapshot([{ collection_id: first.id, star_level: 1, own_count: 0 }]).series.flatMap(series => series.items).find(row => row.id === first.id);
    assert.equal(item.unlocked, true);
    assert.equal(item.activated, true);
});

