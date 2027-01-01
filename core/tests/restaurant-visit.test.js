'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

function mock(path, exports) {
    const id = require.resolve(path);
    require.cache[id] = { id, filename: id, loaded: true, exports };
}

const calls = [];
let handler = async () => ({});
const codec = {
    verify: () => null,
    create: x => x,
    encode: x => ({ finish: () => Buffer.from(JSON.stringify(x)) }),
    decode: buf => (buf && buf.length ? JSON.parse(Buffer.from(buf).toString()) : {}),
};
mock('../src/utils/proto', { types: new Proxy({}, { get: () => codec }) });
mock('../src/utils/network', {
    sendMsgAsync: async (service, method, body) => {
        const payload = JSON.parse(Buffer.from(body).toString());
        calls.push({ service, method, payload });
        const reply = await handler(service, method, payload);
        return { body: Buffer.from(JSON.stringify(reply || {})) };
    },
});

const restaurant = require('../src/services/restaurant');
const { handleApiError } = require('../src/controllers/admin/middleware');

function reset(handlerImpl) {
    calls.length = 0;
    handler = handlerImpl;
}

test('BOT 好友自动带 BOT 标记重试并缓存，EnterScene 返回未建餐厅时透出真实原因而非首次参数错误', async () => {
    reset(async (_service, method, payload) => {
        if (method === 'EnterScene' && !payload.host_type_or_bot) {
            throw Object.assign(new Error('gamepb.visitpb.VisitService.EnterScene code=1000020 请求参数错误'), { code: 1000020 });
        }
        if (method === 'EnterScene') {
            throw Object.assign(new Error('gamepb.visitpb.VisitService.EnterScene code=1054003 餐厅未创建'), { code: 1054003, errorMessage: '餐厅未创建' });
        }
        return {};
    });

    let caught;
    await assert.rejects(restaurant.visitFriendAndCleanTrash(10001), err => { caught = err; return true; });
    assert.equal(caught.message, '好友 10001：餐厅未创建');
    assert.equal(caught.code, 1054003);
    const enters = calls.filter(c => c.method === 'EnterScene');
    assert.equal(enters.length, 2);
    assert.equal(enters[0].payload.host_type_or_bot, undefined);
    assert.equal(enters[1].payload.host_type_or_bot, 1);
    assert.equal(calls.filter(c => c.method === 'LeaveScene').length, 0, '未进入场景不应发 LeaveScene');

    let body, status = 200;
    handleApiError({ status: code => { status = code; return { json: value => { body = value; } }; }, json: value => { body = value; } }, caught);
    assert.equal(status, 200);
    assert.equal(body.ok, false);
    assert.equal(body.error, '好友 10001：餐厅未创建');

    calls.length = 0;
    await assert.rejects(restaurant.visitFriendAndCleanTrash(10001));
    assert.equal(calls.filter(c => c.method === 'EnterScene').length, 1, '服务端已接受 BOT 参数后应缓存标记');
    assert.equal(calls.find(c => c.method === 'EnterScene').payload.host_type_or_bot, 1);
});

test('BOT 好友进入场景后清理失败仍退出 BOT 会话并标明好友身份', async () => {
    reset(async (_service, method) => {
        if (method === 'CleanTrash') {
            throw Object.assign(new Error('code=1054003 餐厅未创建'), { code: 1054003, errorMessage: '餐厅未创建' });
        }
        return {};
    });
    await assert.rejects(restaurant.visitFriendAndCleanTrash(10002, { isBot: true }), err => err.message === '好友 10002：餐厅未创建');
    const leaves = calls.filter(c => c.method === 'LeaveScene');
    assert.equal(leaves.length, 1);
    assert.equal(leaves[0].payload.host_type_or_bot, 1);
});

