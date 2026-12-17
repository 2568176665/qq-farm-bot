const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const protobuf = require('protobufjs');

const { createFriendRecallService } = require('../dist/services/activity-center/friend-recall');
const { appendMissingSceneWindows, buildActivityDirectory } = require('../dist/services/activity-center');

const protoDir = path.join(__dirname, '../src/proto');
const root = new protobuf.Root();
root.resolvePath = (_origin, target) => path.join(protoDir, target);
root.loadSync(['activitypb.proto'], { keepCase: true });

const types = {
    ActivityListRequest: root.lookupType('gamepb.activitypb.ActivityListRequest'),
    ActivityListReply: root.lookupType('gamepb.activitypb.ActivityListReply'),
    FriendRecallOperateRequest: root.lookupType('gamepb.activitypb.FriendRecallOperateRequest'),
    FriendRecallOperateReply: root.lookupType('gamepb.activitypb.FriendRecallOperateReply'),
};

function makeHarness({ now = 1790000100, start = 1790000000, end = 1790900000, throttleList = false, emptyClaimReply = false, isOpen = true } = {}) {
    const sent = [];
    let pendingRecall = 1;
    let pendingGift = 1;
    let tail = Promise.resolve();
    const serializeMutation = (op) => {
        const next = tail.then(op, op);
        tail = next.catch(() => {});
        return next;
    };
    const businessError = (code, message) => Object.assign(new Error(message), { code });
    const itemDto = (item) => ({ id: String(item.id), name: `物品${item.id}`, count: String(item.count) });

    const service = createFriendRecallService({
        types,
        getServerTimeSec: () => now,
        itemDto,
        businessError,
        serializeMutation,
        isAutomationActivityOpen: () => isOpen,
        getAutomationActivities: async () => [{
            activity: { activity_id: 2026111800, begin_time: start, end_time: end, name: '故友重逢' },
            children: [{
                activity: { activity_id: 2026111801, begin_time: start, end_time: end, extra: Buffer.from('回归可得礼包') },
                friend_recall: {
                    daily_invite_count: 1,
                    daily_invite_limit: 5,
                    total_recall_success: 2,
                    max_recall_total: 10,
                    recall_reward_pending_count: pendingRecall,
                    recall_reward_pending: pendingRecall ? [{ id: 1002, count: 50 }] : [],
                    return_gift_pending_count: pendingGift,
                    return_gift_pending: pendingGift ? [{ id: 1001, count: 200 }] : [],
                    return_buff_expire_time: now + 3600,
                    return_buff_value_bp: 2000,
                },
            }],
        }],
        sendMsgAsync: async (_svc, method, body) => {
            sent.push({ method, body });
            if (method === 'List') {
                const payload = types.ActivityListReply.encode({
                    activities: [{
                        activity: { activity_id: 2026111800, begin_time: start, end_time: end, name: '故友重逢' },
                        children: [{
                            activity: { activity_id: 2026111801, begin_time: start, end_time: end, extra: Buffer.from('回归可得礼包') },
                            friend_recall: {
                                daily_invite_count: 1,
                                daily_invite_limit: 5,
                                total_recall_success: 2,
                                max_recall_total: 10,
                                recall_reward_pending_count: pendingRecall,
                                recall_reward_pending: pendingRecall ? [{ id: 1002, count: 50 }] : [],
                                return_gift_pending_count: pendingGift,
                                return_gift_pending: pendingGift ? [{ id: 1001, count: 200 }] : [],
                                return_buff_expire_time: now + 3600,
                                return_buff_value_bp: 2000,
                            },
                        }],
                    }],
                }).finish();
                return { body: payload };
            }
            const req = types.FriendRecallOperateRequest.decode(body);
            const cmd = Number(req.cmd);
            sent[sent.length - 1].cmd = cmd;
            if (cmd === 17 || cmd === 18) {
                if (throttleList) return { meta: { error_code: 1000032 }, body: Buffer.alloc(0) };
                if (cmd === 17) {
                    return {
                        body: types.FriendRecallOperateReply.encode({
                            id: req.id,
                            cmd,
                            friend_recall_get_recallable_list: { list: [{ player: { nick: '老友A', level: 30 }, offline_days: 15 }] },
                        }).finish(),
                    };
                }
                return {
                    body: types.FriendRecallOperateReply.encode({
                        id: req.id,
                        cmd,
                        friend_recall_get_recalled_list: { list: [{ player: { nick: '老友B', level: 42 }, recall_time: now - 600 }] },
                    }).finish(),
                };
            }
            if (cmd === 19) {
                pendingRecall = 0;
                return {
                    body: types.FriendRecallOperateReply.encode({
                        id: req.id,
                        cmd,
                        friend_recall_claim_recall_reward: { awards: emptyClaimReply ? [] : [{ id: 1002, count: 50 }] },
                    }).finish(),
                };
            }
            if (cmd === 20) {
                pendingGift = 0;
                return {
                    body: types.FriendRecallOperateReply.encode({
                        id: req.id,
                        cmd,
                        friend_recall_claim_return_gift: { awards: [{ id: 1001, count: 200 }] },
                    }).finish(),
                };
            }
            throw new Error(`unexpected cmd ${cmd}`);
        },
    });
    return { service, sent };
}

