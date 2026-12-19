const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function loadTransport(loginImpl) {
    const warnings = [];
    let invalidated = 0;
    const socket = {};
    const state = { unlockedSceneIds: [1, 2], globalSceneId: 1 };
    const source = fs.readFileSync(path.join(__dirname, '../src/services/ranch/transport.ts'), 'utf8');
    const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    const box = {
        module: { exports: {} },
        exports: {},
        require: name => ({
            '../../utils/network': {
                getUserState: () => state,
                getWs: () => socket,
                loginGameScene: sceneId => loginImpl(sceneId, state),
                invalidateGameScene: () => { invalidated++; },
            },
            '../../utils/proto': {
                types: {
                    RanchSceneData: { decode: () => ({ homestead_cells: {} }) },
                },
            },
            '../../utils/utils': { logWarn: (_mod, msg) => warnings.push(msg) },
            './context': { getAmbientSendContext: () => null, runWithSendContext: (_ctx, fn) => fn() },
            '../automation-lock': { runExclusiveAutomationTask: (_key, fn) => fn() },
            './model': { error: (c, msg) => Object.assign(new Error(msg), { code: c }) },
        })[name],
    };
    vm.runInNewContext(code, box);
    return { inScene: box.module.exports.inScene, warnings, state, getInvalidated: () => invalidated };
}

test('inScene 恢复原场景首次失败后重试成功，不标记刷新也不杀连接', async () => {
    let restoreAttempts = 0;
    const h = loadTransport(async (sceneId, state) => {
        if (sceneId === 2) {
            state.globalSceneId = 2;
            return { big_farm_scene_ext_data: Buffer.from([1]) };
        }
        restoreAttempts++;
        if (restoreAttempts === 1) throw new Error('网关超时');
        state.globalSceneId = 1;
        return {};
    });
    const result = await h.inScene(async () => ({ ok: true }));
    assert.equal(restoreAttempts, 2);
    assert.equal(h.getInvalidated(), 0);
    assert.equal(h.state.globalSceneId, 1);
    assert.equal(result.refreshRequired, undefined);
    assert.equal(result.sceneRestored, undefined);
});

test('inScene 恢复原场景连续失败后不强制断线，标记需要刷新核对且保留最后确认场景', async () => {
    let restoreAttempts = 0;
    const h = loadTransport(async (sceneId, state) => {
        if (sceneId === 2) {
            state.globalSceneId = 2;
            return { big_farm_scene_ext_data: Buffer.from([1]) };
        }
        restoreAttempts++;
        throw new Error('网关超时');
    });
    const result = await h.inScene(async () => ({ ok: true }));
    assert.equal(restoreAttempts, 3);
    assert.equal(h.getInvalidated(), 0);
    assert.equal(h.state.globalSceneId, 2);
    assert.equal(result.sceneRestored, false);
    assert.equal(result.refreshRequired, true);
    assert.match(result.notice, /刷新页面核对/);
});

test('friends 离场确认失败不强制断线，仅标记需要刷新核对', async () => {
    let invalidated = 0;
    const warnings = [];
    const socket = {};
    const source = fs.readFileSync(path.join(__dirname, '../src/services/ranch/friends.ts'), 'utf8');
    const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    const box = {
        module: { exports: {} },
        exports: {},
        require: name => ({
            '../../gameConfig/ranch/MCRanchFacilityConfig.json': { default: [] },
            '../../utils/network': {
                getUserState: () => ({ gid: '99999' }),
                getWs: () => socket,
                invalidateGameScene: () => { invalidated++; },
            },
            '../../utils/utils': { logWarn: (_mod, msg) => warnings.push(msg), getServerTimeSec: () => 0 },
            './context': { getAmbientSendContext: () => null, runWithSendContext: (_ctx, fn) => fn() },
            './transport': {
                inScene: fn => fn(),
                rpc: async (method) => {
                    if (method === 'enterFriend') return { basic: { gid: '12345' }, homestead_cells: {} };
                    if (method === 'leaveFriend') throw new Error('离场超时');
                    return {};
                },
            },
            './model': {
                quantity: value => String(value ?? 0),
                positiveId: value => String(value ?? 0),
                positiveCount: value => Number(value ?? 0),
                error: (c, msg) => Object.assign(new Error(msg), { code: c }),
                itemDto: v => v,
                sumItems: () => [],
            },
            './state': { animalDto: v => v, ranchCareer: async () => null },
            './operation-state': {},
            '../stats': { recordOperation: () => {} },
        })[name],
    };
    vm.runInNewContext(code, box);
    const result = await box.module.exports.withFriendVisit('12345', async () => ({ ok: true }));
    assert.equal(invalidated, 0);
    assert.equal(result.sceneRestored, false);
    assert.equal(result.refreshRequired, true);
    assert.match(result.notice, /刷新页面核对/);
    assert.ok(warnings.some(msg => /离开好友牧场失败/.test(msg)));
});
