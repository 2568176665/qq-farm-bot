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
mock('../dist/utils/proto', { types: new Proxy({}, { get: () => codec }) });
mock('../dist/utils/network', {
    sendMsgAsync: async (service, method, body) => {
        const payload = JSON.parse(Buffer.from(body).toString());
        calls.push({ service, method, payload });
        const reply = await handler(service, method, payload);
        return { body: Buffer.from(JSON.stringify(reply || {})) };
    },
});

const restaurant = require('../dist/services/restaurant');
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
