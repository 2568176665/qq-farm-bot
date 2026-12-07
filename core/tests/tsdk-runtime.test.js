const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const https = require('node:https');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');

function httpStub() {
    const request = new EventEmitter();
    request.destroy = () => { request.destroyed = true; request.emit('close'); };
    request.end = () => {};
    return request;
}

const {
    MINI_PROGRAM_APP_IDS,
    TSDK_SHA256,
    TSDK_VERSION,
    TSDK_BUILDS,
    TsdkRuntime,
    resolveTsdkHostProfile,
} = require('../dist/utils/tsdk-runtime');

const EXPECTED_QQ_CREDENTIAL_BYTES = Buffer.from('001292e53ecbc23771eaf71cbff7d33b4a593f8a80a7d22616fa6be3aee3c02ddff16b7efe721e1b88079ed4b65ef2d3de84587cc2f7e8c3ecc74e36d1844fb64cfa4782eb73bddd40cfbde316ecf0c48beb66313a0ef6a7d113544d1590ebcd86abcd', 'hex');

test('TSDK selects the mini-program host profile by account platform', () => {
    assert.deepEqual(resolveTsdkHostProfile('qq'), {
        appId: MINI_PROGRAM_APP_IDS.qq,
        debugMode: 0,
        deviceText: 'windows;windows;windows 10.0;0;',
        platform: 'qq',
        userDataPath: 'qqfile://usr/',
    });
    assert.deepEqual(resolveTsdkHostProfile('wx'), {
        appId: MINI_PROGRAM_APP_IDS.wx,
        debugMode: 2,
        platform: 'wx',
    });
});

test('QQ virtual user paths stay inside the account TSDK directory', () => {
    const dataDir = path.join(os.tmpdir(), 'qq-farm-tsdk-path-test');
    const runtime = new TsdkRuntime({ dataDir, platform: 'qq' });

    assert.equal(runtime.resolveDataPath('qqfile://usr/state.bin'), path.join(dataDir, 'state.bin'));
    assert.throws(
        () => runtime.resolveDataPath('qqfile://usr/../../outside.bin'),
        /TSDK 文件路径越出账号目录/,
    );
});

test('bundled TSDK matches the audited official QQ build', () => {
    const wasmPath = path.join(__dirname, '..', 'src', 'utils', 'tsdk.wasm');
    const hash = crypto.createHash('sha256').update(fs.readFileSync(wasmPath)).digest('hex');

    assert.equal(TSDK_VERSION, 'v3.9.0.1796373278');
    assert.equal(hash, TSDK_SHA256);
});

test('QQ host inputs reproduce the synthetic credential regression vector', async () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-farm-tsdk-test-'));
    const originalHttpsGet = https.get;
    let runtime;
    try {
        // Initialization seeds server time synchronously; the delayed network refresh is irrelevant to this vector.
        https.get = httpStub;
        runtime = new TsdkRuntime({
            accountId: 'credential-vector',
            dataDir: path.join(tempRoot, 'data'),
            platform: 'qq',
        });
        await runtime.init();
        runtime.bindUser('synthetic-qq-openid');
        // Synthetic harness lacks native host probes.
        runtime.normalizeQqHostFeatureState = () => {};

        const encoded = runtime.getEncryptedInitInfo();
        const decoded = Buffer.from(encoded, 'base64');
        assert.equal(encoded.length, 132);
        assert.deepEqual(decoded, EXPECTED_QQ_CREDENTIAL_BYTES);

        const plaintext = Buffer.from('tsdk-transform-regression');
        const encrypted = runtime.transform(plaintext, false);
        assert.notDeepEqual(encrypted, plaintext);
        assert.deepEqual(runtime.transform(encrypted, true), plaintext);
    } finally {
        runtime?.destroy();
        https.get = originalHttpsGet;
        const resolvedRoot = path.resolve(tempRoot);
        const resolvedTemp = path.resolve(os.tmpdir());
        assert.ok(resolvedRoot.startsWith(`${resolvedTemp}${path.sep}`));
        assert.ok(path.basename(resolvedRoot).startsWith('qq-farm-tsdk-test-'));
        fs.rmSync(resolvedRoot, { recursive: true, force: true });
    }
});

