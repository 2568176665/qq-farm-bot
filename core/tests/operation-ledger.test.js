const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
require('tsx/cjs');

test('流水按账号和场景隔离，并按时间倒序限制条数', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-ledger-'));
    const oldDir = process.env.FARM_DATA_DIR;
    const oldAccount = process.env.FARM_ACCOUNT_ID;
    process.env.FARM_DATA_DIR = dir;
    try {
        const { recordLedger, readLedger } = require('../src/services/operation-ledger.ts');
        process.env.FARM_ACCOUNT_ID = 'account/one';
        recordLedger('farm', 'plant', '种植', { count: 1 });
        recordLedger('ranch', 'feed', '喂养', { count: 2 });
        recordLedger('farm', 'harvest', '收获', { count: 3 });
        process.env.FARM_ACCOUNT_ID = 'account-two';
        recordLedger('farm', 'sell', '出售');
        assert.deepEqual(readLedger('account/one', 'farm').map(row => row.action), ['harvest', 'plant']);
        assert.deepEqual(readLedger('account/one', 'ranch').map(row => row.action), ['feed']);
        assert.deepEqual(readLedger('account-two', 'farm').map(row => row.action), ['sell']);
        assert.equal(readLedger('account/one', 'farm', 7, 1).length, 1);
        assert.throws(() => readLedger('account/one', '../farm'), /参数无效/);
        const accountDir = fs.readdirSync(path.join(dir, 'operation-ledger')).find(name => fs.readFileSync(path.join(dir, 'operation-ledger', name, fs.readdirSync(path.join(dir, 'operation-ledger', name))[0]), 'utf8').includes('种植'));
        const file = path.join(dir, 'operation-ledger', accountDir, fs.readdirSync(path.join(dir, 'operation-ledger', accountDir))[0]);
        fs.appendFileSync(file, '{不完整记录\n');
        assert.deepEqual(readLedger('account/one', 'farm').map(row => row.action), ['harvest', 'plant']);
    } finally {
        if (oldDir === undefined) delete process.env.FARM_DATA_DIR; else process.env.FARM_DATA_DIR = oldDir;
        if (oldAccount === undefined) delete process.env.FARM_ACCOUNT_ID; else process.env.FARM_ACCOUNT_ID = oldAccount;
        fs.rmSync(dir, { recursive: true, force: true });
    }
});
