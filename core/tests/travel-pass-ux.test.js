const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

const { createTravelService } = require('../dist/services/activity-center/travel');

test('川蜀战令协议 GrowthFundTierView 只有一份 reward 数组，getTravelPass 原样映射为 rewards', async () => {
    const root = new protobuf.Root();
    await root.load([
        path.join(__dirname, '../src/proto/corepb.proto'),
        path.join(__dirname, '../src/proto/activitypb.proto'),
    ], { keepCase: true });

    const tierType = root.lookupType('gamepb.activitypb.GrowthFundTierView');
    const itemType = root.lookupType('corepb.Item');
    const rewardFields = tierType.fieldsArray.filter(field => field.resolve().resolvedType === itemType);
    assert.deepEqual(rewardFields.map(field => ({ name: field.name, id: field.id, repeated: field.repeated })), [
        { name: 'reward', id: 3, repeated: true },
    ], '原始协议档位没有 free/paid 两套奖励列表');

    const ActivityListRequest = root.lookupType('gamepb.activitypb.ActivityListRequest');
    const ActivityListReply = root.lookupType('gamepb.activitypb.ActivityListReply');
    const wireReply = ActivityListReply.encode(ActivityListReply.fromObject({
        activities: [{
            activity: { activity_id: '2026122501', name: '川蜀纪行', end_time: '1799510399' },
            growth_fund: {
                unlocked: false,
                unlock_cost: [{ id: 1004, count: '360' }],
                tiers: [{
                    tier_id: 1,
                    state: 2,
                    reward: [{ id: 8010011, count: '2' }, { id: 1005, count: '50' }],
                    conditions: [{ type: 'score', current_value: '1000', target_value: '1000', reached: true }],
                }],
            },
        }],
    })).finish();

    const service = createTravelService({
        types: { ActivityListRequest, ActivityListReply },
        sendMsgAsync: async (serviceName, method) => {
            assert.equal(serviceName, 'gamepb.activitypb.ActivityService');
            assert.equal(method, 'List');
            return { body: Buffer.from(wireReply), meta: { error_code: 0 } };
        },
        getBag: async () => ({}), getBagItems: () => [], getServerTimeSec: () => 0,
        int64String: value => String(value ?? '0'), int64Number: value => Number(value || 0),
        itemDto: item => ({ id: String(item?.id ?? '0'), count: String(item?.count ?? '0') }),
        businessError: (code, message) => Object.assign(new Error(message), { code }),
        serializeMutation: operation => operation(),
    });

    const pass = await service.getTravelPass();
    assert.equal(pass.tiers.length, 1);
    assert.deepEqual(pass.tiers[0], {
        id: 1,
        state: 2,
        rewards: [{ id: '8010011', count: '2' }, { id: '1005', count: '50' }],
        conditions: [{ type: 'score', current: 1000, target: 1000, reached: true }],
    });
    assert.equal('freeRewards' in pass.tiers[0], false);
    assert.equal('paidRewards' in pass.tiers[0], false);
    assert.equal(pass.unlocked, false);
    assert.deepEqual(pass.costs, [{ id: '1004', count: '360' }]);
});
