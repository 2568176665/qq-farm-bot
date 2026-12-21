const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const test = require('node:test');
const vm = require('node:vm');

const { loadProto, types } = require('../dist/utils/proto');
const {
    applyConfigSnapshot,
    getConfigSnapshot,
    getPlantingLandOverrides,
    getTwoByTwoRegion,
    _test: storeTest,
} = require('../dist/models/store');
const { globalConfig } = require('../dist/models/store/shared-state');
const { buildPlantingLayouts, getLandTypeByLevel } = require('../dist/services/farm/land-analysis');
const { resetRegisteredLayouts, selectFutureLayoutReservation } = require('../dist/services/farm/layout-reservation');

const { normalizePlantingLandOverrides, normalizeTwoByTwoRegion } = storeTest;

const ALL_LAND_IDS = Array.from({ length: 24 }, (_, idx) => idx + 1);

function loadIsolatedPlantingModule({
    overrides = {},
    twoByTwoRegion = { enabled: false, landIds: [] },
    strategy = 'preferred',
    preferredSeed = 20002,
    gold = 100000,
    level = 50,
    bagSeeds = [],
    seedPriority = false,
    windows = [],
    shopGoods = [],
    lands = [],
    onPlantCalls = [],
    onBuyCalls = [],
} = {}) {
    const file = require.resolve('../dist/services/farm/planting');
    const localRequire = createRequire(file);
    const mod = { exports: {} };
    const state = { gold, level, gid: 1001 };

    const mockStore = {
        getPreferredSeed: () => preferredSeed,
        getAutomation: () => ({ fertilizer: 'none', qingmei_seed_priority: seedPriority }),
        getPlantingStrategy: () => strategy,
        getBagSeedPriority: () => [],
        getBagSeedMultiLandReservationEnabled: () => false,
        getBagSeedLandTypes: () => ({}),
        getBagSeedDefaultLandTypes: () => [],
        getBagSeedFallbackStrategy: () => 'level',
        getPlantDelaySeconds: () => 0,
        getPlantingLandOverrides: () => overrides,
        getTwoByTwoRegion: () => twoByTwoRegion,
    };

    const mockNetwork = {
        getUserState: () => state,
        getWsErrorState: () => null,
        sendMsgAsync: async (_svc, method, body) => {
            if (method === 'Plant') {
                const decoded = types.PlantRequest.decode(body);
                const reqItem = decoded.items[0];
                const seedId = Number(reqItem.seed_id);
                const landIds = reqItem.land_ids.map(Number);
                onPlantCalls.push({ seedId, landIds });
                const replyBody = types.PlantReply.encode({
                    land: landIds.map((id, index) => ({
                        id,
                        unlocked: true,
                        master_land_id: index === 0 ? 0 : landIds[0],
                        slave_land_ids: index === 0 ? landIds.slice(1) : [],
                        plant: { id: seedId, phases: [{ phase: 1 }] },
                    })),
                }).finish();
                return { body: replyBody };
            }
            return { body: Buffer.alloc(0) };
        },
    };

    const mockApi = {
        getAllLands: async () => ({ lands }),
        getShopInfo: async () => ({ goods_list: shopGoods }),
        buyGoods: async (goodsId, count, price) => {
            onBuyCalls.push({ goodsId, count, price });
            const goods = shopGoods.find(item => Number(item.id) === Number(goodsId));
            return {
                get_items: [{ id: goods ? goods.item_id : 0, count }],
                cost_items: [{ id: 1001, count: count * price }],
            };
        },
        removePlant: async () => ({}),
        fertilize: async () => ({}),
        fertilizeOne: async () => ({}),
        fertilizeOrganicLoop: async () => ({}),
        decodeChangedLands: (Type, body) => Type.decode(body),
    };

    vm.runInNewContext(fs.readFileSync(file, 'utf8'), {
        exports: mod.exports,
        module: mod,
        Buffer,
        Date,
        Map,
        Math,
        Number,
        Object,
        Set,
        Promise,
        require: (name) => {
            if (name === '../../models/store') return mockStore;
            if (name === '../../utils/network') return mockNetwork;
            if (name === '../activity-windows') return { getActivityWindows: async () => windows };
            if (name === '../warehouse') return { getBagSeeds: async () => bagSeeds };
            if (name === './api') return mockApi;
            if (name === '../stats') return { recordOperation: () => {} };
            if (name === '../career') return { getCareerInfoOrNull: async () => null };
            return localRequire(name);
        },
    });

    return { planting: mod.exports, state };
}

