const test = require('node:test');
const assert = require('node:assert/strict');

test('蹭饭阶段限制跨好友，保留清扫，到期恢复，个人限制不影响其他好友', async t => {
    let now = 1000;
    t.mock.method(Date, 'now', () => now);
    const calls = [];
    let code = 1054605;
    const codec = { verify: () => null, create: x => x, encode: () => ({ finish: () => [] }), decode: () => ({}) };
    const mock = (name, exports) => {
        const id = require.resolve('../dist/utils/' + name);
        require.cache[id] = { id, loaded: true, exports };
    };
    mock('proto', { types: new Proxy({}, { get: () => codec }) });
    mock('network', { sendMsgAsync: async (_, method) => {
        calls.push(method);
        if (method === 'MoochDish' && code) throw Object.assign(new Error('denied'), { code });
        return { body: [] };
    } });
    const { visitFriendRestaurantActions: visit } = require('../dist/services/restaurant');
    const only = { mooch: true, cleanTrash: false };
    await visit(1, only);
    await visit(2, only);
    assert.deepEqual(calls, ['EnterScene', 'MoochDish', 'LeaveScene']);
    calls.length = 0;
    await visit(3, { mooch: true });
    assert.deepEqual(calls, ['EnterScene', 'CleanTrash', 'LeaveScene']);
    now += 1800000;
    code = 1054607;
    await visit(2, only);
    code = 0;
    assert.equal((await visit(2, only)).moochDishes, 0);
    assert.equal((await visit(1, only)).moochDishes, 1);
});
