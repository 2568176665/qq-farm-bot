const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');
const { createWorkerManager } = require('../dist/runtime/worker-manager');

test('卡死恢复必须等旧账号进程退出，未退出时不启动替代进程', async () => {
    const children = [];
    const logs = [];
    class Child extends EventEmitter {
        constructor() { super(); children.push(this); }
        postMessage() {}
        terminate() { this.terminated = true; }
    }
    const workers = {};
    const manager = createWorkerManager({
        WorkerThread: Child, processRef: { env: {} }, workerScriptPath: 'fake.js',
        workers, globalLogs: [], log: (_tag, message) => logs.push(message), addAccountLog() {},
        buildConfigSnapshotForAccount: () => ({}),
    });
    const account = { id: 'test', name: 'test', code: 'fake' };
    manager.startWorker(account);
    const first = children[0];
    first.emit('message', { type: 'automation_task_stuck', task: 'held', durationMs: 900000 });
    await new Promise(resolve => setTimeout(resolve, 1700));
    assert.equal(first.terminated, true);
    assert.equal(children.length, 1);
    assert.equal(workers.test.process, first);
    assert.ok(logs.some(message => message.includes('未确认退出')));
    first.emit('exit', 1, null);
    assert.equal(children.length, 2);
    assert.equal(workers.test.process, children[1]);
});

test('恢复期间手动停止会取消后续重启', () => {
    const children = [];
    class Child extends EventEmitter {
        constructor() { super(); children.push(this); }
        postMessage() {}
        terminate() {}
    }
    const workers = {};
    const manager = createWorkerManager({
        WorkerThread: Child, processRef: { env: {} }, workerScriptPath: 'fake.js', workers, globalLogs: [],
        log() {}, addAccountLog() {}, buildConfigSnapshotForAccount: () => ({}),
    });
    manager.startWorker({ id: 'test', name: 'test', code: 'fake' });
    children[0].emit('message', { type: 'automation_task_stuck' });
    manager.stopWorker('test');
    children[0].emit('exit', 0, null);
    assert.equal(children.length, 1);
    assert.equal(workers.test, undefined);
});