test('真人好友串门不触发 BOT 重试，非参数错误也不重试', async () => {
    reset(async (_service, method) => method === 'CleanTrash'
        ? { cleaned_count: 2, rewards: [{ id: 1104, count: 10 }] }
        : {});
    const result = await restaurant.visitFriendAndCleanTrash(1261299603);
    assert.equal(result.cleanedCount, 2);
    assert.equal(result.expGain, 10);
    assert.equal(calls.filter(c => c.method === 'EnterScene').length, 1);
    assert.equal(calls.find(c => c.method === 'LeaveScene').payload.host_type_or_bot, undefined);

    reset(async (_service, method) => {
        if (method === 'EnterScene') throw Object.assign(new Error('code=1054001 拒绝访问'), { code: 1054001 });
        return {};
    });
    await assert.rejects(restaurant.visitFriendAndCleanTrash(1261299603), /1054001/);
    assert.equal(calls.filter(c => c.method === 'EnterScene').length, 1);
});

test('餐厅概览子查询串行执行，单项失败仍返回其余概览数据', async () => {
    let active = 0;
    let maxActive = 0;
    reset(async (_service, method) => {
        if (method === 'GetRestaurant') return { data: { base: { level: 13 } } };
        active++;
        maxActive = Math.max(maxActive, active);
        await new Promise(resolve => setTimeout(resolve, 8));
        active--;
        if (method === 'GetEmployOverview') throw new Error('模拟员工接口失败');
        return {};
    });
    const overview = await restaurant.getRestaurantOverview();
    assert.equal(maxActive, 1, `子查询不应并发堆叠，实际峰值并发 ${maxActive}`);
    assert.equal(overview.available, true);
    assert.ok(overview.sectionErrors.includes('员工信息读取失败'));
});

test('手动派遣学艺仅在进场成功后派遣，失败也离场', async () => {
    const input = { friendGid: 888, courseId: 12 };
    reset(async () => ({}));
    await restaurant.dispatchStudy(input);
    assert.deepEqual(calls.map(c => c.method), ['EnterScene', 'DispatchStudy', 'LeaveScene']);
    assert.equal(calls[1].payload.course_id, 12);
    reset(async (_, method) => {
        if (method === 'DispatchStudy') throw Object.assign(new Error('未开放'), { code: 1054101 });
    });
    await assert.rejects(restaurant.dispatchStudy(input), /未开放/);
    assert.deepEqual(calls.map(c => c.method), ['EnterScene', 'DispatchStudy', 'LeaveScene']);
    reset(async () => { throw new Error('拒绝进入'); });
    await assert.rejects(restaurant.dispatchStudy(input), /拒绝进入/);
    assert.deepEqual(calls.map(c => c.method), ['EnterScene']);
});

test('研发加速仅对未结束的在研菜品使用一次时钟，无余额不发送', async () => {
    let balance = 0;
    reset(async (_, method) => {
        if (method === 'GetAllRecipeProgress') return {
            recipes: [1, 2, 3, 4].map(id => ({ progress: {
                recipe_id: id, status: id === 1 ? 3 : 4,
                research: { end_ms: id === 2 ? 1 : Date.now() + 60000 },
            } })),
        };
        if (method === 'GetBag') return { virtual_items: [{ id: 1035, count: balance }] };
        return {};
    });
    assert.equal(await restaurant.speedUpActiveResearch(), null);
    balance = 10;
    await restaurant.speedUpActiveResearch();
    assert.deepEqual(calls.filter(c => c.method === 'SpeedUpRecipeResearch').map(c => c.payload),
        [{ recipe_id: 3, count: 1 }]);
});

test('装修房间展示真实家具坐标，服务端预检拒绝时不保存', async () => {
    reset(async (_, method) => {
        if (method === 'GetRestaurant') return { data: { base: { level: 13 }, layout: {
            version: 6, furnitures: [{ instance_id: 77, item_id: 18010001,
                pos: { area_type: 102, grid_x: 7, grid_y: 5, rotation: 2 } }],
        } } };
        if (method === 'PreviewSaveLayout') throw new Error('家具占格');
        return {};
    });
    const { layout } = await restaurant.getRestaurantOverview();
    assert.equal(layout.version, 6);
    assert.equal(layout.furnitures[0].name, '桌椅');
    assert.deepEqual(layout.furnitures[0].pos, { areaType: 102, gridX: 7, gridY: 5, rotation: 2 });
    await assert.rejects(restaurant.placeFurnitureAt({ instanceId: 77, gridX: 8, gridY: 5 }), /家具占格/);
    assert.equal(calls.some(c => c.method === 'SaveLayout'), false);
});

