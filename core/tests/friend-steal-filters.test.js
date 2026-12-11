const assert = require('node:assert/strict');
const test = require('node:test');

const { buildFriendVisitPlan } = require('../dist/services/friend/visit-plan');

function friend(gid, extra = {}) {
    const { level = 10, steal = 0, dry = 0, weed = 0, insect = 0, name = `f${gid}` } = extra;
    return {
        gid,
        name,
        level,
        plant: { steal_plant_num: steal, dry_num: dry, weed_num: weed, insect_num: insect },
    };
}

function baseInput(overrides = {}) {
    return {
        friends: [],
        myGid: 999,
        blacklist: new Set(),
        stealEnabled: true,
        helpEnabled: true,
        badEnabled: true,
        helpAllowedForAll: true,
        protectDogBypassEnabled: false,
        getDogState: () => 'unknown',
        badBudget: 10,
        maxBadOnlyVisits: 20,
        ...overrides,
    };
}

test('不偷名单命中：只取消偷菜，需要帮忙的仍进农场', () => {
    const plan = buildFriendVisitPlan(baseInput({
        friends: [friend(1, { steal: 4, dry: 2 }), friend(2, { steal: 3 })],
        stealBlacklist: new Set([1, 2]),
    }));

    assert.deepEqual(plan.visits.map(item => item.gid), [1]);
    assert.equal(plan.visits[0].wantSteal, false);
    assert.equal(plan.visits[0].wantHelp, true);
    assert.equal(plan.stealCount, 0);
});

test('不偷名单不影响纯捣乱候选的准入', () => {
    const plan = buildFriendVisitPlan(baseInput({
        friends: [friend(1, { steal: 0 })],
        stealBlacklist: new Set([1]),
    }));

    assert.equal(plan.visits.length, 1);
    assert.equal(plan.visits[0].wantBad, true);
    assert.equal(plan.visits[0].wantSteal, false);
});

test('延迟为 0 时完全沿用「成熟即偷」', () => {
    const plan = buildFriendVisitPlan(baseInput({
        friends: [friend(1, { steal: 2 })],
        stealBlacklist: new Set(),
        matureDelaySec: 0,
        nowSec: 1000,
        resolveRipe: () => ({ cropKey: 1, firstRipeSeenSec: 900 }),
    }));

    assert.equal(plan.visits[0].wantSteal, true);
    assert.equal(plan.stealDelayed, 0);
});

test('延迟未到点：不偷、计入 stealDelayed、仅有延迟需求的好友不进农场', () => {
    const plan = buildFriendVisitPlan(baseInput({
        friends: [friend(1, { steal: 2 }), friend(2, { steal: 2, dry: 1 })],
        stealBlacklist: new Set(),
        matureDelaySec: 600,
        nowSec: 1000,
        resolveRipe: gid => (gid === 1 || gid === 2 ? { cropKey: 1, firstRipeSeenSec: 900 } : null),
    }));

    // 1 号只有偷菜需求：延迟中就不进农场；2 号还要帮忙，照常访问但不偷。
    assert.deepEqual(plan.visits.map(item => item.gid), [2]);
    assert.equal(plan.visits[0].wantSteal, false);
    assert.equal(plan.visits[0].wantHelp, true);
    assert.equal(plan.stealDelayed, 2);
});

test('nowSec 恰好等于起算点加延迟时算到点', () => {
    const plan = buildFriendVisitPlan(baseInput({
        friends: [friend(1, { steal: 2 })],
        stealBlacklist: new Set(),
        matureDelaySec: 100,
        nowSec: 1000,
        resolveRipe: () => ({ cropKey: 1, firstRipeSeenSec: 900 }),
    }));

    assert.equal(plan.visits[0].wantSteal, true);
    assert.equal(plan.stealDelayed, 0);
});

test('没有起算点时本轮不偷，但不算「延迟未到点」', () => {
    const plan = buildFriendVisitPlan(baseInput({
        friends: [friend(1, { steal: 2 })],
        stealBlacklist: new Set(),
        matureDelaySec: 600,
        nowSec: 1000,
        resolveRipe: () => null,
    }));

    assert.equal(plan.visits.length, 0);
    assert.equal(plan.stealDelayed, 0);
});

test('地块换作物后旧起算点失效，按新作物重新计时', () => {
    const plan = buildFriendVisitPlan(baseInput({
        friends: [friend(1, { steal: 2 })],
        stealBlacklist: new Set(),
        matureDelaySec: 600,
        nowSec: 1000,
        // 存储层在作物变化时会重新建立 firstRipeSeenSec，这里模拟「刚换季」。
        resolveRipe: () => ({ cropKey: 2, firstRipeSeenSec: 1000 }),
    }));

    assert.equal(plan.visits.length, 0);
    assert.equal(plan.stealDelayed, 1);
});

test('名单命中与延迟同时适用时只按名单处理，不重复计数', () => {
    const plan = buildFriendVisitPlan(baseInput({
        friends: [friend(1, { steal: 2, dry: 1 })],
        stealBlacklist: new Set([1]),
        matureDelaySec: 600,
        nowSec: 1000,
        resolveRipe: () => ({ cropKey: 1, firstRipeSeenSec: 900 }),
    }));

    assert.equal(plan.visits.length, 1);
    assert.equal(plan.visits[0].wantSteal, false);
    assert.equal(plan.stealDelayed, 0);
});
