const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
    APP_ID,
    extractActivityIdsFromText,
    isPlausibleActivityId,
    scanActivityUpdates,
} = require('../../tools/scan-activity-updates');

test('活动更新扫描器识别合法活动 ID 并过滤伪日期', () => {
    assert.equal(isPlausibleActivityId(2026121700), true);
    assert.equal(isPlausibleActivityId(2026134500), false);
    assert.deepEqual(
        extractActivityIdsFromText('const a = 2026121702; const b = 2026134501; const c = 2026121700;'),
        [2026121702, 2026121700],
    );
});

test('活动更新扫描器发现新增活动 ID 并标出 update-found', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-farm-scan-'));
    try {
        const pkgDir = path.join(tmp, `${APP_ID}_3_abcdef`);
        fs.mkdirSync(path.join(pkgDir, 'tsdk'), { recursive: true });
        fs.mkdirSync(path.join(pkgDir, 'assets'), { recursive: true });
        fs.writeFileSync(path.join(pkgDir, 'game.json'), '{}');
        fs.writeFileSync(path.join(pkgDir, 'tsdk', 'tsdk.wasm'), 'wasm');
        fs.writeFileSync(path.join(pkgDir, 'game.js'), 'ids=[2026121700,2026122501]');

        const report = scanActivityUpdates({
            miniappRoot: tmp,
            fsRoot: path.join(tmp, 'fs-none'),
            knownActivityIds: [2026121700],
        });
        assert.equal(report.status, 'update-found');
        assert.deepEqual(report.unknownActivityIds, [2026122501]);
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});
