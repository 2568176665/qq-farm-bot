const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-manual-'));
process.env.FARM_DATA_DIR = dir;
process.env.FARM_ACCOUNT_ID = 'pet-manual-test';

const cache = require('../dist/services/friend/pet-cache');
const sync = require('../dist/services/friend/pet-sync');

test('手动完整同步复位今日完成标记并重启任务链，不受今日停止影响', async () => {
    cache.recordFriendDog(9201, 90001);
    cache.markFullSyncDone();
    sync.stopFriendPetSyncForToday();

    const result = await sync.runManualFriendPetSync();
    assert.deepEqual(result, { outcome: 'started', reason: 'manual_pass_started' });
    assert.equal(cache.isFullSyncDoneToday(), false);
    assert.equal(cache.isFriendDogKnownToday(9201), true);
    assert.equal(sync.getFriendPetSyncStatus().manualChain, true);
    assert.equal(sync.getFriendPetSyncStatus().running, true);
    assert.equal(sync.getFriendPetSyncStatus().stoppedToday, true);
    sync.stopFriendPetSyncTimer();
});

test.after(() => {
    sync.stopFriendPetSyncTimer();
    fs.rmSync(dir, { recursive: true, force: true });
});
