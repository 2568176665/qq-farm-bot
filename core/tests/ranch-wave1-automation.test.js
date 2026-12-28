const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const test = require('node:test');
const ts = require('typescript');

const TS_COMPILER_OPTIONS = { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true };
if (!require.extensions['.ts']) {
    require.extensions['.ts'] = (mod, filename) => {
        const output = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: TS_COMPILER_OPTIONS }).outputText;
        mod._compile(output, filename);
    };
}

function loadTsSrc(relativePath, overrides = {}) {
    const filename = path.resolve(__dirname, '..', relativePath);
    const output = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: TS_COMPILER_OPTIONS }).outputText;
    const localRequire = createRequire(filename);
    const mod = { exports: {} };
    new Function('require', 'module', 'exports', output)(
        name => Object.hasOwn(overrides, name) ? overrides[name] : localRequire(name),
        mod,
        mod.exports,
    );
    return mod.exports;
}

const configModule = require('../src/config/ranch-automation.ts');
const canMap = new Map([
    [80021, { feed_type: '无机罐头', speed_up_secs: 3600 }],
    [80031, { feed_type: '有机罐头', speed_up_secs: 3600 }],
]);

function createAutomationHarness(options = {}) {
    const clock = { nowSec: options.nowSec ?? 1_800_000_000 };
    const balances = new Map(Object.entries(options.balances || {}).map(([id, value]) => [Number(id), BigInt(value)]));
    const bagItems = (options.bagItems || []).map(item => ({ ...item }));
    const facilities = options.facilities || [];
    const auto = { ranch_check_minutes: 5, ...(options.auto || {}) };
    const writes = [];
    const visits = [];
    const raw = { cells: { facilities }, bag: { physical_items: bagItems, virtual_items: [] } };
    const marketGoods = options.marketGoods || [];

    const balance = (_bag, id) => ({ total: String(balances.get(Number(id)) ?? 0n), locked: '0' });
    const available = id => BigInt(balance(raw.bag, id).total);

    const prepareAction = options.prepareAction || (async (action, input) => {
        if (action === 'exchange') {
            const good = marketGoods.find(entry => String(entry.id) === String(input.goodsId));
            return {
                skipped: false, label: `兑换${good.reward.name}`, expected: {}, count: input.count,
                costItems: [{ id: good.price.id, count: String(BigInt(good.price.count) * BigInt(input.count)) }],
                rewards: [{ id: good.reward.id, count: String(BigInt(good.reward.count) * BigInt(input.count)) }],
            };
        }
        return { skipped: false, label: action, expected: {}, count: input.count || 1, costItems: [], rewards: [{ id: 1007, count: '1' }] };
    });

    const operate = options.operate || (async (action, input) => {
        writes.push({ action, input });
        if (action === 'exchange') {
            const good = marketGoods.find(entry => String(entry.id) === String(input.goodsId));
            balances.set(1008, available(1008) - BigInt(good.price.count) * BigInt(input.count));
        }
        return { status: 'confirmed', costs: [{ count: 1 }], rewards: [], notice: '' };
    });

    const interactions = {
        getInteractionQuotaResetAt: () => 0,
        getInteractionTimes: async () => ({ stroke: 10, putMosquito: 10 }),
        automateFriend: async (gid, _filter, _shouldYield, onOutcome) => {
            visits.push(gid);
            options.onVisit?.(gid, interactions);
            return { times: {}, yielded: false, results: [] };
        },
    };

    const routine = loadTsSrc('src/services/ranch/automation.ts', {
        '../../config/ranch-automation': configModule,
        '../../models/store': { getAutomation: () => auto, getRanchFriendBlacklist: () => [] },
        './transport': { isUnlocked: () => true, inScene: fn => fn(facilities) },
        './state': {
            loadRaw: async () => raw,
            isPendingShed: () => false,
            shedAwaitingActivation: () => null,
            snapshot: () => ({ facilities: [], serverTime: clock.nowSec * 1000 }),
            inventory: bag => (bag.bag?.physical_items || bag.physical_items || []).map(item => ({ ...item, locked: !!item.is_locked, can: item.can || canMap.get(Number(item.id)) })),
            catalog: async () => ({ goods: [] }),
            market: async () => ({ opened: true, present: true, periodDay: '1', roundIndex: 1, goods: marketGoods }),
            readMarketRotation: async () => ({ period_day: '1', round_index: 1, shop_start_time: clock.nowSec - 60, shop_end_time: clock.nowSec + 3600, present: true }),
            balance,
        },
        './model': { cubMap: new Map(), canMap, quantity: value => value == null ? '0' : String(value) },
        './actions': { prepareAction, operate },
        './book': { getGiantBookEntries: async () => [] },
        './giant-book-target': { selectGiantBookTarget: () => null, resolveRanchAnimalStrategy: () => 'level' },
        '../automation-budget': { automationBudget: () => null },
        '../../utils/utils': { getServerTimeSec: () => clock.nowSec, log() {}, randomDelay: async () => {} },
        '../../config/gameConfig': { getShopGoodsById: () => null },
        './operation-state': { forCurrentAccount: () => ({ reserved: () => 0 }) },
        './context': { getAmbientSendContext: () => null, runWithSendContext: (_ctx, fn) => fn() },
        './daily': {
            getDateKey: () => '2026-12-28',
            getTaskRoutineState: () => ({ doneToday: true, nextCheckAt: 0 }),
            getShareRoutineState: () => ({ doneToday: true, nextCheckAt: 0 }),
            getBenefitRoutineState: () => ({ doneToday: true, nextCheckAt: 0 }),
            markTasksChanged() {}, claimTasks: async () => {}, claimShare: async () => {}, claimBenefit: async () => {},
        },
        './friends': interactions,
        './friend-roster': {
            getRanchFriendList: async () => options.friends || [],
            refreshRanchFriendStatus: async friends => friends.map(friend => friend.gid),
        },
        '../friend/gid-manager': { postToMaster: () => true },
        '../friend/visit-strategy': { inFriendQuietHours: () => false },
    });

    const run = () => routine.run({ force: true, farmDeadline: () => Infinity, canContinue: () => true });
    return { routine, run, clock, balances, bagItems, marketGoods, writes, visits, available };
}

