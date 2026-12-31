const test = require('node:test');
const assert = require('node:assert/strict');

test('背包用活动目录补全绣球花，资料不完整的种子不参与自动播种', async () => {
    const mock = (path, exports) => {
        const id = require.resolve('../src/' + path);
        require.cache[id] = { id, filename: id, loaded: true, exports };
    };
    const codec = { create: x => x, encode: x => ({ finish: () => x }), decode: x => x };
    mock('utils/proto', { types: { BagRequest: codec, BagReply: codec } });
    mock('utils/network', { sendMsgAsync: async () => ({
        body: { item_bag: { items: [{ id: 20207, uid: 1, count: 2 }] } },
    }) });
    mock('services/activity-windows', { getSellConditionContext: () => ({}) });
    mock('services/status', {});
    mock('models/store', {});
    const warehouse = require('../src/services/warehouse');
    const { items } = await warehouse.getBagDetail();
    assert.equal(items[0].name, '绣球花种子');
    assert.equal(items[0].category, 'seed');
    assert.deepEqual(await warehouse.getBagSeeds(), []);
});
