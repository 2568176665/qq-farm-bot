const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const schedulerSource = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'services', 'friend', 'scheduler.ts'),
    'utf8',
);

test('延迟未到点的日志走节流函数，不再每轮直写', () => {
    assert.match(schedulerSource, /logStealDelayedThrottled\(plan\.stealDelayed\);/);
    assert.doesNotMatch(
        schedulerSource,
        /if \(plan\.stealDelayed > 0\) \{\s*\n\s*log\('好友'/,
        '仍保留逐轮直写日志的分支',
    );
});

test('人数不变时 10 分钟内只上报一次，人数变化立即上报', () => {
    assert.match(schedulerSource, /const STEAL_DELAYED_LOG_INTERVAL_MS: number = 10 \* 60 \* 1000;/);
    assert.match(schedulerSource, /const changed: boolean = count !== lastStealDelayedLogCount;/);
    assert.match(schedulerSource, /if \(!changed && now - lastStealDelayedLogAt < STEAL_DELAYED_LOG_INTERVAL_MS\) return;/);
});

test('回到零时清掉计数，下一次进入延迟窗口能立刻看到第一条', () => {
    assert.match(schedulerSource, /if \(count <= 0\) \{\s*\n\s*\/\/[^\n]*\n\s*lastStealDelayedLogCount = 0;\s*\n\s*return;/);
});