test('pinecone gold switch defaults off, legacy total switch migrates only fertilizer switches', () => {
    const {
        RANCH_AUTOMATION_DEFAULTS, RANCH_MARKET_SWITCH_BY_CURRENCY, RANCH_MARKET_SWITCH_KEYS,
        migrateRanchMarketAutomation, isRanchMarketEnabled, isRanchMarketCurrencyEnabled, normalizeRanchSetting,
    } = configModule;
    assert.equal(RANCH_AUTOMATION_DEFAULTS.ranch_market_pinecone_gold, false);
    assert.deepEqual([...RANCH_MARKET_SWITCH_BY_CURRENCY[1008]], ['ranch_market_organic_pinecone', 'ranch_market_pinecone_gold']);
    assert.ok(RANCH_MARKET_SWITCH_KEYS.includes('ranch_market_pinecone_gold'));

    const migrated = migrateRanchMarketAutomation({ ranch_market_organic: true });
    assert.equal(migrated.ranch_market_organic_poop, true);
    assert.equal(migrated.ranch_market_organic_pinecone, true);
    assert.equal(migrated.ranch_market_pinecone_gold, undefined);
    assert.equal(isRanchMarketEnabled({ ranch_market_organic: true, ranch_market_pinecone_gold: true }), true);
    assert.equal(isRanchMarketEnabled({ ranch_market_organic: true }), true);
    assert.equal(isRanchMarketEnabled({ ranch_market_organic_poop: false, ranch_market_organic_pinecone: false, ranch_market_pinecone_gold: false }), false);
    assert.equal(isRanchMarketCurrencyEnabled(1008, { ranch_market_organic: true, ranch_market_pinecone_gold: false }), true);
    assert.equal(isRanchMarketCurrencyEnabled(1008, { ranch_market_organic_pinecone: false, ranch_market_pinecone_gold: true }), true);
    assert.equal(isRanchMarketCurrencyEnabled(1008, { ranch_market_organic_pinecone: false, ranch_market_pinecone_gold: false }), false);
    assert.equal(normalizeRanchSetting('ranch_market_pinecone_gold', true), true);
    assert.throws(() => normalizeRanchSetting('ranch_market_pinecone_gold', 'true'), /布尔/);
});

test('account defaults and normalizeAccountConfig wire gift and market switches safely', () => {
    const { DEFAULT_ACCOUNT_CONFIG, normalizeAccountConfig } = loadTsSrc('src/models/store/shared-state.ts');
    assert.equal(DEFAULT_ACCOUNT_CONFIG.automation.open_companion_gift, true);
    assert.equal(DEFAULT_ACCOUNT_CONFIG.automation.ranch_open_shiny_gift, true);
    assert.equal(DEFAULT_ACCOUNT_CONFIG.automation.ranch_market_pinecone_gold, false);
    assert.equal(DEFAULT_ACCOUNT_CONFIG.automation.ranch_check_max_minutes, 0);
    const cfg = normalizeAccountConfig({ automation: { ranch_market_organic: true } });
    assert.equal(cfg.automation.ranch_market_organic_poop, true);
    assert.equal(cfg.automation.ranch_market_organic_pinecone, true);
    assert.equal(cfg.automation.ranch_market_pinecone_gold, false);
    assert.equal(normalizeAccountConfig({ automation: { open_companion_gift: false } }).automation.open_companion_gift, false);
});