test('餐厅任务按场景读取、去重，拒绝跨场景和已领取任务', async () => {
    const task = { id: 600003, progress: 2, total_progress: 2, is_unlocked: true };
    reset(async (_, method) => method === 'TaskInfo'
        ? { task_info: { daily_tasks: [task], tasks: [task, { ...task, id: 123 }] } }
        : { items: [{ id: 1034, count: 3 }] });
    const tasks = await restaurant.getRestaurantTasks();
    assert.equal(tasks.length, 1);
    assert.equal(calls[0].payload.global_scene_id, 3);
    assert.equal((await restaurant.claimRestaurantTask(task.id))[0].count, 3);
    task.is_claimed = true;
    await assert.rejects(restaurant.claimRestaurantTask(task.id), /不可领取/);
    await assert.rejects(restaurant.claimRestaurantTask(123), /不可领取/);
    assert.equal(calls.filter(c => c.method === 'ClaimTaskReward').length, 1);
});

test('餐厅商城限制货架，购买前复核价格、资格与限购，拒绝重复扣款', async () => {
    const goods = { goods_id: 999, is_available: true, price: { id: 1034, count: 20 },
        purchase_limit: { limit_count: 1, bought_count: 0 } };
    reset(async (_, method) => method === 'Purchase' ? { success: true, goods_id: 999 } : { goods_list: [goods] });
    await assert.rejects(restaurant.getRestaurantMall(1), /货架/);
    const request = { slot: 8, goodsId: 999, currency: 1034, price: 20 };
    await restaurant.buyRestaurantGoods(request);
    assert.deepEqual(calls[0].payload, { global_scene_id: 3, slot_type: 8, is_manual_open: true });
    assert.deepEqual(calls[1].payload, { goods_id: 999, count: 1 });
    goods.price.count++;
    await assert.rejects(restaurant.buyRestaurantGoods(request), /价格/);
    goods.price.count--;
    goods.purchase_limit.bought_count++;
    await assert.rejects(restaurant.buyRestaurantGoods(request), /不可购买/);
    goods.purchase_limit.bought_count--;
    goods.ad_only = true;
    await assert.rejects(restaurant.buyRestaurantGoods(request), /不可购买/);
    assert.equal(calls.filter(c => c.method === 'Purchase').length, 1);
});

test('任务商城路由传递账号和货架，领奖与购买走独立写接口', async () => {
    const routes = new Map();
    const register = (path, handler) => routes.set(path, handler);
    const provider = { resolveAccountId: id => id };
    const { mountRestaurantRoutes } = require('../src/controllers/admin/restaurant-routes');
    mountRestaurantRoutes({ get: register, post: register }, { provider });
    for (const [path, key, args] of [
        ['tasks', 'getRestaurantTasks', []], ['mall', 'getRestaurantMall', [9]],
        ['tasks/claim', 'claimRestaurantTask', [500001]], ['mall/buy', 'buyRestaurantGoods', [{ id: 500001 }]],
    ]) {
        provider[key] = (...values) => values;
        const response = await routes.get('/api/restaurant/' + path)({
            headers: { 'x-account-id': 'a' }, query: { slot: '9' }, body: { id: 500001 },
        }, { json: value => value });
        assert.deepEqual(response, { ok: true, data: ['a', ...args] });
    }
});

test('查看学艺课程按指定好友读取并保留等级与预览奖励', async () => {
    reset(async () => ({ courses: [{ course_id: 1902001, course_tier: 2,
        config: { reward_item: { id: 1034, count: 8 } } }] }));
    const result = await restaurant.getStudyCourses('99');
    assert.deepEqual(calls[0].payload, { friend_gid: 99, field_2: 0 });
    assert.equal(result.courses[0].courseTier, 2);
    assert.equal(result.courses[0].rewardPreview.count, 8);
    await assert.rejects(restaurant.getStudyCourses(-1), /gid 无效/);
    assert.equal(calls.length, 1);
});