test('normalizePlantingLandOverrides keeps canonical types, maps aliases and drops invalid entries', () => {
    const normalized = normalizePlantingLandOverrides({
        blue: { seedId: 20001 },
        purple: { seedId: '20002' },
        gold: { seedId: -5 },
        black: {},
        normal: { seedId: 0 },
        unknown: { seedId: 20003 },
        'blue-crystal': { seedId: 20004 },
    });

    assert.deepEqual(normalized, {
        'blue-crystal': { seedId: 20004 },
        'purple-gold': { seedId: 20002 },
    });
});

test('normalizeTwoByTwoRegion dedupes valid 1..24 land ids and normalizes enabled boolean', () => {
    assert.deepEqual(normalizeTwoByTwoRegion({ enabled: 1, landIds: [6, 5, 6, 0, 25, '2'] }), {
        enabled: true,
        landIds: [2, 5, 6],
    });
    assert.deepEqual(normalizeTwoByTwoRegion(null), {
        enabled: false,
        landIds: [],
    });
});

test('per-account plantingLandOverrides and twoByTwoRegion persist in snapshot and isolate accounts', () => {
    const accountId = '__test_land_overrides_account__';
    const otherId = '__test_land_overrides_other__';
    try {
        applyConfigSnapshot({
            plantingLandOverrides: { blue: { seedId: 20129 }, normal: { seedId: 20130 } },
            twoByTwoRegion: { enabled: true, landIds: [1, 2, 5, 6] },
        }, { accountId, persist: false });

        assert.deepEqual(getPlantingLandOverrides(accountId), {
            'blue-crystal': { seedId: 20129 },
            normal: { seedId: 20130 },
        });
        assert.deepEqual(getTwoByTwoRegion(accountId), { enabled: true, landIds: [1, 2, 5, 6] });

        assert.deepEqual(getPlantingLandOverrides(otherId), {});
        assert.deepEqual(getTwoByTwoRegion(otherId), { enabled: false, landIds: [] });

        const snap = getConfigSnapshot(accountId);
        assert.deepEqual(snap.plantingLandOverrides, {
            'blue-crystal': { seedId: 20129 },
            normal: { seedId: 20130 },
        });
        assert.deepEqual(snap.twoByTwoRegion, { enabled: true, landIds: [1, 2, 5, 6] });
    } finally {
        delete globalConfig.accountConfigs[accountId];
        delete globalConfig.accountConfigs[otherId];
    }
});

test('getLandTypeByLevel maps land levels 1..6 to canonical types', () => {
    assert.equal(getLandTypeByLevel(1), 'normal');
    assert.equal(getLandTypeByLevel(2), 'red');
    assert.equal(getLandTypeByLevel(3), 'black');
    assert.equal(getLandTypeByLevel(4), 'gold');
    assert.equal(getLandTypeByLevel(5), 'purple-gold');
    assert.equal(getLandTypeByLevel(6), 'blue-crystal');
});

test('buildPlantingLayouts restricts 2x2 layouts by excludedLandIds and regionLandIds without affecting 1x1', () => {
    const all2x2 = buildPlantingLayouts(ALL_LAND_IDS, 2);
    assert.ok(all2x2.length > 1);

    const firstGroupIds = new Set(all2x2[0].landIds);
    const afterExclude = buildPlantingLayouts(ALL_LAND_IDS, 2, { excludedLandIds: firstGroupIds });
    for (const layout of afterExclude) {
        assert.equal(layout.landIds.some(id => firstGroupIds.has(id)), false);
    }

    const regionRestricted = buildPlantingLayouts(ALL_LAND_IDS, 2, { regionLandIds: [1, 2, 5, 6] });
    assert.deepEqual(regionRestricted, [{ anchorLandId: 5, landIds: [5, 6, 1, 2] }]);

    assert.deepEqual(buildPlantingLayouts(ALL_LAND_IDS, 2, { regionLandIds: [] }), []);
    assert.deepEqual(buildPlantingLayouts([3, 4], 1, { regionLandIds: [1, 2], excludedLandIds: [3] }), [
        { anchorLandId: 3, landIds: [3] },
        { anchorLandId: 4, landIds: [4] },
    ]);
});

test('selectFutureLayoutReservation respects twoByTwoRegion restriction', () => {
    resetRegisteredLayouts();
    const reservation = selectFutureLayoutReservation([1, 2, 3, 4], ALL_LAND_IDS, 2, {
        regionLandIds: [5, 6, 9, 10],
    });
    assert.equal(reservation, null);

    const valid = selectFutureLayoutReservation([1, 2], ALL_LAND_IDS, 2, {
        regionLandIds: [1, 2, 5, 6],
    });
    assert.deepEqual(valid, {
        layout: { anchorLandId: 5, landIds: [5, 6, 1, 2] },
        reservedLandIds: [1, 2],
    });
    resetRegisteredLayouts();
});