test('market exchanges pinecone fertilizer before pinecone gold and gold runs when fertilizer switch off', async () => {
    const marketGoods = [
        { id: '401', price: { id: 1008, count: '80' }, reward: { id: 1007, name: '金券', count: '40000' }, available: true, remaining: 5 },
        { id: 'f8', price: { id: 1008, count: '40' }, reward: { id: 80013, name: '有机化肥8h', count: '1' }, available: true, remaining: 5 },
    ];
    const both = createAutomationHarness({
        auto: {
            ranch_market_organic_poop: false,
            ranch_market_organic_pinecone: true,
            ranch_market_pinecone_gold: true,
        },
        balances: { 1008: 300 },
        marketGoods,
    });
    await both.run();
    assert.deepEqual(both.writes.filter(row => row.action === 'exchange').map(row => [row.input.goodsId, row.input.count]), [
        ['f8', 5], // 200 松果先换化肥
        ['401', 1], // 剩余 100 松果再换 1 次金券（80 松果）
    ]);

    const goldOnly = createAutomationHarness({
        auto: {
            ranch_market_organic_pinecone: false,
            ranch_market_pinecone_gold: true,
        },
        balances: { 1008: 200 },
        marketGoods: marketGoods.map(good => ({ ...good, reward: { ...good.reward }, remaining: 5 })),
    });
    await goldOnly.run();
    assert.deepEqual(goldOnly.writes.filter(row => row.action === 'exchange').map(row => [row.input.goodsId, row.input.count]), [['401', 2]]);
});

test('canBucketId maps feed types and full bucket memory skips retries until seconds drop', async () => {
    const attempts = [];
    const h = createAutomationHarness({
        auto: { ranch_fill_cans: true },
        bagItems: [
            { id: 80021, uid: '11', count: '2', is_locked: false },
            { id: 80031, uid: '12', count: '2', is_locked: false },
            { id: 80021, uid: '13', count: '1', is_locked: true },
        ],
        balances: { 7003: 3_599_999, 7004: 3_599_999, 80021: 3, 80031: 2 },
        operate: async (action, input) => {
            if (action === 'useCan') {
                attempts.push(input);
                throw Object.assign(new Error('罐头容器已达到上限'), { code: 1003002 });
            }
            return { status: 'confirmed', costs: [], rewards: [] };
        },
    });
    assert.equal(h.routine.canBucketId(80021), 7003);
    assert.equal(h.routine.canBucketId(80031), 7004);
    await h.run();
    assert.deepEqual(attempts.map(row => row.itemId), [80021, 80031], '首轮两个桶各试一次，锁定堆跳过');

    await h.run();
    assert.equal(attempts.length, 2, '桶内秒数未下降时跨轮不再空打 1003002');

    h.balances.set(7003, 3_599_000n);
    await h.run();
    assert.deepEqual(attempts.map(row => row.itemId), [80021, 80031, 80021], '普通桶喂养消耗后解除记忆重试，有机桶仍跳过');

    h.routine.resetSchedule();
    await h.run();
    assert.deepEqual(attempts.map(row => row.itemId), [80021, 80031, 80021, 80021, 80031], 'resetSchedule 清空两个桶的满桶记忆后各再试一次');
});

test('shiny gift phase opens unlocked 300001 stacks from ranch bag via useItem action', async () => {
    const h = createAutomationHarness({
        auto: { ranch_open_shiny_gift: true },
        bagItems: [
            { id: 300001, uid: '901', count: '3', is_locked: false },
            { id: 300001, uid: '902', count: '1', is_locked: true },
            { id: 300002, uid: '903', count: '1', is_locked: false },
        ],
    });
    await h.run();
    assert.deepEqual(h.writes.filter(row => row.action === 'useItem').map(row => [row.action, row.input.uid, row.input.count]), [
        ['useItem', '901', 3],
    ]);
});