test('餐厅任务自动领取只处理已完成且解锁的任务，去重、隔离失败并核对空回包', async () => {
    const auto = require('../src/services/restaurant-auto');
    const settings = { restaurant_auto_enabled: true, restaurant_auto_claim_tasks: true };
    assert.equal(auto.isRestaurantAutomationEnabled(settings), true);
    const ready = { id: 500011, is_unlocked: true, progress: 3, total_progress: 3 };
    const tasks = [ready, ready, { ...ready, id: 600012 }, { ...ready, id: 500013, is_claimed: true },
        { ...ready, id: 600014, progress: 1 }, { ...ready, id: 500015, is_unlocked: false },
        { ...ready, id: 500016 }, { ...ready, id: 500017 }, { ...ready, id: 99 }];
    reset(async (_, method, body) => {
        if (method === 'TaskInfo') return { task_info: { tasks } };
        if (method === 'ClaimTaskReward') {
            if (body.id === 500011) throw new Error('拒绝领取');
            if (body.id === 600012) return { items: [{ id: 1034, count: 10 }] };
            if (body.id === 500016) return { task_info: { tasks: [{ ...ready, id: 500016, is_claimed: true }] } };
        }
        return {};
    });
    await auto.claimCompletedTasks({ ...settings, restaurant_auto_enabled: false });
    await auto.claimCompletedTasks({ ...settings, restaurant_auto_claim_tasks: false });
    assert.equal(calls.length, 0);
    const result = await auto.claimCompletedTasks(settings);
    assert.deepEqual(result.claimed, [600012, 500016]);
    assert.equal(result.errors.length, 2);
    assert.deepEqual(calls.filter(c => c.method === 'ClaimTaskReward').map(c => c.payload.id), [500011, 600012, 500016, 500017]);
    await auto.claimCompletedTasks(settings);
    assert.equal(calls.filter(c => c.method === 'ClaimTaskReward').length, 4);
});

test('每日任务合并领取，奖励不能替代逐项确认，旧快照不重发', async () => {
    const auto = require('../src/services/restaurant-auto');
    const settings = { restaurant_auto_enabled: true, restaurant_auto_claim_tasks: true };
    const tasks = [600001, 600002, 600003].map(id => ({
        id, is_unlocked: true, progress: id === 600003 ? 0 : 1, total_progress: 1,
    }));
    reset(async (_, method) => method === 'TaskInfo' ? { task_info: { tasks } } : {
        items: [{ id: 1036, count: 50 }],
        task_info: { tasks: [{ ...tasks[0], is_claimed: true }, tasks[1], tasks[2]] },
    });
    const result = await auto.claimCompletedTasks(settings);
    assert.deepEqual(result.claimed, [600001]);
    assert.match(result.errors.join(), /600002/);
    await auto.claimCompletedTasks(settings);
    assert.deepEqual(calls.map(c => c.method), ['TaskInfo', 'BatchClaimTaskReward', 'TaskInfo']);
    assert.deepEqual(calls[1].payload, { ids: [600001, 600002] });
});

test('好友餐厅每轮最多五位，轮换覆盖后续好友且去重', () => {
    const { nextRestaurantFriends } = require('../src/services/restaurant-auto');
    const ids = [1, 1, 2, 3, 4, 5, 6, 7];
    assert.deepEqual(nextRestaurantFriends(ids), [1, 2, 3, 4, 5]);
    assert.deepEqual(nextRestaurantFriends(ids), [6, 7, 1, 2, 3]);
    assert.deepEqual(nextRestaurantFriends([]), []);
    assert.deepEqual(nextRestaurantFriends([8, 8]), [8]);
});

