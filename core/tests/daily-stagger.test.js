const test = require('node:test');
const assert = require('node:assert/strict');

const {
    DAILY_STAGGER_SLOTS,
    DAILY_STAGGER_SLOT_MS,
    DAILY_STAGGER_WINDOW_MS,
    getDailyStaggerOffsetMs,
    getLocalMsSinceMidnight,
    getDailyStaggerUntilMs,
    isInDailyStaggerWindow,
    formatStaggerDuration,
} = require('../dist/services/daily-stagger');

// 2026-12-28 00:00:00 Asia/Shanghai = 2026-12-27 16:00:00 UTC
const SHANGHAI_MIDNIGHT_MS = Date.parse('2026-12-27T16:00:00.000Z');
const TZ = 'Asia/Shanghai';

test('错峰窗口常量：20 档 × 30 秒 = 10 分钟覆盖全天需要', () => {
    assert.equal(DAILY_STAGGER_SLOTS, 20);
    assert.equal(DAILY_STAGGER_SLOT_MS, 30_000);
    assert.equal(DAILY_STAGGER_WINDOW_MS, 20 * 30_000);
});

test('空账号不延迟；数字账号取模得到固定档位；非数字账号按哈希稳定派生', () => {
    assert.equal(getDailyStaggerOffsetMs(''), 0);
    assert.equal(getDailyStaggerOffsetMs(null), 0);
    assert.equal(getDailyStaggerOffsetMs('  '), 0);
    assert.equal(getDailyStaggerOffsetMs('1'), 30_000);
    assert.equal(getDailyStaggerOffsetMs('21'), 30_000);
    assert.equal(getDailyStaggerOffsetMs('19'), 19 * 30_000);
    const hashed = getDailyStaggerOffsetMs('account-abc');
    assert.equal(hashed % 30_000, 0);
    assert.ok(hashed >= 0 && hashed < DAILY_STAGGER_WINDOW_MS);
    assert.equal(getDailyStaggerOffsetMs('account-abc'), hashed, '同一账号每天偏移一致');
});

test('按配置时区计算当天已过毫秒数，不依赖机器本地时区', () => {
    assert.equal(getLocalMsSinceMidnight(SHANGHAI_MIDNIGHT_MS, TZ), 0);
    assert.equal(getLocalMsSinceMidnight(SHANGHAI_MIDNIGHT_MS + 90_000, TZ), 90_000);
    // UTC 时区同一时刻已经是前一天 16:00
    assert.equal(getLocalMsSinceMidnight(SHANGHAI_MIDNIGHT_MS, 'UTC'), 16 * 3600 * 1000);
    // 轮播后的毫秒部分也要保留，不能取整成秒
    assert.equal(getLocalMsSinceMidnight(SHANGHAI_MIDNIGHT_MS + 1234, TZ), 1234);
});

test('错峰窗口结束时间 = 当天零点 + 账号偏移；窗口内才延迟', () => {
    // accountId=1 → 偏移 30 秒
    assert.equal(getDailyStaggerUntilMs('1', SHANGHAI_MIDNIGHT_MS + 10_000, TZ), SHANGHAI_MIDNIGHT_MS + 30_000);
    assert.equal(isInDailyStaggerWindow('1', SHANGHAI_MIDNIGHT_MS + 10_000, TZ), true);
    assert.equal(isInDailyStaggerWindow('1', SHANGHAI_MIDNIGHT_MS + 29_999, TZ), true);
    assert.equal(isInDailyStaggerWindow('1', SHANGHAI_MIDNIGHT_MS + 30_000, TZ), false);
    // 偏移为 0 的账号（空或取模为 0）永远不延迟
    const untilZero = getDailyStaggerUntilMs('', SHANGHAI_MIDNIGHT_MS + 10_000, TZ);
    assert.equal(untilZero, 0);
    assert.equal(isInDailyStaggerWindow('', SHANGHAI_MIDNIGHT_MS + 10_000, TZ), false);
    // 过了窗口的当天其余时间不再延迟
    assert.equal(isInDailyStaggerWindow('1', SHANGHAI_MIDNIGHT_MS + 12 * 3600 * 1000, TZ), false);
});

test('跨日零点前不误判为当天错峰', () => {
    const beforeMidnight = SHANGHAI_MIDNIGHT_MS - 5_000;
    // 23:59:55 时“当天零点 + 30 秒”早已过去
    assert.equal(isInDailyStaggerWindow('1', beforeMidnight, TZ), false);
    assert.equal(getDailyStaggerUntilMs('1', beforeMidnight, TZ) < beforeMidnight, true);
});

test('错峰时长格式化为秒/分钟/分秒', () => {
    assert.equal(formatStaggerDuration(0), '0秒');
    assert.equal(formatStaggerDuration(45_000), '45秒');
    assert.equal(formatStaggerDuration(60_000), '1分钟');
    assert.equal(formatStaggerDuration(90_000), '1分30秒');
    assert.equal(formatStaggerDuration(570_000), '9分30秒');
});
