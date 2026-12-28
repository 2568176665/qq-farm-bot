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

function loadApiWithSend(sendMsgAsync) {
    const types = {
        FertilizeRequest: {
            create: value => value,
            encode: value => ({ finish: () => Uint8Array.from(value.land_ids) }),
        },
        FertilizeReply: { decode: body => body.reply },
    };
    return loadTsSrc('src/services/farm/api.ts', {
        '../../utils/network': { sendMsgAsync, getUserState: () => ({ gid: 1001 }), networkEvents: { emit() {} } },
        '../../utils/proto': { types },
        '../../utils/utils': {
            toLong: value => Number(value), toNum: value => Number(value) || 0,
            sleep: async () => {}, randomDelay: async () => {}, log() {}, logWarn() {},
        },
    });
}

test('fertilizeBatchAuto submits one Fertilize request and counts updated target lands', async () => {
    const requests = [];
    const api = loadApiWithSend(async (service, method, body) => {
        requests.push({ service, method, body: [...body] });
        return { body: { reply: { land: [{ id: 2 }, { id: 99 }] } } };
    });
    assert.equal(await api.fertilizeBatchAuto([], 1011), 0);
    assert.equal(await api.fertilizeBatchAuto([1, 2, 3], 1011, true), 1);
    assert.deepEqual(requests, [{ service: 'gamepb.plantpb.PlantService', method: 'Fertilize', body: [1, 2, 3] }]);
});

test('fertilizeBatchAuto handles skippable and fatal errors with aligned propagation semantics', async () => {
    let error = Object.assign(new Error('land busy'), { code: 1001024 });
    const api = loadApiWithSend(async () => { throw error; });
    assert.equal(await api.fertilizeBatchAuto([1], 1011, true), 0, '1001024 地块不可施即使 propagateErrors 也跳过');

    error = new Error('timeout after send');
    assert.equal(await api.fertilizeBatchAuto([1], 1011, false), 0);
    await assert.rejects(api.fertilizeBatchAuto([1], 1011, true), /timeout after send/);
});

test('smart sowing fertilizer uses one normal fertilizeBatchAuto batch and leaves ripening to patrol', async () => {
    const calls = [];
    const { runFertilizerByConfig } = loadTsSrc('src/services/farm/planting.ts', {
        '../../models/store': {
            getAutomation: () => ({ fertilizer: 'smart', fertilizer_land_types: ['normal'] }),
        },
        './api': {
            getAllLands: async () => ({ lands: [{ id: 1, level: 1 }, { id: 2, level: 1 }] }),
            fertilizeBatchAuto: async (ids, fertilizerId, propagate) => {
                calls.push(['batchAuto', [...ids], fertilizerId, propagate]);
                return ids.length;
            },
            fertilize: async () => assert.fail('smart 普通肥不得再走逐块 fertilize'),
            fertilizeOrganicLoop: async () => assert.fail('smart 不得在种植施肥阶段跑有机循环催熟'),
        },
        './land-analysis': {
            ALL_FERTILIZER_LAND_TYPES: ['normal'],
            normalizeFertilizerLandTypes: value => value || [],
            formatFertilizerLandTypes: value => value,
            filterLandIdsByTypes: ids => ids,
            filterLandIdsForNormalFertilizer: ids => ids,
            getOrganicFertilizerTargetsFromLands: () => [],
            getLandTypeByLevel: () => 'normal',
        },
        './ripening': { isRipeningOnlyMode: mode => mode === 'normal_ripen' || mode === 'organic_ripen' },
        '../stats': { recordOperation() {} },
    });
    const result = await runFertilizerByConfig([1, 2], { reason: 'normal', propagateErrors: true });
    assert.deepEqual(result, { normal: 2, organic: 0 });
    assert.deepEqual(calls, [['batchAuto', [1, 2], 1011, true]]);
});

test('patrol harvests immediately after successful ripening before any planting step', () => {
    const source = fs.readFileSync(path.join(__dirname, '../src/services/farm/scheduler.ts'), 'utf8');
    const block = source.match(/const count = await runRipeningFertilizer\([\s\S]*?\n\s*\}\n\s*\} catch/);
    assert.ok(block, '巡田存在催熟结果分支');
    assert.match(block[0], /if \(count > 0\) \{[\s\S]*await harvestMatureOwnLandsOnce\(/);
});