test('业务循环重启不叠加任务监听，餐厅完成推送可独立于农场开关领取，停用后不再提交', async () => {
    const events = new (require('node:events').EventEmitter)();
    const settings = { restaurant_auto_enabled: true, restaurant_auto_claim_tasks: true, task: false };
    const timers = new Map();
    const net = require('../src/utils/network');
    net.networkEvents = events;
    mock('../src/models/store', { isAutomationOn: key => settings[key], getAutomation: () => settings });
    mock('../src/services/scheduler', { createScheduler: () => ({
        setTimeoutTask: (key, delay, callback) => timers.set(key, callback),
        clearAll: () => timers.clear(),
    }) });
    mock('../src/services/stats', {});
    mock('../src/services/automation-lock', { runExclusiveAutomationTask: (_, run) => run() });
    delete require.cache[require.resolve('../src/services/task')];
    const tasks = require('../src/services/task');
    tasks.initTaskSystem({ bootstrap: false });
    tasks.initTaskSystem({ bootstrap: false });
    assert.equal(events.listenerCount('taskInfoNotify'), 1);
    const info = { tasks: [{ id: 500099, progress: 1, total_progress: 1, is_unlocked: true }] };
    assert.equal(tasks.normalizeTaskInfo(info).otherTasks.length, 0);
    reset(async (_, method) => method === 'TaskInfo' ? { task_info: info } : { items: [{ id: 1034, count: 3 }] });
    events.emit('taskInfoNotify', info, { globalSceneId: 1 });
    events.emit('taskInfoNotify', info, { globalSceneId: 3 });
    assert.equal(timers.size, 1);
    await timers.get('restaurant_task_claim')();
    assert.deepEqual(calls.map(c => c.method), ['TaskInfo', 'ClaimTaskReward']);
    settings.restaurant_auto_enabled = false;
    await timers.get('restaurant_task_claim')();
    assert.equal(calls.length, 2);
    tasks.cleanupTaskSystem();
    assert.equal(events.listenerCount('taskInfoNotify'), 0);
});

test('机器人课程参数错误后用机器人身份查询、派遣与离场', async () => {
    reset(async (_, method, payload) => {
        if (method === 'GetStudyCandidates' && !payload.field_2) throw new Error('code: 1000020');
        return {};
    });
    await restaurant.getStudyCourses(29309);
    await restaurant.dispatchStudy({ friendGid: 29309, courseId: 12 });
    assert.deepEqual(calls.map(c => c.payload.field_2 ?? c.payload.host_type_or_bot ?? c.payload.num_or_option), [0, 1, 1, 1, 1]);
});

test('缺布局不动，按灶台调整超编岗位并保留长整数雇佣编号', async () => {
    const staff = { members: [1, 2, 3].map(i => ({ post_type: 2, hire_option_id: 1,
        can_change_job: true, staff_instance_uid: '900719925474099' + i })), max_staff_count: 3,
        post_counts: [1, 2].map(post_type => ({ post_type, unlocked: 3 })) };
    const furnitures = [];
    reset(async (_, method) => {
        if (method === 'GetRestaurant') return { data: { base: {}, layout: { furnitures } } };
        if (method === 'GetEmployOverview') return { employ_info: staff };
        if (method === 'ChangeStaffJob') staff.members[0].post_type = 1;
    });
    const auto = { restaurant_auto_reassign: true };
    assert.equal(await restaurant.optimizeStaff(auto), undefined);
    furnitures.push({ item_id: 18020001, pos: {} });
    assert.match(await restaurant.optimizeStaff(auto), /厨师/);
    assert.equal(calls.filter(c => c.method === 'ChangeStaffJob').length, 1);
    assert.equal(await restaurant.optimizeStaff(auto), undefined);
});

test('补雇只用最低价 NPC 且不得突破金币保底', async () => {
    let balance = 2335;
    reset(async (_, method) => {
        if (method === 'GetRestaurant') return { data: { base: {}, layout: { furnitures: [{ item_id: 18020001, pos: {} }] } } };
        if (method === 'GetEmployOverview') return { employ_info: { max_staff_count: 2, post_counts: [{ post_type: 1, unlocked: 1 }] } };
        if (method === 'GetStaffCandidates') return { candidates: [{ candidate_type: 1, npc_candidate_id: 18,
            hire_options: [{ option_id: 2, price: 672 }, { option_id: 1, price: 336 }] }] };
        if (method === 'GetBag') return { virtual_items: [{ id: 1034, count: balance }] };
        if (method === 'HireStaff') return { result: { member: { post_type: 1 } } };
    });
    const auto = { restaurant_auto_hire: true };
    await restaurant.optimizeStaff(auto);
    assert.equal(calls.some(c => c.method === 'HireStaff'), false);
    balance++;
    await restaurant.optimizeStaff(auto);
    assert.deepEqual(calls.filter(c => c.method === 'HireStaff').map(c => c.payload.param),
        [{ field_1: 1, hire_option_id: 1, post_type: 1, candidate_id: 18 }]);
});