test('故友重逢快照读取活动状态、奖励、buff 与可邀请/已回归好友名单', async () => {
    const { service } = makeHarness();
    const state = await service.getFriendRecallActivity();
    assert.equal(state.activityId, '2026111801');
    assert.equal(state.active, true);
    assert.equal(state.buffPercent, 20);
    assert.equal(state.recall.canClaim, true);
    assert.equal(state.gift.canClaim, true);
    assert.deepEqual(state.recallable, [{ name: '老友A', level: 30, days: 15, time: 0 }]);
    assert.equal(state.recalled.length, 1);
    assert.equal(state.recalled[0].name, '老友B');
    assert.deepEqual(state.rules, ['回归可得礼包']);
});

test('故友重逢名单限流时返回 null 不伪造空名单', async () => {
    const { service } = makeHarness({ throttleList: true });
    const state = await service.getFriendRecallActivity();
    assert.equal(state.recallable, null);
    assert.equal(state.recalled, null);
    assert.equal(state.recall.canClaim, true);
});

test('故友重逢领奖校验入参，并在空奖励回包时回读确认结果', async () => {
    const { service } = makeHarness({ emptyClaimReply: true });
    await assert.rejects(() => service.operateFriendRecallActivity('invite', '2026111801'), /不支持/);
    await assert.rejects(() => service.operateFriendRecallActivity('claimRecallReward', 'bad'), /刷新活动后重试/);
    const res = await service.operateFriendRecallActivity('claimRecallReward', '2026111801');
    assert.deepEqual(res.rewards, []);
});

test('故友重逢自动任务仅在活动开放时领取待领奖励且不拉好友名单', async () => {
    const open = makeHarness();
    const claimed = await open.service.runFriendRecallAutomation(() => true);
    assert.deepEqual(claimed, ['claimRecallReward', 'claimReturnGift']);
    assert.ok(!open.sent.some(item => item.cmd === 17 || item.cmd === 18));

    const closed = makeHarness({ isOpen: false });
    assert.deepEqual(await closed.service.runFriendRecallAutomation(() => true), []);
    assert.ok(!closed.sent.some(item => item.method === 'Operate'));
});

test('动态编号含 friend_recall 业务字段时自动识别为故友重逢玩法', () => {
    const entries = [{
        activity: { activity_id: 2027010101, name: '故友重逢二期', begin_time: 100, end_time: 200 },
        friend_recall: { total_recall_success: 1 },
    }];
    const windows = appendMissingSceneWindows([], entries);
    const directory = buildActivityDirectory(windows, null, null, null, null);
    assert.equal(directory[0].gameplayKey, 'friend-recall');
    assert.equal(directory[0].detailTarget, 'friend-recall');
});
