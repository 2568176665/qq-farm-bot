'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
    describeReason,
    isNonMonetaryMethod,
    pickLedgerSourceFromTraces,
    observeBalance,
    readCurrencyLedger,
} = require('../dist/services/currency-ledger');
const { getLedgerSource, getAmbientRequestClass } = require('../dist/utils/request-context');

const GAME_SERVICES = [
    'gamepb.plantpb.PlantService',
    'gamepb.shoppb.ShopService',
    'gamepb.mallpb.MallService',
    'gamepb.itempb.ItemService',
    'gamepb.collectionpb.CollectionService',
    'gamepb.cardbookpb.CardBookService',
    'gamepb.activitypb.ActivityService',
];

function assertChineseReason(reason) {
    assert.ok(typeof reason === 'string' && reason.length > 0, `reason 必须为非空字符串: ${reason}`);
    assert.ok(!/^[A-Za-z0-9_.]+$/.test(reason), `reason 不得外露英文标识符: ${reason}`);
    assert.ok(!/[A-Za-z]{2,}/.test(reason), `reason 不得夹杂英文方法名: ${reason}`);
}

test('describeReason：已知 RPC 映射为稳定中文，未知写方法按中文服务兜底且绝不外露英文', () => {
    assert.equal(describeReason('gamepb.plantpb.PlantService.Harvest'), '收获作物');
    assert.equal(describeReason('gamepb.mallpb.MallService.BuyGoods'), '商城购买');
    assert.equal(describeReason('gamepb.shoppb.ShopService.RefreshShopBuy'), '稀有商店购买');
    assert.equal(describeReason('gamepb.collectionpb.CollectionService.SwitchSceneDisplay'), '更换展台藏品');
    assert.equal(describeReason('gamepb.mysteryshoppb.MysteryShopService.Buy'), '神秘商人购买');

    // 未单列方法的已知服务 → 「XX操作」；未知服务 → 「其他变动（未登记的请求）」
    assert.equal(describeReason('gamepb.cardbookpb.CardBookService.SomeFutureWrite'), '明信片操作');
    assert.equal(describeReason('gamepb.unknownpb.BrandNewService.BrandNewWrite'), '其他变动（未登记的请求）');

    // 只读/心跳/非货币刷新方法 → 明确的中文兜底而非英文方法名
    for (const m of ['GetIllustratedListV2', 'AllLands', 'AntiData', 'RefreshShopInfo', 'ListSentInvites']) {
        const r = describeReason(`gamepb.itempb.ItemService.${m}`);
        assert.equal(r, '其他变动（未匹配到对应请求）');
        assertChineseReason(r);
    }

    // 显式中文标签原样保留（供前端按稳定类别聚合）
    for (const label of ['偷菜收获', '密友帮收', '自动·偷菜收获', '琼酿换万金', '雪乡星尘兑换']) {
        assert.equal(describeReason(label), label);
        assertChineseReason(label);
    }

    assert.equal(describeReason('item_notify'), '余额推送');
    assert.equal(describeReason('basic_notify'), '余额推送');
    assert.equal(describeReason('login_sync'), '登录同步');

    // 对一批游戏真实服务名生成的未知写方法，全部不得返回英文
    for (const svc of GAME_SERVICES) {
        const r = describeReason(`${svc}.DoSomethingUnmapped`);
        assertChineseReason(r);
    }
});

test('isNonMonetaryMethod：只读判定不误伤 Refresh 开头的真实购买', () => {
    assert.equal(isNonMonetaryMethod('GetAllFriends', 'gamepb.friendpb.FriendService'), true);
    assert.equal(isNonMonetaryMethod('AllLands', 'gamepb.plantpb.PlantService'), true);
    assert.equal(isNonMonetaryMethod('AntiData', 'gamepb.acepb.AceService'), true);
    assert.equal(isNonMonetaryMethod('RefreshShopInfo', 'gamepb.shoppb.ShopService'), true);
    assert.equal(isNonMonetaryMethod('RefreshVipInfo', 'gamepb.shoppb.ShopService'), true);

    assert.equal(isNonMonetaryMethod('RefreshShopBuy', 'gamepb.shoppb.ShopService'), false);
    assert.equal(isNonMonetaryMethod('RefreshShopBuy'), false);
    assert.equal(isNonMonetaryMethod('BuyGoods', 'gamepb.shoppb.ShopService'), false);
    assert.equal(isNonMonetaryMethod('Harvest', 'gamepb.plantpb.PlantService'), false);
});

