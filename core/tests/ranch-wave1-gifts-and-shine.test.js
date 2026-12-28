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

function createWarehouseHarness() {
    const state = { nowMs: 10_000_000, dateKey: '2026-12-28', bagItems: [], bagReads: 0, uses: [] };
    const types = {
        BagRequest: { create: value => value, encode: () => ({ finish: () => new Uint8Array(0) }) },
        BagReply: { decode: () => { state.bagReads++; return { item_bag: { items: state.bagItems } }; } },
        UseRequest: { create: value => value, encode: value => ({ finish: () => value }) },
        UseReply: { decode: () => ({ items: [{ id: 1007, count: 1 }] }) },
    };
    const warehouse = loadTsSrc('src/services/warehouse.ts', {
        '../config/gameConfig': {
            getFruitName: () => '果实', getPlantByFruitId: () => null, getPlantBySeedId: () => null,
            getItemById: id => ({ id, name: `物品${id}` }), getItemImageById: () => '',
            getSeedImageBySeedId: () => '', getEffectiveSellInfo: () => ({ sellable: false, sells: [] }),
            getMutantEffectsByIds: () => [],
        },
        '../models/store': { isAutomationOn: () => false },
        '../utils/network': {
            sendMsgAsync: async (_service, method, body) => {
                if (method === 'Use') {
                    state.uses.push({ id: Number(body.item.id), uid: Number(body.item.uid), count: Number(body.item.count) });
                    return { body: {} };
                }
                return { body: null };
            },
            networkEvents: { emit() {} },
            getUserState: () => ({ gold: 0, exp: 0 }),
        },
        '../utils/proto': { types },
        '../utils/utils': {
            toLong: value => Number(value), toNum: value => Number(value) || 0, toTimeSec: value => Number(value) || 0,
            log() {}, logWarn() {}, sleep: async () => {}, getSystemDateKey: () => state.dateKey,
        },
        './activity-windows': { getSellConditionContext: async () => ({}) },
        './status': { updateStatusGold() {} },
    });
    return { warehouse, state };
}

test('companion gift silent open has 5-minute empty-bag cooldown, daily completion and lock filtering', async () => {
    const h = createWarehouseHarness();
    const savedNow = Date.now;
    Date.now = () => h.state.nowMs;
    try {
        assert.equal(await h.warehouse.openCompanionGiftPacksSilently(), 0);
        assert.equal(h.state.bagReads, 1);
        assert.equal(await h.warehouse.openCompanionGiftPacksSilently(), 0);
        assert.equal(h.state.bagReads, 1, '冷却内不重复拉背包');

        h.state.nowMs += 5 * 60 * 1000;
        h.state.bagItems = [
            { id: 101351, uid: 55, count: 2, locked: false },
            { id: 101351, uid: 56, count: 3, locked: true },
            { id: 101604, uid: 57, count: 1, locked: false },
        ];
        assert.equal(await h.warehouse.openCompanionGiftPacksSilently(), 2);
        assert.deepEqual(h.state.uses, [{ id: 101351, uid: 55, count: 2 }]);

        h.state.nowMs += 6 * 60 * 1000;
        h.state.bagItems.push({ id: 101351, uid: 58, count: 1, locked: false });
        const readsAfterOpen = h.state.bagReads;
        assert.equal(await h.warehouse.openCompanionGiftPacksSilently(), 0, '当天开过就不再查背包');
        assert.equal(h.state.bagReads, readsAfterOpen);

        h.state.dateKey = '2026-12-29';
        h.state.bagItems = [{ id: 101351, uid: 58, count: 1, locked: false }];
        assert.equal(await h.warehouse.openCompanionGiftPacksSilently(), 1, '跨日重新检查当天新礼包');
        assert.deepEqual(h.state.uses.at(-1), { id: 101351, uid: 58, count: 1 });
    } finally {
        Date.now = savedNow;
    }
});

function createStateHarness({ decorFails = false, friends = [] } = {}) {
    const bag = {
        global_scene_id: 2,
        physical_items: [
            { id: 2060004, uid: 501, count: 1 },
            { id: 2060004, uid: 502, count: 1 },
            { id: 2060005, uid: 600, count: 1 },
        ],
        virtual_items: [],
    };
    const model = require('../src/services/ranch/model.ts');
    const decorEntries = [
        { uid: 501, itemId: 2060004, colorId: 1, colorName: '黄金', tier: 2, tierName: '流光', score: 320 },
        { uid: 502, itemId: 2060004, colorId: 5, colorName: '黑晶', tier: 1, tierName: '微光', score: 120 },
        { uid: null, itemId: 2060004, colorId: 3, colorName: '蓝晶', tier: 3, tierName: '耀光', score: 210 },
    ];
    const state = loadTsSrc('src/services/ranch/state.ts', {
        './friend-roster': { getRanchFriendList: async () => friends },
        './transport': {
            rpc: async method => method === 'bag' ? bag : { facilities: [] },
            inScene: fn => fn({ facilities: [] }),
            isUnlocked: () => true,
        },
        './model': model,
        '../../utils/utils': { getServerTimeSec: () => 1_800_000_000 },
        '../../utils/proto': { types: {} },
        '../automation-lock': { isAutomationTaskRunning: () => false },
        '../../utils/network': { getWs: () => ({}), getUserState: () => ({ gid: 1001 }) },
        '../career': { getCareerInfoOrNull: async () => null },
        './decor': {
            getRanchDecorPanel: async () => {
                if (decorFails) throw new Error('decor unavailable');
                return { entries: decorEntries };
            },
        },
        './operation-state': { forCurrentAccount: () => ({ pending: () => [] }) },
    });
    return state;
}

test('attachBagShine joins by uid, fills numeric defaults and leaves unmatched items untouched', () => {
    const state = createStateHarness();
    const items = [{ uid: '501' }, { uid: '600' }];
    state.attachBagShine(items, [
        { uid: 501 },
        { uid: 0, colorId: 3, colorName: '蓝晶' },
    ]);
    assert.deepEqual(items[0].shine, { colorId: 0, colorName: '', tier: 0, tierName: '', score: 0 });
    assert.equal('shine' in items[1], false);
});

test('bag view merges shine from decor panel and tolerates decor failure; friends view keeps bigFarmLevel', async () => {
    const bagState = await createStateHarness().getState('bag');
    assert.deepEqual(bagState.bag.find(item => item.uid === '501').shine, {
        colorId: 1, colorName: '黄金', tier: 2, tierName: '流光', score: 320,
    });
    assert.equal('shine' in bagState.bag.find(item => item.uid === '600'), false);

    const fallback = await createStateHarness({ decorFails: true }).getState('bag');
    assert.equal(fallback.bag.length, 3);
    assert.ok(fallback.bag.every(item => !('shine' in item)), '装扮面板失败时背包照常返回且无 shine');

    const friendsState = await createStateHarness({
        friends: [{ gid: 3003, name: '好友', bigFarmLevel: 69, canSteal: true }],
    }).getState('friends');
    assert.equal(friendsState.friends[0].bigFarmLevel, 69);
    assert.equal(friendsState.friends[0].gid, '3003');
});