test('friend patrol sorts by bigFarmLevel desc, keeps ties and resets on Beijing midnight', async () => {
    const daySec = 86_400;
    const roster = [
        { gid: 1, name: 'A', bigFarmLevel: 40, canSteal: false, canMidwife: false, canHelp: false },
        { gid: 2, name: 'B', bigFarmLevel: 70, canSteal: false, canMidwife: false, canHelp: false },
        { gid: 3, name: 'C', bigFarmLevel: 70, canSteal: false, canMidwife: false, canHelp: false },
        { gid: 4, name: 'D', bigFarmLevel: 0, canSteal: false, canMidwife: false, canHelp: false },
        { gid: 5, name: 'E', bigFarmLevel: 55, canSteal: false, canMidwife: false, canHelp: false },
    ];
    const h = createAutomationHarness({
        auto: { ranch_friend_enabled: true, ranch_stroke: true },
        friends: roster,
        nowSec: daySec * 20_000,
    });
    await h.run();
    assert.deepEqual(h.visits, [2, 3, 5], '第一轮按等级从高到低摸三位，同等级保持名单顺序');
    h.visits.length = 0;
    await h.run();
    assert.deepEqual(h.visits, [1, 4, 2], '同一游戏日内顺延轮询');
    h.visits.length = 0;
    h.clock.nowSec = daySec * 20_001;
    await h.run();
    assert.deepEqual(h.visits, [2, 3, 5], '跨北京时间零点后重新从最高等级开始');
});

test('ranch_check_max_minutes validation and random interval wire nextCheckAt and daily taskCheckMs', async () => {
    const { ranchCheckIntervalMs, normalizeRanchSetting } = configModule;
    assert.equal(normalizeRanchSetting('ranch_check_max_minutes', 0), 0);
    assert.equal(normalizeRanchSetting('ranch_check_max_minutes', 60), 60);
    for (const bad of [-1, 61, 1.5, 'abc']) assert.throws(() => normalizeRanchSetting('ranch_check_max_minutes', bad));

    assert.equal(ranchCheckIntervalMs({ ranch_check_minutes: 5 }), 300_000, '老配置只设 min 时行为完全不变');
    assert.equal(ranchCheckIntervalMs({ ranch_check_minutes: 5, ranch_check_max_minutes: 0 }, () => 0.99), 300_000);
    assert.equal(ranchCheckIntervalMs({ ranch_check_minutes: 5, ranch_check_max_minutes: 5 }, () => 0.99), 300_000);
    assert.equal(ranchCheckIntervalMs({ ranch_check_minutes: 5, ranch_check_max_minutes: 10 }, () => 0), 300_000);
    assert.equal(ranchCheckIntervalMs({ ranch_check_minutes: 5, ranch_check_max_minutes: 10 }, () => 0.999999), 600_000);

    const savedRandom = Math.random;
    try {
        Math.random = () => 0;
        const low = createAutomationHarness({ auto: { ranch_open_shiny_gift: true, ranch_check_minutes: 2, ranch_check_max_minutes: 10 } });
        await low.run();
        const lowDelay = low.routine.getRoutineState().nextCheckAt - Date.now();
        assert.ok(lowDelay > 90_000 && lowDelay <= 130_000, `random=0 取 min=2 分钟，实际 ${lowDelay}`);

        Math.random = () => 0.999999;
        const high = createAutomationHarness({ auto: { ranch_open_shiny_gift: true, ranch_check_minutes: 2, ranch_check_max_minutes: 10 } });
        await high.run();
        const highDelay = high.routine.getRoutineState().nextCheckAt - Date.now();
        assert.ok(highDelay > 540_000 && highDelay <= 610_000, `random≈1 取 max=10 分钟，实际 ${highDelay}`);
    } finally {
        Math.random = savedRandom;
    }

    // daily.ts 的 taskCheckMs 同样走区间助手（max=0 固定 min）。
    const dailyModule = loadTsSrc('src/services/ranch/daily.ts', {
        './transport': { isUnlocked: () => true },
        './actions': { prepareAction: async () => ({ skipped: true }), operate: async () => ({}) },
        './daily-share': { getState: () => ({ dateKey: 'd1', claimed: false }) },
        './daily-benefit': { claim: async () => ({}), getCachedState: () => null },
        '../../utils/utils': { log() {} },
        '../../models/store': { getAutomation: () => ({ ranch_check_minutes: 3, ranch_check_max_minutes: 0 }) },
        '../../config/ranch-automation': configModule,
    });
    await dailyModule.claimTasks();
    const delay = dailyModule.getTaskRoutineState().nextCheckAt - Date.now();
    assert.ok(delay > 170_000 && delay <= 180_000, `daily taskCheckMs 固定 3 分钟，实际 ${delay}`);
});