test('WeChat normalizes the configured platform and matches the synthetic host regression vector', async () => {
    // Deterministic synthetic vector for WeChat package 89 (v3.9.0.1796372452), not a live session.
    const expected = Buffer.from('8949fd272935978066465dde4b2bd8e846cf87227514c28a738243d822a541349169308ee72b4c7a9b165c4e5c3fb386326d0309906352dadce6954794ef1d4b6412671430d08b582c896e3cfbd8f1c92922528612b87b2d78e3f4ee25bc3bf129a004abc436f4fe6b3b7c3b655cbb75078bd9b16a9b02', 'hex');
    const { CONFIG } = require('../dist/config/config');
    const originalOs = CONFIG.os;
    const originalDevice = CONFIG.deviceInfo;
    const originalGet = https.get;
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-farm-tsdk-wx-vector-'));
    let runtime;
    try {
        CONFIG.os = ' Windows ';
        CONFIG.deviceInfo = { ...originalDevice, deviceId: 'audit-model', sysSoftware: 'audit-system' };
        https.get = httpStub;
        runtime = new TsdkRuntime({ dataDir, platform: 'wx' });
        assert.equal(runtime.getDeviceText(), 'audit-model;windows;audit-system;Node.js;');
        assert.equal(new TsdkRuntime({ dataDir, platform: 'qq' }).getDeviceText(), 'windows;windows;windows 10.0;0;');
        await runtime.init();
        runtime.bindUser('synthetic-wx-openid');
        assert.deepEqual(Buffer.from(runtime.getEncryptedInitInfo(), 'base64'), expected);
        // Missing WeChat host capability remains visible; QQ's state adjustment does not run here.
        const result = runtime.exports.C();
        assert.equal(new Uint8Array(runtime.memory.buffer)[result + 1], 1);
    } finally {
        runtime?.destroy();
        CONFIG.os = originalOs;
        CONFIG.deviceInfo = originalDevice;
        https.get = originalGet;
        assert.ok(path.resolve(dataDir).startsWith(path.resolve(os.tmpdir()) + path.sep));
        assert.ok(path.basename(dataDir).startsWith('qq-farm-tsdk-wx-vector-'));
        fs.rmSync(dataDir, { recursive: true, force: true });
    }
});

test('WeChat loads its audited WASM and reports unsupported host calls without user data', async () => {
    const build = TSDK_BUILDS.wx;
    assert.equal(build.version, 'v3.9.0.1796372452');
    assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname, '../src/utils', build.file))).digest('hex'), build.sha256);
    const originalGet = https.get;
    const originalRequest = https.request;
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-farm-tsdk-wx-'));
    let runtime;
    try {
        https.get = httpStub;
        https.request = httpStub;
        runtime = new TsdkRuntime({ dataDir, platform: 'wx' });
        await runtime.init();
        runtime.bindUser('synthetic-wx-openid');
        assert.equal(runtime.getDiagnostics().version, build.version);
        assert.equal(runtime.getDiagnostics().wasmSha256, build.sha256);
        assert.equal(path.basename(runtime.getDiagnostics().wasmPath), 'tsdk-wx.wasm');
        const plaintext = Buffer.from('synthetic-wechat-protocol-vector');
        const ciphertext = runtime.transform(plaintext);
        assert.notDeepEqual(ciphertext, plaintext);
        assert.deepEqual(runtime.transform(ciphertext, true), plaintext);
        assert.equal(runtime.createImports().a.e(), 0);
        assert.equal(runtime.getDiagnostics().unsupportedAceVmCalls, 1);
        assert.ok(runtime.getDiagnostics().lastUnsupportedAceVmAt > 0);
        assert.ok(!JSON.stringify(runtime.getDiagnostics()).includes('synthetic-wx-openid'));
        const pkgAssets = require('../package.json').pkg.assets;
        assert.ok(pkgAssets.includes('src/utils/tsdk-wx.wasm'));
        assert.match(fs.readFileSync(path.join(__dirname, '../Dockerfile'), 'utf8'), /COPY[^\n]+tsdk-wx\.wasm/);
    } finally {
        runtime?.destroy();
        https.get = originalGet;
        https.request = originalRequest;
        assert.ok(path.resolve(dataDir).startsWith(path.resolve(os.tmpdir()) + path.sep));
        assert.ok(path.basename(dataDir).startsWith('qq-farm-tsdk-wx-'));
        fs.rmSync(dataDir, { recursive: true, force: true });
    }
});

