const test = require('node:test');
const assert = require('node:assert/strict');

const {
    reserveFutureLayoutWithTimeout,
    getReserveMaxWaitMin,
    resetRegisteredLayouts,
} = require('../dist/services/farm/layout-reservation');

const GRID_1_TO_12 = Array.from({ length: 12 }, (_, idx) => idx + 1);

test('2x2 预留等待超时后释放地块，把空地交回普通种植', () => {
    resetRegisteredLayouts();
    const prevEnv = process.env.FARM_2X2_RESERVE_MAX_WAIT_MIN;
    process.env.FARM_2X2_RESERVE_MAX_WAIT_MIN = '30';
    const realNow = Date.now;
    const baseTime = 1_700_000_000_000;
    try {
        Date.now = () => baseTime;
        const first = reserveFutureLayoutWithTimeout(20001, [1, 2], GRID_1_TO_12, 2);
        assert.ok(first.reservation, '首次有半块区域空着时应当预留');
        assert.deepEqual(first.reservation.layout.landIds, [5, 6, 1, 2]);
        assert.equal(first.expiredLayout, null);

        Date.now = () => baseTime + 40 * 60 * 1000;
        const second = reserveFutureLayoutWithTimeout(20001, [1, 2], GRID_1_TO_12, 2);
        assert.equal(second.reservation, null, '超过 30 分钟仍未清空应释放预留');
        assert.deepEqual(second.expiredLayout?.landIds, [5, 6, 1, 2]);
        assert.equal(second.waitMinutes, 30);

        const third = reserveFutureLayoutWithTimeout(20001, [1, 2], GRID_1_TO_12, 2);
        assert.equal(third.reservation, null, '同一空地快照在未变化前不应立刻再次预留');
    } finally {
        Date.now = realNow;
        resetRegisteredLayouts();
        if (prevEnv === undefined) delete process.env.FARM_2X2_RESERVE_MAX_WAIT_MIN;
        else process.env.FARM_2X2_RESERVE_MAX_WAIT_MIN = prevEnv;
    }
});

test('未超时继续保留预留，且设置 0 分钟可关闭超时限制', () => {
    resetRegisteredLayouts();
    const prevEnv = process.env.FARM_2X2_RESERVE_MAX_WAIT_MIN;
    const realNow = Date.now;
    const baseTime = 1_700_000_000_000;
    try {
        process.env.FARM_2X2_RESERVE_MAX_WAIT_MIN = '30';
        Date.now = () => baseTime;
        const first = reserveFutureLayoutWithTimeout(20002, [3, 4], GRID_1_TO_12, 2);
        assert.ok(first.reservation);

        Date.now = () => baseTime + 10 * 60 * 1000;
        const second = reserveFutureLayoutWithTimeout(20002, [3, 4], GRID_1_TO_12, 2);
        assert.deepEqual(second.reservation?.layout.landIds, first.reservation.layout.landIds);
        assert.equal(second.expiredLayout, null);

        process.env.FARM_2X2_RESERVE_MAX_WAIT_MIN = '0';
        assert.equal(getReserveMaxWaitMin(), 0);
        Date.now = () => baseTime + 180 * 60 * 1000;
        const unlimited = reserveFutureLayoutWithTimeout(20002, [3, 4], GRID_1_TO_12, 2);
        assert.ok(unlimited.reservation, '设置为 0 分钟时不因超时释放预留');
    } finally {
        Date.now = realNow;
        resetRegisteredLayouts();
        if (prevEnv === undefined) delete process.env.FARM_2X2_RESERVE_MAX_WAIT_MIN;
        else process.env.FARM_2X2_RESERVE_MAX_WAIT_MIN = prevEnv;
    }
});
