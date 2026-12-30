const assert = require('node:assert/strict');
const test = require('node:test');

const {
    runExclusiveAutomationTask,
} = require('../dist/services/automation-lock');

test('automation lock serializes top-level tasks', async () => {
    let active = 0;
    let maxActive = 0;

    const task = async (delay) => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise(resolve => setTimeout(resolve, delay));
        active -= 1;
    };

    await Promise.all([
        runExclusiveAutomationTask('task-a', () => task(15)),
        runExclusiveAutomationTask('task-b', () => task(5)),
        runExclusiveAutomationTask('task-c', () => task(10)),
    ]);

    assert.equal(maxActive, 1);
});

test('automation lock allows nested calls in the same task', async () => {
    let active = 0;
    let maxActive = 0;

    await runExclusiveAutomationTask('outer', async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await runExclusiveAutomationTask('inner', async () => {
            active += 1;
            maxActive = Math.max(maxActive, active);
            await new Promise(resolve => setTimeout(resolve, 5));
            active -= 1;
        });
        active -= 1;
    });

    assert.equal(maxActive, 2);
});

test('queue timeout cancels only the waiting task and preserves the held lock', async () => {
    let release;
    const held = new Promise(resolve => { release = resolve; });
    let timedOutTaskRan = false;
    let nextTaskRan = false;
    const first = runExclusiveAutomationTask('held', () => held);
    const expired = runExclusiveAutomationTask('expired', () => { timedOutTaskRan = true; }, { waitTimeoutMs: 10 });
    const next = runExclusiveAutomationTask('next', () => { nextTaskRan = true; });
    await assert.rejects(expired, { code: 'AUTOMATION_LOCK_WAIT_TIMEOUT' });
    assert.equal(nextTaskRan, false);
    release();
    await Promise.all([first, next]);
    assert.equal(timedOutTaskRan, false);
    assert.equal(nextTaskRan, true);
});

test('queue timeout stops counting when a task starts', async () => {
    await runExclusiveAutomationTask('slow', () => new Promise(resolve => setTimeout(resolve, 30)), { waitTimeoutMs: 5 });
});

test('餐厅面板等待当前任务结束后优先执行，连续操作仍让后台任务推进', async () => {
    const order = [];
    const enqueue = (name, foreground = false) =>
        runExclusiveAutomationTask(name, () => order.push(name), { foreground });
    await Promise.all([
        enqueue('active'), enqueue('background1'), enqueue('background2'),
        enqueue('panel1', true), enqueue('panel2', true),
    ]);
    assert.deepEqual(order, ['active', 'panel1', 'background1', 'panel2', 'background2']);
});
