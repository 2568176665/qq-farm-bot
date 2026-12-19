const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

test('配置派生数据按版本隔离，排序稳定，热更新同步替换价格、阶段与分类', (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-config-'));
    const previous = process.env.FARM_DATA_DIR;
    process.env.FARM_DATA_DIR = dir;
    const overlay = path.join(dir, 'game-config-sync');
    fs.mkdirSync(overlay);
    const config = require('../dist/config/gameConfig');
    const { getPlantRankings, getPlantRankingsJson } = require('../dist/services/analytics');
    t.after(() => {
        if (previous === undefined) delete process.env.FARM_DATA_DIR;
        else process.env.FARM_DATA_DIR = previous;
        fs.rmSync(dir, { recursive: true, force: true });
    });
    const write = (name, data) => fs.writeFileSync(path.join(overlay, name + '.json'), JSON.stringify(data));
    for (const n of [1, 2]) {
        const ids = [3, 1, 2, 29999];
        write('Plant', ids.map(id => ({
            id, seed_id: id, name: String(id), exp: 10, grow_phases: 'a:' + n + ';b:60',
            seasons: id === 3 ? 2 : 1, fruit: { id: 10, count: 3 },
        })));
        write('ItemInfo', [
            ...ids.map(id => ({ id, type: 5, level: id === 3 ? 0 : 2, cond_sells: '1:' + n })),
            { id: 10, type: 6, sells: '1:10' }, { id: 11, type: n },
        ]);
        config.loadConfigs();
        const raw = getPlantRankings('__proto__');
        assert.deepEqual(raw.map(row => row.id), [3, 1, 2]);
        assert.equal(raw[0].netProfit, 60 - n);
        assert.equal(raw[0].growTime, (60 + n) * 1.5);
        assert.equal(raw[0].reduceSecApplied, n * 2);
        for (const key of ['exp', 'fert', 'gold', 'profit', 'fert_profit', 'level']) {
            const expected = key === 'level' ? [1, 2, 3] : [3, 1, 2];
            const rows = getPlantRankings(key);
            assert.deepEqual(rows.map(row => row.id), expected);
            assert.equal(getPlantRankingsJson(key), JSON.stringify({ ok: true, data: rows }));
            assert.ok(Object.isFrozen(rows[0]));
            rows.pop();
            assert.deepEqual(getPlantRankings(key).map(row => row.id), expected);
        }
        assert.equal(config.getPlantGrowTime(3), 60 + n);
        assert.equal(config.getPlantGrowPhases(3)[0].duration, n);
        assert.equal(config.getAllSeeds()[0].price, n);
        assert.deepEqual(config.getItemsByType(n).map(item => item.id), [11]);
        assert.deepEqual(config.getItemsByType(3 - n), []);
        for (const read of [config.getAllSeeds, () => config.getPlantGrowPhases(3), () => config.getItemsByType(n)]) {
            const rows = read();
            const length = rows.length;
            rows.length = 0;
            assert.equal(read().length, length);
        }
    }
});
