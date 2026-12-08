const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-stop-'));
process.env.FARM_DATA_DIR = dir;
process.env.FARM_ACCOUNT_ID = 'pet-stop-test';
const sync = require('../dist/services/friend/pet-sync');
const { getSystemDateKey } = require('../dist/utils/utils');
const file = path.join(dir, `friend-pet-sync-${crypto.createHash('sha256').update(process.env.FARM_ACCOUNT_ID).digest('hex')}.json`);

test('停止状态按账号持久化并阻止当日同步', async () => {
    assert.equal(sync.getFriendPetSyncStatus().stoppedToday, false);
    assert.equal(sync.stopFriendPetSyncForToday().date, getSystemDateKey());
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).stoppedDateKey, getSystemDateKey());
    assert.deepEqual(await sync.runFriendPetSync(), { outcome: 'skipped', reason: 'stopped_today' });
    const modulePath = require.resolve('../dist/services/friend/pet-sync');
    const check = `process.exit(require(${JSON.stringify(modulePath)}).getFriendPetSyncStatus().stoppedToday ? 0 : 1)`;
    assert.equal(spawnSync(process.execPath, ['-e', check], { env: process.env }).status, 0);
    fs.writeFileSync(file, JSON.stringify({ stoppedDateKey: '2000-01-01' }));
    assert.equal(spawnSync(process.execPath, ['-e', check], { env: process.env }).status, 1);
    sync.stopFriendPetSyncTimer();
});

test.after(() => { sync.stopFriendPetSyncTimer(); fs.rmSync(dir, { recursive: true, force: true }); });
