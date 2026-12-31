const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');
const vm = require('node:vm');

const TS_COMPILER_OPTIONS = { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true };
if (!require.extensions['.ts']) {
    require.extensions['.ts'] = (mod, filename) => {
        const output = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: TS_COMPILER_OPTIONS }).outputText;
        mod._compile(output, filename);
    };
}

// 直接从 src 加载 TS，避免测试写入 core/dist。
function loadSrc(relativePath, overrides = {}) {
    const filepath = path.resolve(__dirname, '..', relativePath);
    const output = ts.transpileModule(fs.readFileSync(filepath, 'utf8'), { compilerOptions: TS_COMPILER_OPTIONS }).outputText;
    const localRequire = createRequire(filepath);
    const mod = { exports: {} };
    new Function('require', 'module', 'exports', output)(
        name => Object.hasOwn(overrides, name) ? overrides[name] : localRequire(name),
        mod,
        mod.exports,
    );
    return mod.exports;
}

const { PlantPhase } = require('../dist/config/config');
const realLandAnalysis = require('../dist/services/farm/land-analysis');
const { getServerTimeSec } = require('../dist/utils/utils');
const { DEFAULT_ACCOUNT_CONFIG, globalConfig, normalizeAccountConfig } = require('../dist/models/store/shared-state');
const { applyConfigSnapshot, ensureAccountConfig, getAccountConfigSnapshot } = require('../dist/models/store/account-config');

function load(relativePath, overrides) {
    const filepath = require.resolve(relativePath);
    const localRequire = createRequire(filepath);
    const module = { exports: {} };
    vm.runInNewContext(fs.readFileSync(filepath, 'utf8'), {
        exports: module.exports, module, require: name => Object.hasOwn(overrides, name) ? overrides[name] : localRequire(name),
    });
    return module.exports;
}

function growingLand(id, time, options = {}) {
    const now = getServerTimeSec();
    return {
        id, unlocked: true, level: options.level ?? 1, master_land_id: options.masterId ?? 0,
        plant: { id: 2020002, left_inorc_fert_times: options.remaining ?? 1, phases: [
            { phase: PlantPhase.GERMINATION, begin_time: now - 100 },
            { phase: PlantPhase.MATURE, begin_time: now + time },
        ] },
    };
}

test('manual land upgrade acts only on the requested eligible land', async () => {
    const calls = [];
    const status = { harvestable: [], needWeed: [], needBug: [], needWater: [], needInteractionCleanup: [],
        dead: [], empty: [], unlockable: [2], upgradable: [1, 3], growing: [] };
    const { runFarmOperation } = loadSrc('src/services/farm/scheduler.ts', {
        '../../models/store': { getAutomation: () => ({}), isAutomationOn: () => false },
        '../../utils/network': { getUserState: () => ({ gid: 1 }), networkEvents: { emit() {} } },
        '../../utils/utils': { toNum: Number, log() {}, logWarn() {} },
        '../stats': { recordOperation() {} },
        './api': {
            getAllLands: async () => ({ lands: [{ id: 1 }, { id: 2 }, { id: 3 }] }),
            upgradeLand: async id => { calls.push(`upgrade:${id}`); return { land: { level: 2 } }; },
            unlockLand: async id => { calls.push(`unlock:${id}`); },
        },
        './land-analysis': { ...realLandAnalysis, analyzeLands: () => status, getCleanableFarmSocialEventItemIds: () => [] },
    });
    await runFarmOperation('upgrade', 1, true);
    await runFarmOperation('upgrade', 2, true);
    await assert.rejects(runFarmOperation('upgrade', 4, true), /当前不可解锁或升级/);
    assert.deepEqual(calls, ['upgrade:1', 'unlock:2']);
});

