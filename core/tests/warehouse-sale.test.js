const assert = require('node:assert/strict');
const test = require('node:test');

function warehouse(items, sell, getEffectiveSellInfo = () => ({ sellable: true })) {
    function stub(name, exports) {
        const filename = require.resolve('../dist/' + name);
        require.cache[filename] = { id: filename, filename, loaded: true, exports };
    }
    const requests = [];
    const warnings = [];
    const user = { gold: 1 };
    const codec = { encode: data => ({ finish: () => data }), create: x => x, decode: x => x };
    stub('utils/proto', { types: { BagRequest: codec, BagReply: codec, SellRequest: codec, SellReply: codec } });
    stub('utils/utils', { toNum: Number, toLong: Number, toTimeSec: Number, log() {}, logWarn: (_, msg) => warnings.push(msg) });
    stub('config/gameConfig', {
        getItemById: id => ({ id }), getFruitName: String, getPlantByFruitId: () => true,
        getEffectiveSellInfo,
    });
    stub('services/status', { updateStatusGold() {} });
    stub('models/store', { isAutomationOn: () => true });
    stub('services/activity-windows', { getSellConditionContext: () => ({}) });
    stub('utils/network', {
        getUserState: () => user, networkEvents: { emit() {} },
        sendMsgAsync: async (_, method, body) => {
            if (method === 'Bag') return { body: { item_bag: { items } } };
            assert.equal(method, 'Sell');
            requests.push(body.items.map(item => item.uid));
            sell?.(requests.length);
            user.gold++;
            return { body: { get_items: [{ id: 1, count: 1 }] } };
        },
    });
    const filename = require.resolve('../dist/services/warehouse');
    delete require.cache[filename];
    return { ...require(filename), requests, warnings };
}

const fruit = { id: 30001, count: 1, uid: 1 };
const other = { ...fruit, uid: 2 };

test('过期出售只信当前堆栈，不能用请求中较早的过期时间提前出售', async () => {
    const { isSellConditionSatisfied } = require('../dist/config/sell-conditions');
    const service = warehouse([{ ...fruit, expire_time: 101 }], null, (_, context) => ({
        sellable: isSellConditionSatisfied('道具过期后', { ...context, nowSec: 100 }),
    }));
    await assert.rejects(service.sellItems([{ ...fruit, expire_time: 99 }]), /不可出售/);
    assert.deepEqual(service.requests, []);
});

test('自动出售保留所有牧草批次和锁定堆栈，手动出售仍按 UID 复核锁定状态', async () => {
    const service = warehouse([fruit, { ...other, locked: '1' }, ...[3, 4].map(uid => ({ id: 7001, uid, count: 10 }))]);
    await service.sellAllFruits();
    assert.deepEqual(service.requests, [[1]]);
    await assert.rejects(service.sellItems([other]), /锁定/);
    await assert.rejects(service.sellItems([{ ...other, id: 7001 }]), /未找到/);
    assert.deepEqual(service.requests, [[1]]);
});

test('出售超时无法证明服务端未成交，不能拆单重发', async () => {
    const service = warehouse([fruit, other], () => { throw new Error('timeout'); });
    await service.sellAllFruits();
    assert.deepEqual(service.requests, [[1, 2]]);
    assert.ok(service.warnings.some(message => message.includes('未确认')));
});

test('批量出售被网关明确拒绝时保留逐条降级', async () => {
    const service = warehouse([fruit, other], (n) => {
        if (n === 1) throw Object.assign(new Error('参数无效'), { name: 'GatewayError' });
    });
    await service.sellAllFruits();
    assert.deepEqual(service.requests, [[1, 2], [1], [2]]);
});

test('拆单中途失去回包也停止后续出售', async () => {
    const service = warehouse([fruit, other], (n) => {
        if (n === 1) throw Object.assign(new Error('参数无效'), { name: 'GatewayError' });
        throw new Error('timeout');
    });
    await service.sellAllFruits();
    assert.deepEqual(service.requests, [[1, 2], [1]]);
});

test('批量出售核对 UID 和物品 ID，任一堆栈不符或锁定时不发送整单', async () => {
    const service = warehouse([fruit, { ...other, locked: true }]);
    await assert.rejects(service.sellItems([fruit, other]), /锁定/);
    await assert.rejects(service.sellItems([fruit, { ...other, id: 7001 }]), /未找到/);
    assert.deepEqual(service.requests, []);
});
