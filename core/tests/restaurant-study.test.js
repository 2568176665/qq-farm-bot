const test = require('node:test');
const assert = require('node:assert/strict');

test('召回按复查结果统计，未消失记录退避，复用编号的新课程不受影响', async t => {
    let now = 100000;
    t.mock.method(Date, 'now', () => now);
    let end = 90000;
    let calls = 0;
    let clear = false;
    const codec = { verify: () => null, create: x => x, encode: () => ({ finish: () => [] }),
        decode: () => ({ dispatches: clear ? [] : [{ dispatch_id: 1, end_time_ms: end }] }) };
    const mock = (name, exports) => {
        const id = require.resolve('../dist/utils/' + name);
        require.cache[id] = { id, loaded: true, exports };
    };
    mock('proto', { types: new Proxy({}, { get: () => codec }) });
    mock('network', { sendMsgAsync: async (_, method) => {
        if (method === 'RecallStudy' && ++calls === 3) clear = true;
        return { body: [] };
    } });
    const { runStudyMaintenance: run } = require('../dist/services/restaurant');
    const first = await run();
    assert.equal(first.recalledCount, 0);
    assert.equal(first.pendingCount, 1);
    await run();
    assert.equal(calls, 1);
    now += 1800000;
    await run();
    assert.equal(calls, 2);
    end++;
    assert.deepEqual((await run()).recalled, [1]);
});
