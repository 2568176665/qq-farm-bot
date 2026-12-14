const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// 场景装扮 / 宠物商店的路由同样走「路由 → data-provider → worker」两段手写白名单，
// 漏一处只会在运行时炸 `ctx.provider[method] is not a function`，所以这里做静态契约。
const PROVIDER_METHODS = [
    'getDecorState',
    'getPetShop',
    'getPetDecor',
    'equipSkin',
    'buyShopGoods',
];

// 路由里存在少数不走 worker 的 provider 方法（直接在主进程完成），不参与 worker case 比对。
const NON_WORKER_METHODS = new Set(['broadcastConfig']);

const ROOT = path.join(__dirname, '..');
const read = relative => fs.readFileSync(path.join(ROOT, relative), 'utf8');

test('装扮与宠物商店路由用到的方法在 provider 与 worker 都有实现', () => {
    const routeSrc = read('src/controllers/admin/commerce-routes.ts');
    const providerSrc = read('src/runtime/data-provider.ts');
    const workerSrc = read('src/core/worker.ts');

    const names = new Set();
    for (const match of routeSrc.matchAll(/ctx\.provider\.([A-Za-z0-9_]+)\(/g)) names.add(match[1]);

    const missingProvider = [...names].filter(name => !new RegExp(`\\b${name}:`).test(providerSrc));
    const missingWorker = [...names]
        .filter(name => !NON_WORKER_METHODS.has(name))
        .filter(name => !workerSrc.includes(`case '${name}':`));
    assert.deepEqual(missingProvider, [], 'data-provider 缺少这些方法');
    assert.deepEqual(missingWorker, [], 'worker 缺少这些 case');

    // 本轮新增的五项必须都在，避免以后误删路由或白名单。
    for (const name of PROVIDER_METHODS) {
        assert.ok(names.has(name), `路由缺少 ${name}`);
        assert.ok(new RegExp(`\\b${name}:`).test(providerSrc), `provider 缺少 ${name}`);
        assert.ok(workerSrc.includes(`case '${name}':`), `worker 缺少 ${name}`);
    }
});

test('worker 里装扮相关接口都注册了调用超时', () => {
    const managerSrc = read('src/runtime/worker-manager.ts');
    for (const name of PROVIDER_METHODS) {
        assert.match(managerSrc, new RegExp(`${name}:\\s*\\d+`), `worker-manager 缺少 ${name} 的调用超时`);
    }
});

test('skin-shop 只依赖已注册的 proto 类型', () => {
    const serviceSrc = read('src/services/skin-shop.ts');
    const protoSrc = read('src/utils/proto.ts');
    const used = new Set();
    for (const match of serviceSrc.matchAll(/(?:enc|dec)\('([A-Za-z0-9_]+)'/g)) used.add(match[1]);
    assert.ok(used.size > 0, 'skin-shop 没有解析到任何 proto 类型');
    const missing = [...used].filter(name => !new RegExp(`types\\.${name}\\s*=`).test(protoSrc));
    assert.deepEqual(missing, [], 'proto.ts 缺少这些类型注册');
});
