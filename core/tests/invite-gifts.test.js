const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');
const protobuf = require('protobufjs');
const { createInviteGiftsService } = require('../dist/services/activity-center/invite-gifts');
const inviteGifts = { groupId: '2026121600', progress: '2026121601', items: '2026121602', physical: '2026121603', beginTime: 1797523200, endTime: 1797782400 };
const root = new protobuf.Root().loadSync(path.join(__dirname, '../src/proto/activitypb.proto'), { keepCase: true });
const types = Object.fromEntries(['GetGroupRequest', 'GetGroupReply', 'QueryActivityRequest',
    'ExchangeShopRequest', 'InviteExchangeReply'].map(name => [name, root.lookupType('gamepb.activitypb.' + name)]));
const now = 1797660000;
const groupHeader = spec => ({ activity_id: spec.groupId, begin_time: spec.beginTime, end_time: spec.endTime });

function fixture() {
    const state = {
        now, gid: 1, day: '2026-12-19', calls: [], writes: [], shares: [],
        bag: [
            { id: 1050, count: 12 },
        ],
        invite: { activity: groupHeader(inviteGifts), children: [
            { activity: { activity_id: inviteGifts.progress }, invite_gifts: {
                invited: 3, tiers: [{ tier_id: 1, threshold: 2, reward: { item_id: 1050, count: 2 } }],
            } },
            { activity: { activity_id: inviteGifts.items }, catalog: { goods: [
                { goods_id: 12, status: 1, item: { item_id: 55, count: 3 }, cost: { item_id: 1050, count: 5 } },
            ] } },
            { activity: { activity_id: inviteGifts.physical }, invite_physical_shop: { goods: [
                { goods_id: 13, name: '特产', item_id: 80, cost_item_id: 1050, cost_count: 10,
                    stocks: [{ time: now + 3600, stock: 50 }, { time: now - 3600, stock: 1 }, { time: now - 7200, stock: 0 }] },
            ] } },
        ] },
    };
    let tail = Promise.resolve();
    const deps = {
        types,
        serializeMutation(fn) {
            const run = tail.then(fn);
            tail = run.catch(() => {});
            return run;
        },
        getServerTimeSec: () => state.now, getSystemDateKey: () => state.day,
        getUserState: () => ({ gid: state.gid }), getActivityWindows: async () => state.windows,
        int64String: value => String(value ?? 0), int64Number: value => Number(value) || 0,
        itemDto: item => ({ id: String(item.item_id || item.id), count: String(item.count), name: '物品' + (item.item_id || item.id) }),
        bytesToText: value => value ? Buffer.from(value).toString() : '',
        businessError: (code, message) => Object.assign(new Error(message), { code }),
        positiveDecimal(value) { assert.match(String(value), /^[1-9]\d*$/); return String(value); },
        getBag: async ({ fresh }) => {
            assert.equal(fresh, true);
            if (state.bagUnavailable) throw new Error('busy');
            return state.bag;
        },
        getBagItems: rows => rows,
        async sendMsgAsync(service, method, payload) {
            assert.equal(service, 'gamepb.activitypb.ActivityService');
            state.calls.push(method);
            if (method === 'GetGroup') {
                const id = String(types.GetGroupRequest.decode(payload).group_id);
                if (state.groupError) throw new Error('busy');
                assert.equal(id, inviteGifts.groupId);
                const group = state.invite;
                return { body: types.GetGroupReply.encode({ group }).finish() };
            }
            assert.equal(method, 'Operate');
            const { activity_id, operate_type } = types.QueryActivityRequest.decode(payload);
            const cmd = Number(operate_type);
            const id = String(activity_id);
            state.writes.push(cmd);
            if (cmd === 1) {
                const req = types.ExchangeShopRequest.decode(payload);
                const goodsId = Number(req.exchange_shop_operate.goods_id);
                assert.equal(id, goodsId === 12 ? inviteGifts.items : inviteGifts.physical);
                assert.equal(Number(req.exchange_shop_operate.count), 1);
                if (!state.noEffect) state.bag.at(-1).count -= goodsId === 12 ? 5 : 10;
                const shop_buy = state.emptyReceipt ? null : { awards: [{ id: 55, count: 3 }] };
                return { body: types.InviteExchangeReply.encode({ activity_id, operate_type, shop_buy }).finish() };
            }
            throw new Error('unexpected command');
        },
    };
    return { ...createInviteGiftsService(deps), state };
}

const expected = gift => ({ balance: 12, cost: gift.cost, itemId: gift.reward.id, count: gift.reward.count, name: gift.name });

test('邀友兑好礼独立解析进度与两类商店，只用本账号当前档位和余额，一次一份', async () => {
    assert.equal(types.GetGroupReply.fields.group.resolvedType.fields.invite_gifts.id, 131);
    const a = fixture();
    const b = fixture();
    b.state.bag.at(-1).count = 0;
    const view = await a.getInviteGifts();
    assert.equal(view.invited, 3);
    assert.equal(view.tiers[0].reward.id, '1050');
    assert.equal(view.physical[0].stock, 1);
    assert.equal(view.physical[0].nextTime, now + 3600);
    assert.equal(view.items[0].reason, '');
    assert.equal((await b.getInviteGifts()).items[0].reason, '兑换券不足');
    const item = expected(view.items[0]);
    await assert.rejects(b.exchangeInviteGift('items', '12', item), /兑换券不足/);
    const result = await a.exchangeInviteGift('items', '12', item);
    assert.equal(result.rewards[0].id, '55');
    assert.equal((await a.getInviteGifts()).balance, 7);
    await assert.rejects(a.exchangeInviteGift('items', '12', item), /余额已变化/);
    await assert.rejects(a.exchangeInviteGift('physical', '13', expected(view.physical[0])), /兑换券不足/);
    assert.deepEqual(a.state.writes, [1]);
    assert.deepEqual(b.state.writes, []);
});

test('实物兑换拒绝未来档、未解锁、缺失余额、临时变价和过期，空回执回读且不重发', async () => {
    const a = fixture();
    const gift = (await a.getInviteGifts()).physical[0];
    const goods = a.state.invite.children[2].invite_physical_shop.goods[0];
    const submit = () => a.exchangeInviteGift('physical', gift.goodsId, expected(gift));
    goods.unlock_time = now + 10;
    await assert.rejects(submit(), /尚未开放/);
    goods.unlock_time = 0;
    goods.stocks[1].stock = 0;
    await assert.rejects(submit(), /库存/);
    goods.stocks[1].stock = 1;
    goods.cost_count = 11;
    await assert.rejects(submit(), /变化/);
    goods.cost_count = 10;
    a.state.bagUnavailable = true;
    await assert.rejects(submit(), /余额未同步/);
    a.state.bagUnavailable = false;
    a.state.now = inviteGifts.endTime;
    await assert.rejects(submit(), /兑换时间/);
    a.state.now = now;
    assert.deepEqual(a.state.writes, []);
    a.state.emptyReceipt = true;
    await submit();
    assert.deepEqual(a.state.writes, [1]);
    const b = fixture();
    b.state.emptyReceipt = b.state.noEffect = true;
    await assert.rejects(b.exchangeInviteGift('physical', gift.goodsId, expected(gift)), /未确认/);
    assert.deepEqual(b.state.writes, [1]);
});
