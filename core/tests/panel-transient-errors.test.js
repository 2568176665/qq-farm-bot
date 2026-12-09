const assert = require('node:assert/strict');
const test = require('node:test');
const { mountWxLoginRoutes } = require('../src/controllers/admin/wx-login-routes');
const { handleApiError } = require('../src/controllers/admin/middleware');
const { runExclusiveAutomationTask } = require('../src/services/automation-lock');

test('清理不存在的微信登录任务可重复执行', () => {
    const routes = new Map();
    const app = { use() {}, post() {}, get() {}, delete: (path, handler) => routes.set(path, handler) };
    mountWxLoginRoutes(app, { tokens: new Set() });
    let response;
    const res = { json: value => { response = value; return res; }, status: () => { throw new Error('unexpected status'); } };
    routes.get('/api/wx-login/tasks/:taskId')({ params: { taskId: 'missing' } }, res);
    assert.deepEqual(response, { ok: true });
});

test('等待锁超时返回可识别的繁忙状态且不执行过期任务', async () => {
    let release;
    const held = runExclusiveAutomationTask('test-holder', () => new Promise(resolve => { release = resolve; }));
    let ran = false;
    let error;
    try {
        await runExclusiveAutomationTask('api:getBag', () => { ran = true; }, { waitTimeoutMs: 10 });
    } catch (cause) { error = cause; }
    let response;
    handleApiError({ json: value => { response = value; } }, error);
    assert.equal(response.code, 'AUTOMATION_LOCK_WAIT_TIMEOUT');
    assert.equal(response.ok, false);
    release();
    await held;
    await runExclusiveAutomationTask('after', () => {});
    assert.equal(ran, false);
});
