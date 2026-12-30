export {};

const { AsyncLocalStorage } = require('node:async_hooks');
const { createModuleLogger } = require('./logger');
const lockLogger = createModuleLogger('automation-lock');
const SLOW_TASK_MS = 5 * 60 * 1000;
const STUCK_TASK_MS = 15 * 60 * 1000;
let onStuckTask: ((name: string, durationMs: number) => void) | null = null;

function setStuckTaskHandler(handler: (name: string, durationMs: number) => void): void {
    onStuckTask = handler;
}

interface AutomationLockStore {
    exclusive: true;
    active: boolean;
}

const storage: any = new AsyncLocalStorage();
const foregroundQueue: Array<() => void> = [];
const regularQueue: Array<() => void> = [];
let reserved = false;

function releaseTurn(wasForeground: boolean): void {
    const next = wasForeground
        ? regularQueue.shift() ?? foregroundQueue.shift()
        : foregroundQueue.shift() ?? regularQueue.shift();
    if (next) next();
    else reserved = false;
}
let running = false;
let runningTask = '';

function runExclusiveAutomationTask<T>(
    taskName: string,
    taskFn: () => T | PromiseLike<T>,
    options: { detached?: boolean; waitTimeoutMs?: number; foreground?: boolean } = {},
): Promise<T> {
    const store: AutomationLockStore | undefined = storage.getStore();
    if (!options.detached && store && store.exclusive && store.active) return Promise.resolve(taskFn());

    let cancelled = false;
    let waitTimer: ReturnType<typeof setTimeout> | undefined;
    const waitTimeout = Number(options.waitTimeoutMs);
    const waiting = Number.isFinite(waitTimeout) && waitTimeout > 0
        ? new Promise<never>((_resolve, reject) => {
            waitTimer = setTimeout(() => {
                cancelled = true;
                lockLogger.warn(`自动任务锁等待超时: ${taskName}`, {
                    module: 'automation', event: '自动任务锁等待超时', task: taskName, owner: runningTask, waitMs: waitTimeout,
                });
                reject(Object.assign(new Error(`等待自动任务锁超时: ${taskName}`), {
                    code: 'AUTOMATION_LOCK_WAIT_TIMEOUT', taskName,
                }));
            }, waitTimeout);
        })
        : null;

    const foreground = options.foreground === true;
    const turn = new Promise<void>(resolve => {
        if (reserved) {
            const queue = foreground ? foregroundQueue : regularQueue;
            queue.push(resolve);
        } else {
            reserved = true;
            resolve();
        }
    });
    const run = turn.then(async () => {
        if (waitTimer) clearTimeout(waitTimer);
        if (cancelled) return undefined as T;
        running = true;
        runningTask = taskName;
        const taskStore: AutomationLockStore = { exclusive: true, active: true };
        const startedAt = Date.now();
        const slowTimer = setTimeout(() => {
            lockLogger.warn(`自动任务持锁时间过长: ${taskName}`, {
                module: 'automation', event: '自动任务锁', task: taskName, durationMs: Date.now() - startedAt,
            });
        }, SLOW_TASK_MS);
        slowTimer.unref();
        const stuckTimer = setTimeout(() => {
            if (onStuckTask) onStuckTask(taskName, Date.now() - startedAt);
        }, STUCK_TASK_MS);
        stuckTimer.unref();
        try {
            return await storage.run(taskStore, taskFn);
        } finally {
            clearTimeout(slowTimer);
            clearTimeout(stuckTimer);
            taskStore.active = false;
            running = false;
            runningTask = '';
        }
    });
    const release = () => releaseTurn(foreground);
    run.then(release, release);
    return waiting ? Promise.race([run, waiting]) : run;
}

function isAutomationTaskRunning(): boolean {
    return running;
}

module.exports = {
    runExclusiveAutomationTask,
    isAutomationTaskRunning,
    setStuckTaskHandler,
};
