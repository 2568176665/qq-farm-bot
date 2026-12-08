export {};

const { AsyncLocalStorage } = require('node:async_hooks');

interface AutomationLockStore {
    exclusive: true;
    active: boolean;
}

const storage: any = new AsyncLocalStorage();
let tail: Promise<void> = Promise.resolve();
let running = false;

function runExclusiveAutomationTask<T>(
    taskName: string,
    taskFn: () => T | PromiseLike<T>,
    options: { detached?: boolean; waitTimeoutMs?: number } = {},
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
                reject(Object.assign(new Error(`等待自动任务锁超时: ${taskName}`), {
                    code: 'AUTOMATION_LOCK_WAIT_TIMEOUT', taskName,
                }));
            }, waitTimeout);
        })
        : null;

    const run = tail.then(async () => {
        if (waitTimer) clearTimeout(waitTimer);
        if (cancelled) return undefined as T;
        running = true;
        const taskStore: AutomationLockStore = { exclusive: true, active: true };
        try {
            return await storage.run(taskStore, taskFn);
        } finally {
            taskStore.active = false;
            running = false;
        }
    });
    tail = run.then(() => undefined, () => undefined);
    return waiting ? Promise.race([run, waiting]) : run;
}

function isAutomationTaskRunning(): boolean {
    return running;
}

module.exports = {
    runExclusiveAutomationTask,
    isAutomationTaskRunning,
};