test('pickLedgerSourceFromTraces：优先级为 在途显式 > 最近显式 > 在途写 > 最近写 > 空，且 2s 窗口有效', () => {
    const t0 = 100000;
    const trace = (methodName, at, opts = {}) => ({ serviceName: 'gamepb.xpb.XService', methodName, at, ...opts });

    // 1. 在途显式标签压过更新完成的最近显式标签和在途写请求
    let picked = pickLedgerSourceFromTraces(
        [trace('BuyGoods', t0 - 500), trace('Harvest', t0 - 100, { ledgerLabel: '密友帮收' })],
        [trace('BuyGoods', t0, { ledgerLabel: '商城购买' })],
        t0,
    );
    assert.equal(picked, '密友帮收');

    // 2. 最近显式标签（2s 内）压过更晚发出的在途写请求与更新的只读巡检
    picked = pickLedgerSourceFromTraces(
        [trace('BuyGoods', t0 - 10)],
        [
            trace('AllLands', t0 - 1),
            trace('GetIllustratedListV2', t0 - 2),
            trace('BuyGoods', t0 - 500, { ledgerLabel: '星砂商店兑换' }),
        ],
        t0,
    );
    assert.equal(picked, '星砂商店兑换');

    // 3. 无显式标签时：在途写请求优先于最近完成写请求；只读 RPC 再新也不抢写归因
    picked = pickLedgerSourceFromTraces(
        [trace('GetAllFriends', t0), trace('SellItem', t0 - 300)],
        [trace('Harvest', t0 - 50), trace('AntiData', t0 - 5), trace('RefreshShopBuy', t0 - 10)],
        t0,
    );
    assert.equal(picked, 'gamepb.xpb.XService.SellItem');

    // 4. 没有在途写请求时，2s 内最近完成写请求（含 RefreshShopBuy）胜出；只读查询不入选
    picked = pickLedgerSourceFromTraces(
        [trace('GetAllFriends', t0), trace('AllLands', t0 - 1)],
        [trace('GetUserState', t0 - 1), trace('RefreshShopBuy', t0 - 50)],
        t0,
    );
    assert.equal(picked, 'gamepb.xpb.XService.RefreshShopBuy');

    // 5. 超 2s 的旧完成请求不算；仅剩只读请求时返回空串交推送兜底
    assert.equal(pickLedgerSourceFromTraces([], [trace('BuyGoods', t0 - 2500)], t0), '');
    assert.equal(pickLedgerSourceFromTraces([trace('GetAllFriends', t0)], [trace('AllLands', t0)], t0), '');
});

test('只读请求的显式标签（如「查询餐厅活动」）不抢占种植/收获等真实写请求归因', () => {
    const t0 = 200000;
    const activityService = 'gamepb.activitypb.ActivityService';
    const plantService = 'gamepb.plantpb.PlantService';
    const listTrace = { serviceName: activityService, methodName: 'List', at: t0 - 1, ledgerLabel: '查询餐厅活动' };

    assert.equal(pickLedgerSourceFromTraces(
        [{ serviceName: plantService, methodName: 'Plant', at: t0 - 20 }],
        [listTrace, { serviceName: plantService, methodName: 'Harvest', at: t0 - 100 }],
        t0,
    ), `${plantService}.Plant`);

    assert.equal(pickLedgerSourceFromTraces(
        [{ serviceName: plantService, methodName: 'Plant', at: t0 - 20 }],
        [listTrace],
        t0,
    ), `${plantService}.Plant`);

    assert.equal(pickLedgerSourceFromTraces([{ ...listTrace, at: t0 }], [listTrace], t0), '');
});

test('network.ts 实时追踪：在途显式标签不被后续只读巡检抢占，回包完成后写入最近完成列表', () => {
    const net = require('../dist/utils/network');
    const hooks = net._ledgerTraceTestHooks;
    const savedPending = [...hooks.pendingCallbacks.entries()];
    hooks.pendingCallbacks.clear();
    hooks.recentCompletedRequests.length = 0;
    try {
        // 推送到达时仍在途：显式「密友帮收」优先，即使后面又发了 GetAllFriends / AllLands
        const key = 99999901;
        const pending = {
            serviceName: 'gamepb.plantpb.PlantService',
            methodName: 'Harvest',
            startedMono: performance.now() - 100,
            ledgerLabel: '密友帮收',
        };
        hooks.pendingCallbacks.set(key, pending);
        // 模拟用户/巡检随后发出只读 RPC（更晚 startedMono）
        hooks.recentCompletedRequests.push(
            { serviceName: 'gamepb.friendpb.FriendService', methodName: 'GetAllFriends', at: performance.now() },
            { serviceName: 'gamepb.plantpb.PlantService', methodName: 'AllLands', at: performance.now() },
        );
        assert.equal(hooks.currentLedgerSource('item_notify'), '密友帮收');

        // 模拟另一笔无显式标签的写请求回包完成（走 pending.callback 的同款记录路径）
        hooks.pendingCallbacks.delete(key);
        hooks.recentCompletedRequests.length = 0;
        const completed = {
            serviceName: 'gamepb.shoppb.ShopService',
            methodName: 'RefreshShopBuy',
            startedMono: performance.now() - 200,
            ledgerLabel: undefined,
        };
        hooks.rememberCompletedRequest(completed);
        // 完成后再收到只读请求记录
        hooks.rememberCompletedRequest({
            serviceName: 'gamepb.illustratedpb.IllustratedService',
            methodName: 'GetIllustratedListV2',
            startedMono: performance.now(),
            ledgerLabel: undefined,
        });
        assert.equal(describeReason(hooks.currentLedgerSource('item_notify')), '稀有商店购买');

        // 模拟 sendMsgNoReply 无回包请求：发出后也能记录来源
        hooks.recentCompletedRequests.length = 0;
        hooks.rememberNoReplyRequest({
            serviceName: 'gamepb.mysteryshoppb.MysteryShopService',
            methodName: 'Buy',
            ledgerLabel: '神秘商人购买',
        });
        assert.equal(hooks.currentLedgerSource('item_notify'), '神秘商人购买');

        // 无写候选时回落推送标签
        hooks.recentCompletedRequests.length = 0;
        assert.equal(hooks.currentLedgerSource('item_notify'), 'item_notify');
    } finally {
        hooks.pendingCallbacks.clear();
        for (const [k, v] of savedPending) hooks.pendingCallbacks.set(k, v);
        hooks.recentCompletedRequests.length = 0;
    }
});

