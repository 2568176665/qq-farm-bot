const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// 面板只读接口靠 worker 里的手写集合跳过自动化互斥队列。集合里写错一个名字，
// 该方法会静默退回互斥队列（性能回归，但没有报错），所以这里做静态契约。
const ROOT = path.join(__dirname, '..');
const workerSrc = fs.readFileSync(path.join(ROOT, 'src/core/worker.ts'), 'utf8');

function readOnlyMethods() {
    const block = /READ_ONLY_PANEL_METHODS: ReadonlySet<string> = new Set\(\[([\s\S]*?)\]\);/.exec(workerSrc);
    assert.ok(block, 'worker.ts 缺少 READ_ONLY_PANEL_METHODS 定义');
    return [...block[1].matchAll(/'([A-Za-z0-9_]+)'/g)].map(match => match[1]);
}

test('只读集合里的每个方法在 worker 里都有对应 case', () => {
    const names = readOnlyMethods();
    assert.ok(names.length > 0, '只读集合为空');
    const missing = names.filter(name => !workerSrc.includes(`case '${name}':`));
    assert.deepEqual(missing, [], '这些方法没有 case，写错名字会让它们静默退回互斥队列');
});

test('写操作不能进只读集合', () => {
    const names = new Set(readOnlyMethods());
    for (const name of ['buyShopGoods', 'equipSkin', 'placeTravelItem', 'sendTravelInvite', 'redeemGiftCode']) {
        assert.ok(!names.has(name), `${name} 是写操作，不能跳过自动化互斥队列`);
    }
});

test('只读集合保持去重', () => {
    const names = readOnlyMethods();
    assert.equal(new Set(names).size, names.length, '只读集合存在重复项');
});