test('new accounts default to no fertilizer and existing strategies round-trip unchanged', () => {
    const accountId = '__farm_ripening_test__';
    try {
        assert.equal(DEFAULT_ACCOUNT_CONFIG.automation.fertilizer, 'none');
        assert.equal(ensureAccountConfig(accountId, { persist: false }).automation.fertilizer, 'none');
        for (const mode of ['smart', 'both', 'normal', 'organic', 'none', 'normal_ripen', 'organic_ripen']) {
            const automation = { fertilizer: mode, fertilizer_smart_seconds: 450 };
            assert.equal(normalizeAccountConfig({ automation }).automation.fertilizer, mode);
            applyConfigSnapshot({ automation }, { accountId, persist: false });
            const saved = getAccountConfigSnapshot(accountId).automation;
            assert.equal(saved.fertilizer, mode);
            assert.equal(saved.fertilizer_smart_seconds, 450);
        }
        applyConfigSnapshot({ automation: { fertilizer: 'invalid' } }, { accountId, persist: false });
        assert.equal(getAccountConfigSnapshot(accountId).automation.fertilizer, 'organic_ripen');
    } finally {
        delete globalConfig.accountConfigs[accountId];
    }
});

test('ripening selects only configured land types and sends one batch of the chosen fertilizer', async () => {
    const calls = [];
    const { runRipeningFertilizer } = loadSrc('src/services/farm/ripening.ts', {
        './api': {
            getAllLands: async () => assert.fail('reuse supplied snapshot'),
            fertilizeBatch: async (ids, fertilizer) => {
                calls.push([fertilizer, ...ids]);
                return { land: [...ids.map(id => ({ id })), { id: 99 }] };
            },
            fertilizeOrganicLoop: async () => assert.fail('smart ripening must batch once, not loop'),
        },
        '../stats': { recordOperation() {} },
        '../../utils/utils': { toNum: value => Number(value) || 0, log() {} },
    });
    const lands = [
        growingLand(1, 120), growingLand(2, 240, { remaining: 0 }), growingLand(3, 600),
        growingLand(4, 120, { level: 4 }), growingLand(5, 120, { masterId: 1 }),
    ];
    const config = { fertilizer_land_types: ['normal'], fertilizer_smart_seconds: 300 };
    assert.equal(await runRipeningFertilizer({ ...config, fertilizer: 'none' }, lands), 0);
    assert.equal(await runRipeningFertilizer({ ...config, fertilizer: 'normal_ripen' }, lands), 1);
    assert.equal(await runRipeningFertilizer({ ...config, fertilizer: 'organic_ripen' }, lands), 2);
    assert.equal(await runRipeningFertilizer({ ...config, fertilizer: 'smart' }, lands), 2);
    assert.equal(await runRipeningFertilizer({ ...config, fertilizer: 'organic_ripen', fertilizer_land_types: [] }, lands), 0);
    assert.deepEqual(calls, [[1011, 1], [1012, 1, 2], [1012, 1, 2]]);
});

test('smart mode no longer ripens immediately on setting-save / skipNormal path', async () => {
    const { runFertilizerByConfig } = loadSrc('src/services/farm/planting.ts', {
        '../../models/store': { getAutomation: () => ({ fertilizer: 'smart' }) },
        './api': {
            fertilize: async () => assert.fail('skipNormal must not fertilize normal'),
            fertilizeBatchAuto: async () => assert.fail('skipNormal must not fertilize normal'),
            fertilizeOrganicLoop: async () => assert.fail('skipNormal must not trigger ripening'),
        },
        './ripening': { isRipeningOnlyMode: mode => mode === 'normal_ripen' || mode === 'organic_ripen' },
    });
    const result = await runFertilizerByConfig([], { skipNormal: true });
    assert.equal(result.normal, 0);
    assert.equal(result.organic, 0);
});

test('ripening-only modes do not spend fertilizer in sowing or multi-season top-up', async () => {
    for (const fertilizer of ['normal_ripen', 'organic_ripen']) {
        const { runFertilizerByConfig } = load('../dist/services/farm/planting', {
            '../../models/store': { getAutomation: () => ({ fertilizer }) },
            './api': {
                getAllLands: async () => assert.fail('ripening-only mode must not read at sowing'),
                fertilize: async () => assert.fail('ripening-only mode must not fertilize at sowing'),
                fertilizeOrganicLoop: async () => assert.fail('ripening-only mode must not fertilize at sowing'),
            },
        });
        for (const reason of ['normal', 'multi_season']) {
            const result = await runFertilizerByConfig([1], { reason });
            assert.equal(result.normal + result.organic, 0);
        }
    }
});

