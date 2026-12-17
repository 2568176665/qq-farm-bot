const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { allowActivityRequest } = require('../dist/controllers/admin/activity-center/activity-window');
const { cacheActivityDirectory, isDirectoryActivityOpen } = require('../dist/services/activity-directory-cache');

function mockRes() {
    const out = { statusCode: 200, body: null };
    return {
        status(code) { out.statusCode = code; return this; },
        json(payload) { out.body = payload; return this; },
        out,
    };
}

test('isDirectoryActivityOpen 按起止时间戳判断活动是否开放', () => {
    assert.equal(isDirectoryActivityOpen({ startTime: 100, endTime: 200 }, 150), true);
    assert.equal(isDirectoryActivityOpen({ startTime: 100, endTime: 200 }, 99), false);
    assert.equal(isDirectoryActivityOpen({ startTime: 100, endTime: 200 }, 200), false);
    assert.equal(isDirectoryActivityOpen({ startTime: 0, endTime: 0 }, 150), false);
});

test('allowActivityRequest 放行目录查询并拦截已结束活动接口', async () => {
    const origEnv = process.env.FARM_DATA_DIR;
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-act-win-'));
    process.env.FARM_DATA_DIR = tempDir;
    try {
        const resDir = mockRes();
        assert.equal(await allowActivityRequest({ path: '/api/activity-center/activities', method: 'GET' }, resDir, async () => ({})), true);

        const now = Math.floor(Date.now() / 1000);
        cacheActivityDirectory('farm', {
            serverTime: now,
            activities: [
                { name: '川蜀纪行', gameplayKey: 'travel', startTime: now - 60, endTime: now + 3600 },
                { name: '青梅酿酒', gameplayKey: 'qingmei', startTime: now - 7200, endTime: now - 60 },
            ],
        });

        const resOpen = mockRes();
        assert.equal(await allowActivityRequest({ path: '/api/activity-center/travel', method: 'GET' }, resOpen, async () => ({})), true);

        const resClosed = mockRes();
        assert.equal(await allowActivityRequest({ path: '/api/activity-center/qingmei/brew', method: 'POST' }, resClosed, async () => ({})), false);
        assert.equal(resClosed.out.statusCode, 409);
        assert.equal(resClosed.out.body.errorCode, 'ACTIVITY_INACTIVE');

        // 已结束的以薯换福允许 GET 查看历史页面，拦截 POST 操作
        const resYishuGet = mockRes();
        assert.equal(await allowActivityRequest({ path: '/api/activity-center/yishuhuanfu', method: 'GET' }, resYishuGet, async () => ({})), true);
        const resYishuPost = mockRes();
        assert.equal(await allowActivityRequest({ path: '/api/activity-center/yishuhuanfu/sell', method: 'POST' }, resYishuPost, async () => ({})), false);
        assert.equal(resYishuPost.out.statusCode, 409);
    } finally {
        if (origEnv === undefined) delete process.env.FARM_DATA_DIR;
        else process.env.FARM_DATA_DIR = origEnv;
        fs.rmSync(tempDir, { recursive: true, force: true });
    }
});
