const { createHash, randomUUID } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { join } = require('node:path');
const { tmpdir } = require('node:os');

// 隔离本机同步配置，确保不同提交使用各自仓库内的静态表。
process.env.FARM_DATA_DIR = join(tmpdir(), randomUUID());
const config = require('../core/dist/config/gameConfig');
const { getPlantRankings, getPlantRankingsJson } = require('../core/dist/services/analytics');
const account = require('../core/dist/models/store/account-config');
const accounts = ['one', 'two'];
accounts.forEach((id, index) => account.setAccountConfigSnapshot(id, {
    automation: { farm: !index, travel_auto_invite_uids: ['12345'] },
    friendBlacklist: [123, 456],
}, false));
const sorts = ['exp', 'fert', 'gold', 'profit', 'fert_profit', 'level', 'unknown'];
const plantIds = config.getAllPlants().map(p => p.id);
const workloads = [
    ['七种排行', sorts, getPlantRankings],
    ['排行含 JSON 序列化', sorts, getPlantRankingsJson ?? (key => JSON.stringify({ ok: true, data: getPlantRankings(key) }))],
    ['种子列表', [null], config.getAllSeeds],
    ['装扮和宠物分类', [18, 30, 8], config.getItemsByType],
    ['生长阶段', plantIds, config.getPlantGrowPhases],
    ['生长时长', plantIds, config.getPlantGrowTime],
    ['巡查开关', accounts, id => Number(account.isAutomationOn('farm', id))],
    ['好友黑名单', accounts, account.getFriendBlacklist],
];

for (const [name, keys, read] of workloads) {
    const digest = createHash('sha256').update(JSON.stringify(keys.map(key => read(key)))).digest('hex');
    const iterations = Math.max(1000, keys.length * 100);
    let total = 0;
    const samples = [];
    for (let round = 0; round < 10; round++) {
        const start = performance.now();
        for (let i = 0; i < iterations; i++) {
            const value = read(keys[i % keys.length]);
            total += typeof value === 'number' ? value : value.length;
        }
        if (round) samples.push((performance.now() - start) * 1000 / iterations);
    }
    samples.sort((a, b) => a - b);
    console.log(JSON.stringify({ name, iterations, medianUs: samples[4], total, digest }));
}
