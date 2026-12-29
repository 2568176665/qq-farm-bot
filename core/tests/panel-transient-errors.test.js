const assert = require('node:assert/strict');
const test = require('node:test');
const { mountWxLoginRoutes } = require('../src/controllers/admin/wx-login-routes');
const { handleApiError } = require('../src/controllers/admin/middleware');
const { runExclusiveAutomationTask } = require('../src/services/automation-lock');

test('清理不存在的微信登录任务返回 404 而不是抛错', () => {
    const routes = new Map();
    const app = { use() {}, post() {}, get() {}, delete: (path, handler) => routes.set(path, handler) };
    mountWxLoginRoutes(app, { tokens: new Set() });
    let response;
    let status = 0;
    const res = {
        json: value => { response = value; return res; },
        status: value => { status = value; return res; },
    };
    // routes 是 Map：读取挂载的 handler 必须用 get，Map 自带的 delete 会把条目删掉。
    const handler = routes.get('/api/wx-login/tasks/:taskId');
    assert.equal(typeof handler, 'function');
    handler({ params: { taskId: 'missing' } }, res);
    assert.equal(status, 404);
    assert.deepEqual(response, { ok: false, error: 'Login task not found or expired' });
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

test('面板写操作锁等待上限与 IPC 默认超时留有充足执行余量', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const workerSource = fs.readFileSync(path.join(__dirname, '../src/core/worker.ts'), 'utf8');
    const managerSource = fs.readFileSync(path.join(__dirname, '../src/runtime/worker-manager.ts'), 'utf8');
    const lockWait = Number(workerSource.match(/PANEL_API_LOCK_WAIT_MS\s*=\s*([\d_]+)/)?.[1]?.replaceAll('_', ''));
    const ipcTimeout = Number(managerSource.match(/DEFAULT_API_CALL_TIMEOUT_MS\s*=\s*([\d_]+)/)?.[1]?.replaceAll('_', ''));
    assert.ok(lockWait >= 15000, `手动面板写操作锁等待不应低于 15s，实际 ${lockWait}`);
    assert.ok(ipcTimeout >= lockWait + 20000, `IPC 默认超时需覆盖锁等待与执行时间，实际 ${ipcTimeout}`);
});
