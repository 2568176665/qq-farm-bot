const assert = require('node:assert/strict');
const test = require('node:test');

function mockModule(relativePath, exports) {
    const id = require.resolve(`../dist/${relativePath}`);
    const previous = require.cache[id];
    require.cache[id] = { id, filename: id, loaded: true, exports };
    return () => {
        if (previous) require.cache[id] = previous;
        else delete require.cache[id];
    };
}

function loadBook(t) {
    const calls = [];
    let inSceneCalls = 0;
    const list = [{ fruit_id: 2060002, unlocked: true, giant: { unlocked: true, tier: 2, is_new: true }, shine: { is_new: true } }];
    const rpc = async (route, input, writing) => {
        calls.push({ route, input, writing });
        if (route === 'book') {
            assert.equal(input.type, 101);
            return { type: 101, list };
        }
        if (route === 'clearBookNew') {
            assert.equal(input.scope, 2);
            for (const entry of list) {
                if (input.fruit_ids.includes(entry.fruit_id)) entry.giant.is_new = false;
            }
            return { cleared_fruit_ids: input.fruit_ids };
        }
        throw new Error(`unexpected rpc ${route}`);
    };
    const restores = [
        mockModule('services/ranch/transport', {
            rpc,
            inScene: async work => { inSceneCalls += 1; return work({}); },
        }),
        mockModule('services/ranch/model', {
            animalMap: new Map([[60002, { id: 60002, name: '鸭', product_item: { id: 2060002 } }]]),
            mutationMap: new Map([[60002, { giant_product_item: 2065002 }]]),
            itemMap: new Map(),
            itemDto: item => ({ id: item.id, count: String(item.count ?? 1), name: '', image: '' }),
            quantity: value => String(value ?? '0'),
            sumItems: items => items,
            signature: () => '',
            error: (code, message) => Object.assign(new Error(message), { code }),
        }),
    ];
    const moduleId = require.resolve('../dist/services/ranch/book');
    delete require.cache[moduleId];
    const book = require('../dist/services/ranch/book');
    t.after(() => {
        delete require.cache[moduleId];
        for (const restore of restores.reverse()) restore();
    });
    return { book, calls, getInSceneCalls: () => inSceneCalls, list };
}

test('牧场图鉴 clear-new 不带参数时仍按 scope=2 清除巨大图鉴并回读确认', async t => {
    const { book, calls } = loadBook(t);
    const result = await book.clearGiantBookNew();
    assert.deepEqual(result, { cleared: [2060002], notice: '已读 1 条巨大图鉴' });
    const writes = calls.filter(call => call.route === 'clearBookNew');
    assert.deepEqual(writes, [{ route: 'clearBookNew', input: { fruit_ids: [2060002], scope: 2 }, writing: true }]);
    assert.deepEqual(calls.filter(call => call.route === 'book').map(call => call.input), [{ type: 101 }, { type: 101 }]);
});

test('显式 kind=giant / scope=2 兼容原有巨大图鉴清除，shiny 请求明确报协议无接口且不发送 RPC', async t => {
    const giant = loadBook(t);
    assert.deepEqual(await giant.book.clearGiantBookNew({ kind: 'giant', scope: 2 }), {
        cleared: [2060002], notice: '已读 1 条巨大图鉴',
    });

    const shiny = loadBook(t);
    await assert.rejects(
        () => shiny.book.clearGiantBookNew({ kind: 'shiny' }),
        error => error?.code === 'RANCH_SHINE_CLEAR_UNSUPPORTED' && /协议无清除闪耀图鉴未读/.test(error.message),
    );
    assert.equal(shiny.getInSceneCalls(), 0, '拒绝闪耀清除时不得切入牧场场景或改动巨大图鉴');
    assert.equal(shiny.calls.length, 0, '不得向服务端发送猜测的 scope 或 shine RPC');

    await assert.rejects(() => shiny.book.clearGiantBookNew({ scope: 1 }), error => error?.code === 'INVALID_ARGUMENT');
});

test('POST /api/ranch/illustrated/clear-new 透传请求体并兼容空请求体', async t => {
    const routes = new Map();
    const app = { get() {}, post(path, handler) { routes.set(path, handler); } };
    const received = [];
    const ctx = {
        provider: {
            resolveAccountId: value => value,
            clearRanchIllustratedNew: async (accountId, input) => {
                received.push({ accountId, input });
                if (input?.kind === 'shiny') {
                    throw Object.assign(new Error('协议无清除闪耀图鉴未读标记的服务端接口'), { code: 'RANCH_SHINE_CLEAR_UNSUPPORTED' });
                }
                return { cleared: [2060002], notice: '已读 1 条巨大图鉴' };
            },
        },
    };
    const restores = [mockModule('models/store', new Proxy({}, { get: () => () => null }))];
    t.after(() => restores.forEach(restore => restore()));
    const moduleId = require.resolve('../dist/controllers/admin/commerce-routes');
    delete require.cache[moduleId];
    require('../dist/controllers/admin/commerce-routes').mountCommerceRoutes(app, ctx);
    t.after(() => delete require.cache[moduleId]);

    const handler = routes.get('/api/ranch/illustrated/clear-new');
    assert.ok(handler);
    const invoke = async body => {
        const res = { payload: null, json(value) { this.payload = value; return value; }, status() { return this; } };
        await handler({ headers: { 'x-account-id': 'acc-1' }, body }, res);
        return res.payload;
    };

    assert.deepEqual(await invoke(undefined), { ok: true, data: { cleared: [2060002], notice: '已读 1 条巨大图鉴' } });
    assert.deepEqual(received[0], { accountId: 'acc-1', input: undefined });
    const rejected = await invoke({ kind: 'shiny' });
    assert.equal(rejected.ok, false);
    assert.equal(rejected.errorCode, 'RANCH_SHINE_CLEAR_UNSUPPORTED');
    assert.deepEqual(received[1], { accountId: 'acc-1', input: { kind: 'shiny' } });
});

test('data-provider.clearRanchIllustratedNew 保持无参 IPC 兼容并可透传 options', async () => {
    const { createDataProvider } = require('../dist/runtime/data-provider');
    const calls = [];
    const provider = createDataProvider({
        workers: {}, globalLogs: [], accountLogs: [], store: {},
        getAccounts: () => ({ accounts: [] }),
        callWorkerApi: async (...args) => { calls.push(args); return { ok: true }; },
        buildDefaultStatus: () => ({}), normalizeStatusForPanel: value => value, filterLogs: value => value,
        addAccountLog() {}, nextConfigRevision: () => 0, broadcastConfigToWorkers() {}, buildConfigSnapshotForAccount: () => ({}),
        startWorker: () => true, stopWorker: () => true, restartWorker: () => true,
    });
    await provider.clearRanchIllustratedNew('acc-1');
    await provider.clearRanchIllustratedNew('acc-1', { kind: 'giant' });
    assert.deepEqual(calls, [
        ['acc-1', 'clearRanchIllustratedNew'],
        ['acc-1', 'clearRanchIllustratedNew', { kind: 'giant' }],
    ]);
});
