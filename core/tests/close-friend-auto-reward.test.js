const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { claimCloseFriendRewards } = require('../dist/services/close-friend-auto-reward');
const { normalizeAccountConfig, DEFAULT_ACCOUNT_CONFIG } = require('../dist/models/store/shared-state');

test('automatic reward setting defaults off and survives account configuration', () => {
    assert.equal(normalizeAccountConfig({}, DEFAULT_ACCOUNT_CONFIG).automation.close_friend_auto_reward, false);
    assert.equal(normalizeAccountConfig({ automation: { close_friend_auto_reward: true } }, DEFAULT_ACCOUNT_CONFIG).automation.close_friend_auto_reward, true);
});

test('only claims known upgrade events once across runs, including uncertain replies', async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'close-friend-reward-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const calls = [];
    const service = {
        fetchInteractions: async () => ({ interactions: [
            { gid: '123', eventType: 1, createdAt: 100 },
            { gid: '123', eventType: 1, createdAt: 100 },
            { gid: '123', eventType: 2, createdAt: 101 },
            { gid: '456', eventType: 1, createdAt: 102 },
        ] }),
        claimCloseFriendReward: async gid => { calls.push(gid); if (gid === '456') throw new Error('timeout'); },
    };
    const options = { accountId: 'test', ledgerPath: path.join(dir, 'ledger.json'), service, sleep: async () => {} };
    assert.equal(await claimCloseFriendRewards(options), 2);
    assert.equal(await claimCloseFriendRewards(options), 0);
    assert.deepEqual(calls, ['123', '456']);
});

test('does not send rewards when the ledger is damaged or execution was stopped', async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'close-friend-reward-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const ledgerPath = path.join(dir, 'ledger.json');
    fs.writeFileSync(ledgerPath, '{');
    let calls = 0;
    const service = { fetchInteractions: async () => ({ interactions: [{ gid: '1', eventType: 1, createdAt: 1 }] }), claimCloseFriendReward: async () => calls++ };
    await assert.rejects(claimCloseFriendRewards({ accountId: 'test', ledgerPath, service }));
    fs.writeFileSync(ledgerPath, '{}');
    assert.equal(await claimCloseFriendRewards({ accountId: 'test', ledgerPath, service, canContinue: () => false }), 0);
    assert.equal(calls, 0);
});