test('unsupported ACEVM fingerprints exact bounded bytes without executing or retaining task content', () => {
    for (const platform of ['qq', 'wx']) {
        const runtime = new TsdkRuntime({ dataDir: path.join(os.tmpdir(), 'synthetic-acevm-diagnostics'), platform });
        runtime.memory = new WebAssembly.Memory({ initial: 2 });
        const view = new Uint8Array(runtime.memory.buffer);
        const invoke = runtime.createImports().a.e;
        try {
            assert.equal(runtime.getDiagnostics().lastUnsupportedAceVmTaskHash, '');
            const tasks = [Buffer.from('{"synthetic":"甲"}'), Buffer.from('{"synthetic":"乙"}'), Buffer.from([0xFF, 0xFE])];
            assert.equal(tasks[0].length, tasks[1].length);
            const hashes = [];
            for (const task of tasks) {
                view.set(task, 64);
                view[64 + task.length] = 0;
                assert.equal(invoke(64), 0);
                const result = runtime.getDiagnostics();
                assert.equal(result.lastUnsupportedAceVmTaskHash, crypto.createHash('sha256').update(task).digest('hex'));
                assert.equal(result.lastUnsupportedAceVmTaskBytes, task.length);
                assert.equal(result.lastUnsupportedAceVmTaskReadFailed, false);
                assert.ok(!JSON.stringify(result).includes('synthetic'));
                hashes.push(result.lastUnsupportedAceVmTaskHash);
            }
            assert.notEqual(hashes[0], hashes[1]);
            assert.equal(runtime.getDiagnostics().unsupportedAceVmCalls, tasks.length);
            for (const ptr of [undefined, 0, -1, view.length, Number.NaN]) {
                assert.equal(invoke(ptr), 0);
                const result = runtime.getDiagnostics();
                assert.equal(result.lastUnsupportedAceVmTaskHash, '');
                assert.equal(result.lastUnsupportedAceVmTaskReadFailed, true);
            }
            view.fill(65, 64, 64 + 65537);
            assert.equal(invoke(64), 0);
            assert.equal(runtime.getDiagnostics().lastUnsupportedAceVmTaskReadFailed, true);
            view[64 + 65536] = 0;
            assert.equal(invoke(64), 0);
            assert.equal(runtime.getDiagnostics().lastUnsupportedAceVmTaskBytes, 65536);
            assert.equal(runtime.getDiagnostics().lastUnsupportedAceVmTaskReadFailed, false);
        } finally {
            runtime.destroy();
        }
        const next = new TsdkRuntime({ dataDir: path.join(os.tmpdir(), 'synthetic-acevm-diagnostics'), platform });
        assert.equal(next.getDiagnostics().unsupportedAceVmCalls, 0);
        assert.equal(next.getDiagnostics().lastUnsupportedAceVmTaskHash, '');
        next.destroy();
    }
});

test('compiled pkg layout resolves platform WASM assets from src', async () => {
    const vm = require('node:vm');
    const { createRequire } = require('node:module');
    const filename = path.resolve(__dirname, '../dist/utils/tsdk-runtime.js');
    const realRequire = createRequire(filename);
    const sandbox = {
        require: name => name === '../config/runtime-paths'
            ? { getResourcePath: (...parts) => path.resolve(__dirname, '../dist', ...parts) }
            : realRequire(name),
        module: { exports: {} }, exports: {}, __dirname: path.dirname(filename),
        Buffer, WebAssembly, process, console,
    };
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), sandbox, { filename });
    const originalGet = https.get;
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-farm-tsdk-pkg-'));
    try {
        https.get = () => ({ on() { return this; } });
        for (const platform of ['qq', 'wx']) {
            const runtime = new sandbox.module.exports.TsdkRuntime({ dataDir, platform });
            try {
                await runtime.init();
                assert.equal(runtime.getDiagnostics().version, TSDK_BUILDS[platform].version);
                assert.equal(runtime.getDiagnostics().wasmSha256, TSDK_BUILDS[platform].sha256);
                assert.equal(path.basename(runtime.getDiagnostics().wasmPath), TSDK_BUILDS[platform].file);
            } finally { runtime.destroy(); }
        }
    } finally {
        https.get = originalGet;
        assert.ok(path.resolve(dataDir).startsWith(path.resolve(os.tmpdir()) + path.sep));
        assert.ok(path.basename(dataDir).startsWith('qq-farm-tsdk-pkg-'));
        fs.rmSync(dataDir, { recursive: true, force: true });
    }
});