test('patrol reuses its land read and rechecks once for harvest only after successful ripening', async () => {
    for (const successful of [false, true]) {
        const calls = [];
        const land = growingLand(1, 120);
        const status = { harvestable: [], needWeed: [], needBug: [], needWater: [], needInteractionCleanup: [],
            dead: [], empty: [], unlockable: [], upgradable: [], growing: [1] };
        const { runFarmOperation } = loadSrc('src/services/farm/scheduler.ts', {
            '../../models/store': { getAutomation: () => ({ fertilizer: 'normal_ripen' }), isAutomationOn: () => false },
            '../../utils/network': { getUserState: () => ({ gid: 1 }), networkEvents: { emit() {} } },
            '../../utils/utils': { toNum: Number, log() {}, logWarn() {}, async randomDelay(min, max) { calls.push([min, max]); } },
            '../stats': { recordOperation() {} },
            './api': {
                getAllLands: async () => { calls.push('read'); return { lands: [land] }; },
                harvest: async ids => { calls.push(`harvest:${ids.join(',')}`); return {}; },
            },
            './land-analysis': {
                ...realLandAnalysis,
                analyzeLands: () => calls.includes('ripen') ? { ...status, harvestable: [1] } : status,
            },
            './ripening': {
                isRipeningOnlyMode: mode => mode === 'normal_ripen',
                runRipeningFertilizer: async (config, lands) => {
                    assert.equal(config.fertilizer, 'normal_ripen');
                    assert.equal(lands[0], land);
                    calls.push('ripen');
                    return Number(successful);
                },
            },
        });
        assert.equal((await runFarmOperation('all', null, true)).hadWork, successful);
        assert.deepEqual(calls, successful ? ['read', 'ripen', [500, 800], 'read', 'harvest:1'] : ['read', 'ripen']);
    }
});

test('ripened harvest clears the leftovers and replants in the same cycle', async () => {
    for (const removable of [[1], []]) {
        const calls = [];
        const land = growingLand(1, 120);
        const status = { harvestable: [], needWeed: [], needBug: [], needWater: [], needInteractionCleanup: [],
            dead: [], empty: [], unlockable: [], upgradable: [], growing: [1] };
        const { runFarmOperation } = loadSrc('src/services/farm/scheduler.ts', {
            '../../models/store': { getAutomation: () => ({ fertilizer: 'normal_ripen' }), isAutomationOn: () => false },
            '../../utils/network': { getUserState: () => ({ gid: 1 }), networkEvents: { emit() {} } },
            '../../utils/utils': { toNum: Number, log() {}, logWarn() {}, randomDelay: async () => {} },
            '../stats': { recordOperation() {} },
            './api': {
                getAllLands: async () => { calls.push('read'); return { lands: [land] }; },
                harvest: async () => { calls.push('harvest'); return {}; },
            },
            './land-analysis': {
                ...realLandAnalysis,
                analyzeLands: () => calls.includes('ripen') ? { ...status, harvestable: [1] } : status,
                resolveRemovableHarvestedLands: async () => ({ removable: [...removable], growing: [] }),
            },
            './ripening': {
                isRipeningOnlyMode: mode => mode === 'normal_ripen',
                runRipeningFertilizer: async () => { calls.push('ripen'); return 1; },
            },
            './planting': {
                // 只有催熟收获后的这次补种会带死地，其它入口一律不种。
                autoPlantEmptyLands: async (dead, empty) => {
                    calls.push(`plant:dead=${dead.join(',')}|empty=${empty.length}`);
                    return { plantedLands: dead };
                },
                getRemainingPlantDelayMs: () => 0,
                runFertilizerByConfig: async () => ({ normal: 0, organic: 0 }),
            },
        });
        const result = await runFarmOperation('all', null, true);
        // getAllLands 同时服务巡田与收获后补拉，这里只关心「收获之后是否立刻铲除+补种」。
        assert.deepEqual(calls, removable.length
            ? ['read', 'ripen', 'read', 'harvest', 'plant:dead=1|empty=0']
            : ['read', 'ripen', 'read', 'harvest']);
        assert.equal(result.actions.includes('种植1'), removable.length > 0);
    }
});