test('autoPlantEmptyLands plants overridden lands first from bag then shop, and falls back when unaffordable', async () => {
    await loadProto();
    const onPlantCalls = [];
    const onBuyCalls = [];
    const shopGoods = [
        { id: 101, item_id: 20003, price: 100, unlocked: true, conds: [] },
        { id: 102, item_id: 20002, price: 5, unlocked: true, conds: [] },
        { id: 103, item_id: 20004, price: 999999, unlocked: true, conds: [] },
    ];
    const lands = [
        { id: 1, level: 2, unlocked: true }, // red -> override 20003 (1 in bag + buy 1)
        { id: 2, level: 2, unlocked: true }, // red -> override 20003
        { id: 3, level: 4, unlocked: true }, // gold -> override 20004 (too expensive -> fallback to global 20002)
        { id: 4, level: 1, unlocked: true }, // normal -> global 20002
    ];
    const { planting } = loadIsolatedPlantingModule({
        overrides: {
            red: { seedId: 20003 },
            gold: { seedId: 20004 },
        },
        strategy: 'preferred',
        preferredSeed: 20002,
        gold: 500,
        bagSeeds: [{ seedId: 20003, name: '胡萝卜', count: 1, plantSize: 1, requiredLevel: 1 }],
        shopGoods,
        lands,
        onPlantCalls,
        onBuyCalls,
    });

    const res = await planting.autoPlantEmptyLands([], [1, 2, 3, 4], { knownLands: lands });
    assert.deepEqual([...res.plantedLands].sort((a, b) => a - b), [1, 2, 3, 4]);
    assert.deepEqual(onPlantCalls, [
        { seedId: 20003, landIds: [1] },
        { seedId: 20003, landIds: [2] },
        { seedId: 20002, landIds: [3] },
        { seedId: 20002, landIds: [4] },
    ]);
    assert.deepEqual(onBuyCalls, [
        { goodsId: 101, count: 1, price: 100 },
        { goodsId: 102, count: 2, price: 5 },
    ]);
});

test('autoPlantEmptyLands enforces twoByTwoRegion for 2x2 shop crops and rejects out-of-region 2x2', async () => {
    await loadProto();
    const onPlantCalls = [];
    const shopGoods = [
        { id: 201, item_id: 29998, price: 10, unlocked: true, conds: [] }, // 2x2 哈哈南瓜
        { id: 202, item_id: 20002, price: 5, unlocked: true, conds: [] },  // 1x1 fallback
    ];
    const lands = ALL_LAND_IDS.map(id => ({ id, level: 1, unlocked: true }));
    const { planting } = loadIsolatedPlantingModule({
        twoByTwoRegion: { enabled: true, landIds: [9, 10, 13, 14] },
        strategy: 'preferred',
        preferredSeed: 29998,
        gold: 100000,
        shopGoods,
        lands,
        onPlantCalls,
    });

    await planting.autoPlantEmptyLands([], [1, 2, 5, 6, 9, 10, 13, 14], { knownLands: lands });
    // 1,2,5,6 are outside twoByTwoRegion -> 29998 may only plant [13, 14, 9, 10]; [1,2,5,6] fall back to 1x1 20002
    assert.equal(onPlantCalls[0].seedId, 29998);
    assert.deepEqual(onPlantCalls[0].landIds.sort((a, b) => a - b), [9, 10, 13, 14]);
    const fallbackCalls = onPlantCalls.slice(1);
    assert.ok(fallbackCalls.every(c => c.seedId === 20002));
    assert.deepEqual(fallbackCalls.flatMap(c => c.landIds).sort((a, b) => a - b), [1, 2, 5, 6]);
});

test('活动补种仅在开启且活动有效时调整背包种子顺序', async () => {
    const lands = [{ id: 1, level: 1, unlocked: true }];
    for (const [seedPriority, endTime, expected] of [[true, 4102444800, 20017], [false, 4102444800, 20003], [true, 1, 20003]]) {
        const onPlantCalls = [];
        const { planting } = loadIsolatedPlantingModule({
            strategy: 'bag_priority', seedPriority, windows: [{ id: '2026121700', beginTime: 0, endTime }],
            lands, onPlantCalls, bagSeeds: [20003, 20017].map(seedId => ({ seedId, count: 1, plantSize: 1, requiredLevel: 1 })),
        });
        await planting.autoPlantEmptyLands([], [1], { knownLands: lands });
        assert.equal(onPlantCalls[0]?.seedId, expected);
    }
});