test('调度器班次包装同时携带「自动」流水前缀，且不影响网络等基础设施命名空间与班次判定', async () => {
    const { createScheduler } = require('../dist/services/scheduler');
    const farmSched = createScheduler('ledger_test_farm_' + process.pid);
    const infraSched = createScheduler('network');

    const farmResult = await new Promise((resolve, reject) => {
        farmSched.setTimeoutTask('check', 5, () => {
            resolve({ source: getLedgerSource(), cls: getAmbientRequestClass() });
        });
        setTimeout(() => reject(new Error('farm task timeout')), 2000);
    });
    assert.equal(farmResult.source, '自动');
    assert.equal(farmResult.cls, 'farm');
    assert.equal(getLedgerSource(), '');

    const infraResult = await new Promise((resolve, reject) => {
        infraSched.setTimeoutTask('check', 5, () => {
            resolve({ source: getLedgerSource(), cls: getAmbientRequestClass() });
        });
        setTimeout(() => reject(new Error('infra task timeout')), 2000);
    });
    assert.equal(infraResult.source, '');
    assert.equal(infraResult.cls, null);
});

test('observeBalance + readCurrencyLedger：显式标签稳定聚合、summary 契约不变、历史英文 reason 读取时重写', () => {
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-attr-'));
    const accountId = 'test_ledger_attr';
    const t0 = Date.now();
    try {
        assert.equal(observeBalance(accountId, 'gold', 1000, 'login_sync', { baseDir, now: t0 }) , null);
        const e1 = observeBalance(accountId, 'gold', 1100, '自动·密友帮收', { baseDir, now: t0 + 1000 });
        const e2 = observeBalance(accountId, 'gold', 1300, '自动·密友帮收', { baseDir, now: t0 + 2000 });
        assert.ok(e1 && e2);
        assert.equal(e1.reason, '自动·密友帮收');
        assert.equal(e2.reason, '自动·密友帮收');
        observeBalance(accountId, 'coupon', 50, '稀有商店购买', { baseDir, now: t0 + 3000 }); // 首存基线不入账时余额需先建
        observeBalance(accountId, 'coupon', 30, '稀有商店购买', { baseDir, now: t0 + 4000 });

        // 手工注入两条历史遗留英文 reason 行
        const subDir = path.join(baseDir, 'currency-ledger');
        const accountDir = path.join(subDir, fs.readdirSync(subDir)[0]);
        const ndjson = fs.readdirSync(accountDir).find(f => f.endsWith('.ndjson'));
        const file = path.join(accountDir, ndjson);
        fs.appendFileSync(file, JSON.stringify({
            time: t0 + 5000, currency: 'diamond', delta: -50, balance: 450,
            reason: 'SwitchSceneDisplay', source: 'gamepb.collectionpb.CollectionService.SwitchSceneDisplay',
        }) + '\n');
        fs.appendFileSync(file, JSON.stringify({
            time: t0 + 6000, currency: 'gold', delta: 10, balance: 1310,
            reason: 'GetAllFriends', source: 'gamepb.friendpb.FriendService.GetAllFriends',
        }) + '\n');

        const out = readCurrencyLedger(accountId, { baseDir });
        // summary 形状保持 income/expense/net/count 四字段，前端 OperationLedger.vue 无需改动
        assert.deepEqual(Object.keys(out.summary.gold).sort(), ['count', 'expense', 'income', 'net']);
        const grouped = out.entries.filter(e => e.reason === '自动·密友帮收');
        assert.equal(grouped.length, 2);
        assert.deepEqual(grouped.map(e => e.delta), [200, 100]);

        const rewritten = out.entries.filter(e => e.currency === 'diamond' || (e.source || '').includes('GetAllFriends'));
        assert.equal(rewritten.length, 2);
        for (const row of rewritten) assertChineseReason(row.reason);
        assert.equal(out.entries.find(e => e.currency === 'diamond').reason, '更换展台藏品');
        assert.ok(out.entries.find(e => (e.source || '').includes('CollectionService')));
        for (const row of out.entries) assertChineseReason(row.reason);
    } finally {
        fs.rmSync(baseDir, { recursive: true, force: true });
    }
});
