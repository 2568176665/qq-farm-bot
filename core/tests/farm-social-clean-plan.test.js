const assert = require('node:assert/strict');
const test = require('node:test');

const { planFarmFarmingStep, getCleanableFarmSocialEventItemIds, buildFarmSocialEventDetails } = require('../dist/services/farm/land-analysis');

const base = {
    opType: 'all',
    autoWeedBug: true,
    autoCleanSocialCleanup: true,
    needWeed: [3, 4],
    needBug: [],
    needWater: [5],
    needInteractionCleanup: [],
    growing: [3, 4, 5, 6],
    harvestable: [7],
    dead: [],
    socialEventItemIds: [],
};

test('正向默认：开启自动一键务农且开启自动清理放置道具时，一次合并提交除草浇水地块与 6011', () => {
    const plan = planFarmFarmingStep({ ...base, socialEventItemIds: [6011] });
    assert.equal(plan.shouldRunFarming, true);
    assert.equal(plan.socialOnly, false);
    assert.deepEqual(plan.landIds, [3, 4, 5]);
    assert.deepEqual(plan.socialEventItemIds, [6011]);
});

test('核心解耦：关闭「巡田时自动一键务农」但开启「自动清理放置道具」，小兔子仍会被清理且只带 1 块兜底作物地', () => {
    const plan = planFarmFarmingStep({
        ...base,
        autoWeedBug: false,
        autoCleanSocialCleanup: true,
        socialEventItemIds: [6011],
    });
    assert.equal(plan.shouldRunFarming, false);
    assert.equal(plan.socialOnly, true);
    assert.deepEqual(plan.landIds, [3], '只携带 1 块有效作物地触发 Farming，而不是整片除草浇水地块');
    assert.deepEqual(plan.socialEventItemIds, [6011]);
});

test('关闭「自动清理放置道具」但开启「自动一键务农」时，除草浇水正常且不传 social_event_item_ids', () => {
    const plan = planFarmFarmingStep({
        ...base,
        autoWeedBug: true,
        autoCleanSocialCleanup: false,
        socialEventItemIds: [6011],
    });
    assert.equal(plan.shouldRunFarming, true);
    assert.deepEqual(plan.landIds, [3, 4, 5]);
    assert.deepEqual(plan.socialEventItemIds, []);
});

test('两个开关都关闭时，自动巡田不做 Farming；地块无需除草浇水时仅在有道具时做社交清理', () => {
    const offPlan = planFarmFarmingStep({
        ...base,
        autoWeedBug: false,
        autoCleanSocialCleanup: false,
        socialEventItemIds: [6011],
    });
    assert.equal(offPlan.landIds.length, 0);
    assert.equal(offPlan.shouldRunFarming, false);

    const idleLandPlan = planFarmFarmingStep({
        ...base,
        needWeed: [], needBug: [], needWater: [],
        socialEventItemIds: [6011],
    });
    assert.equal(idleLandPlan.socialOnly, true);
    assert.deepEqual(idleLandPlan.landIds, [3]);
});

test('手动一键务农/单点 clear 不受「关闭自动一键务农」影响，指定地块无效时给出明确错误', () => {
    const manual = planFarmFarmingStep({
        ...base,
        opType: 'clear',
        autoWeedBug: false,
        socialEventItemIds: [6011],
        targetLandId: 6,
    });
    assert.equal(manual.shouldRunFarming, true);
    assert.deepEqual(manual.landIds, [6]);
    assert.deepEqual(manual.socialEventItemIds, [6011]);

    const badTarget = planFarmFarmingStep({ ...base, opType: 'clear', targetLandId: 999, socialEventItemIds: [6011] });
    assert.ok(badTarget.error && badTarget.error.includes('999'));
});

test('小兔子 social_events 被正确识别为可清理道具', () => {
    const events = [{ item_id: '6011', visitor_gid: '10001', timestamp: 100 }, { item_id: '6012', visitor_gid: '10002', timestamp: 101 }];
    assert.deepEqual(getCleanableFarmSocialEventItemIds({ social_events: events }), [6011, 6012]);
    const details = buildFarmSocialEventDetails({ social_events: events });
    assert.equal(details[0].itemName, '小兔子');
    assert.equal(details[1].itemName, '发疯大葱');
});
