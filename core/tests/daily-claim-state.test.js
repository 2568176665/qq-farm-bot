const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

test('同账号重启不重复领分享和行囊，隔日、切号和失败后仍可领', async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daily-claims-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    process.env.FARM_DATA_DIR = dir;
    process.env.FARM_ACCOUNT_ID = 'first';
    let day = '20261229', code = 1009001, calls = 0;
    const mock = (name, exports) => {
        const id = require.resolve('../dist/utils/' + name);
        require.cache[id] = { id, loaded: true, exports };
    };
    mock('utils', { getSystemDateKey: () => day, log: () => {}, logWarn: assert.fail });
    const codec = { create: x => x, encode: () => ({ finish: () => [] }), decode: () => ({ can_share: true }) };
    mock('proto', { types: new Proxy({}, { get: () => codec }) });
    let cachedId = 1;
    mock('network', { getDailyShareInfo: id => ({ claimed: id === cachedId }), sendMsgAsync: async (_, method) => {
        calls++;
        if (method === 'ClaimShareReward' && code) throw Object.assign(new Error('rpc'), { code });
        return {};
    } });
    const reload = () => {
        delete require.cache[require.resolve('../dist/services/share')];
        return require('../dist/services/share').checkDailyShareStatus(true);
    };
    const initial = () => require('../dist/services/daily-claim-state').dailyClaimState('travel-initial');
    await reload();
    assert.equal(initial().done, false);
    initial().done = true;
    assert.equal(initial().done, true);
    await reload();
    assert.equal(calls, 3);
    process.env.FARM_ACCOUNT_ID = 'second';
    assert.equal(initial().done, false);
    code = 0;
    await reload();
    await reload();
    assert.equal(calls, 6);
    day = '20261230';
    process.env.FARM_ACCOUNT_ID = 'first';
    assert.equal(initial().done, false);
    code = 500;
    await reload();
    code = 0;
    await reload();
    assert.equal(calls, 12);
    day = '20261231';
    cachedId = 204;
    await reload();
    cachedId = 0;
    await reload();
    assert.equal(calls, 12);
});
