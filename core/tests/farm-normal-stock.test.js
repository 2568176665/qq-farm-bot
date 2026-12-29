const test = require('node:test');
const assert = require('node:assert/strict');

test('普通肥为空时逐块与批量自动施肥均跳过，冷却期间不重复查包', async () => {
    let reads = 0;
    const id = require.resolve('../dist/services/warehouse');
    require.cache[id] = { id, filename: id, loaded: true, exports: {
        getBag: async () => { reads++; return []; },
        getBagItems: items => items,
        getContainerHoursFromBagItems: () => ({ normal: 0 }),
    } };
    const api = require('../dist/services/farm/api');
    assert.equal(await api.fertilize([1], 1011, true), 0);
    assert.equal(await api.fertilizeBatchAuto([2], 1011, true), 0);
    assert.equal(reads, 1);
});
