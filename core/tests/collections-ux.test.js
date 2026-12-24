const assert = require('node:assert/strict');
const test = require('node:test');

const COLLECTION_ID = 700001;
const GOLD_ID = 1001;

function mockModule(relativePath, exports) {
    const id = require.resolve(`../dist/${relativePath}`);
    const previous = require.cache[id];
    require.cache[id] = { id, filename: id, loaded: true, exports };
    return () => {
        if (previous) require.cache[id] = previous;
        else delete require.cache[id];
    };
}

function loadCollections(t, { bagItems, starLevel = 1, ownCount = 5 }) {
    const reply = {
        details: [{
            category: 1,
            current_score: 0,
            claimed_reward_score: 0,
            collections: [{ collection_id: COLLECTION_ID, star_level: starLevel, own_count: ownCount }],
        }],
        display_slots: [],
    };
    const bag = { items: bagItems };
    const calls = { bag: 0, freshFlags: [] };
    const restores = [
        mockModule('services/warehouse', {
            getBag: async (options) => {
                calls.bag += 1;
                calls.freshFlags.push(options?.fresh);
                return bag;
            },
            getBagItems: value => value?.items || [],
            isItemLocked: item => item?.locked === true || item?.locked === 1 || item?.locked === '1',
        }),
        mockModule('utils/network', {
            sendMsgAsync: async (service, method) => {
                assert.equal(service, 'gamepb.collectionpb.CollectionService');
                assert.equal(method, 'GetCollections');
                return { body: Buffer.from('empty'), meta: { error_code: 0 } };
            },
        }),
        mockModule('utils/proto', {
            types: {
                GetCollectionsRequest: { encode: () => ({ finish: () => Buffer.alloc(0) }) },
                GetCollectionsReply: { decode: () => reply },
            },
        }),
    ];
    const moduleId = require.resolve('../dist/services/collections');
    delete require.cache[moduleId];
    const service = require('../dist/services/collections');
    t.after(() => {
        delete require.cache[moduleId];
        for (const restore of restores.reverse()) restore();
    });
    return { service, calls };
}

function findItem(snapshot) {
    return snapshot.series.flatMap(series => series.items).find(item => item.id === COLLECTION_ID);
}

test('藏品快照 nextStarCosts 补充 owned/available，canUpgrade 与执行前 total-locked 校验一致', async t => {
    // 金币总量 5,000,000、锁定 1,000,000 → 可用 4,000,000，高于升 2 星所需 3,000,000。
    const { service, calls } = loadCollections(t, {
        starLevel: 1,
        ownCount: 5,
        bagItems: [
            { id: GOLD_ID, count: 4000000, locked: false },
            { id: GOLD_ID, count: 1000000, locked: true },
        ],
    });
    const [snapshot] = await Promise.all([service.getCollectionsSnapshot(), service.getCollectionsSnapshot()]);
    assert.equal(calls.bag, 1, '并发快照合并且只拉取一次背包');
    assert.deepEqual(calls.freshFlags, [true]);

    const item = findItem(snapshot);
    assert.equal(item.unlocked, true);
    assert.deepEqual(item.nextStarCosts.map(({ itemId, count, owned, available }) => ({ itemId, count, owned, available })), [
        { itemId: COLLECTION_ID, count: '2', owned: '5', available: '5' },
        { itemId: GOLD_ID, count: '3000000', owned: '5000000', available: '4000000' },
    ]);
    assert.equal(item.canUpgrade, true);

    // 前端把 nextStarCosts 原样作为 expectedCosts 回传时，新增字段不影响签名核对。
    const plan = await service.prepareCollectionUpgrade({
        collectionId: COLLECTION_ID,
        expectedStarLevel: 1,
        expectedCosts: item.nextStarCosts,
    });
    assert.equal(plan.costs.length, 2);
});

test('金币 total 足够但 locked 导致 available 不足时 canUpgrade=false，且执行预检同样拒绝', async t => {
    // 金币 total=3,000,000 看似达到需求，locked=1,000,000 后可用仅 2,000,000。
    const { service } = loadCollections(t, {
        starLevel: 1,
        ownCount: 5,
        bagItems: [
            { id: GOLD_ID, count: 2000000, locked: false },
            { id: GOLD_ID, count: 1000000, locked: 1 },
        ],
    });
    const snapshot = await service.getCollectionsSnapshot({ fresh: true });
    const item = findItem(snapshot);
    const goldCost = item.nextStarCosts.find(cost => cost.itemId === GOLD_ID);
    assert.equal(goldCost.owned, '3000000');
    assert.equal(goldCost.available, '2000000');
    assert.equal(item.canUpgrade, false);

    await assert.rejects(
        () => service.prepareCollectionUpgrade({ collectionId: COLLECTION_ID, expectedStarLevel: 1, expectedCosts: item.nextStarCosts }),
        error => error?.code === 'INSUFFICIENT_BALANCE',
    );
});

test('藏品副本不足或同步 normalize 未提供背包余额时 canUpgrade 保守为 false', async t => {
    const insufficientCopies = loadCollections(t, {
        starLevel: 1,
        ownCount: 1,
        bagItems: [{ id: GOLD_ID, count: 9000000, locked: false }],
    });
    const item = findItem(await insufficientCopies.service.getCollectionsSnapshot({ fresh: true }));
    assert.equal(item.nextStarCosts[0].available, '1');
    assert.equal(item.canUpgrade, false);

    const syncItem = findItem(insufficientCopies.service.normalizeCollections({
        details: [{ category: 1, current_score: 0, claimed_reward_score: 0, collections: [{ collection_id: COLLECTION_ID, star_level: 1, own_count: 5 }] }],
    }));
    assert.equal(syncItem.nextStarCosts[1].available, '0');
    assert.equal(syncItem.canUpgrade, false, '无余额数据的同步纯函数不得把材料不足误报为可升星');
});

test('未锁定材料充足时 0→1 星激活候选仍正常返回', async t => {
    const { service } = loadCollections(t, {
        starLevel: 0,
        ownCount: 1,
        bagItems: [],
    });
    const candidates = await service.getActivationCandidates();
    const candidate = candidates.find(row => row.id === COLLECTION_ID);
    assert.ok(candidate, '0 星激活只消耗 1 份副本，不应受其它星级金币余额影响');
    assert.deepEqual(candidate.expectedCosts, [{ itemId: COLLECTION_ID, count: 1 }]);
});
