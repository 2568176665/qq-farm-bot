const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const test = require('node:test');

// 复用 platform-version-config.test.js 的既有写法：把 configStorage 换成内存实现，
// 这样 setSystemConfig → loadGlobalConfig → getSystemConfig 的往返可以离线跑。
function load(file, overrides = {}) {
    const filename = path.resolve(__dirname, '../dist', file);
    const realRequire = createRequire(filename);
    const sandbox = {
        require: name => overrides[name] || realRequire(name), module: { exports: {} }, exports: {},
        Buffer, process, console: { warn() {}, error: (...args) => { throw new Error(args.join(' ')); } },
    };
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), sandbox, { filename });
    return sandbox.module.exports;
}

function memoryStore(initialSystemConfig) {
    let saved = { systemConfig: initialSystemConfig };
    const overrides = {
        '../../config/runtime-paths': { getDataFile: name => name, ensureDataDir() {} },
        './config-storage': {
            createConfigStorage: () => ({
                load: () => saved,
                saveGlobal: value => { saved = JSON.parse(JSON.stringify(value)); },
            }),
        },
    };
    const shared = load('models/store/shared-state.js', overrides);
    const store = load('models/store/global-config.js', { ...overrides, './shared-state': shared });
    return { store, reload: () => shared.loadGlobalConfig(), saved: () => saved };
}

test('ignore obsolete reconnect settings and startup settings', () => {
    const h = memoryStore(null);
    h.store.setSystemConfig({
        autoCodeRefresh: { offlineEnabled: true, offlineDelaySeconds: 90 },
        autoStartAccounts: true,
    });

    const onDisk = h.saved().systemConfig;
    assert.equal(onDisk.autoCodeRefresh, undefined);
    assert.equal(onDisk.autoStartAccounts, undefined);

    h.reload();
    const after = h.store.getSystemConfig();
    assert.equal(after.autoCodeRefresh, undefined);
    assert.equal(after.autoStartAccounts, undefined);
});

test('legacy settings are ignored when loading from disk', () => {
    const h = memoryStore({ clientVersion: '1.18.0.6_20261201', platform: 'qq', autoStartAccounts: true, autoCodeRefresh: { offlineEnabled: true } });
    h.reload();
    const after = h.store.getSystemConfig();
    assert.equal(after.autoCodeRefresh, undefined);
    assert.equal(after.autoStartAccounts, undefined);
});
