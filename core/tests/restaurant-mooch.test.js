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

test('串门清理失败仍记录蹭饭经验，不将蹭饭计入清理人数', async t => {
    const restaurant = require('../dist/services/restaurant');
    const auto = require('../dist/services/restaurant-auto');
    t.mock.method(restaurant, 'getRestaurant', async () => ({ base: {} }));
    t.mock.method(restaurant, 'runRestaurantBusinessCycle', async () => ({ ok: true }));
    t.mock.method(restaurant, 'getSceneFriendsBrief', async () => [42]);
    t.mock.method(restaurant, 'visitFriendRestaurantActions', async () => ({
        cleanedCount: 0, expGain: 0, cleanError: 'denied', moochCoin: 0, moochExp: 12, moochDishes: 1,
    }));
    const result = await auto.checkRestaurantTick({ restaurant_auto_visit_friends: true, restaurant_auto_mooch: true });
    assert.deepEqual(result.friendCleaned, []);
    assert.deepEqual(result.run.visits, { attempted: 1, cleaned: 0, cleanExp: 0, dishes: 1, coin: 0, moochExp: 12 });
    assert.match(result.errors.join(), /denied/);
});
