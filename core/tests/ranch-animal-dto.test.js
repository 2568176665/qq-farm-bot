const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const STATE_PATH = path.join(__dirname, '../dist/services/ranch/state.js');

/** 用固定依赖加载编译后的 state 模块，不进入真实牧场场景、不连接服务端。 */
function loadState() {
    const module = { exports: {} };
    const animalMap = new Map([
        [60002, { id: 60002, name: '鼹鼠', product_item: { id: 2060002 }, max_produce_count: 2 }],
    ]);
    const imports = {
        './friend-roster': { getRanchFriendList: async () => [] },
        './transport': { rpc: async () => ({}), inScene: work => work({}), isUnlocked: () => true },
        './model': {
            animalMap,
            mutationMap: new Map([[60002, { giant_product_item: 2065002 }]]),
            cubMap: new Map(),
            canMap: new Map(),
            facilityMap: new Map(),
            itemMap: new Map(),
            taskMap: new Map(),
            itemDto: item => ({ id: Number(item.id), count: String(item.count), name: `物品${item.id}`, image: `image:${item.id}` }),
            pendingOperationView: view => view,
            quantity: value => String(value ?? '0'),
            levelInfo: () => ({}),
            error: (code, message) => Object.assign(new Error(message), { code }),
        },
        '../../utils/utils': { getServerTimeSec: () => 1_800_000_000 },
        '../../utils/proto': { types: {} },
        '../../utils/network': { getUserState: () => ({ gid: 1 }) },
        '../career': { getCareerInfoOrNull: async () => null },
        '../automation-lock': { isAutomationTaskRunning: () => false },
    };
    vm.runInNewContext(fs.readFileSync(STATE_PATH, 'utf8'), {
        exports: module.exports,
        module,
        BigInt,
        console,
        require: name => {
            assert.ok(name in imports, `未注入依赖: ${name}`);
            return imports[name];
        },
    });
    return module.exports;
}

function rawAnimal(overrides = {}) {
    return {
        ranch_inst_id: '101',
        animal_inst_id: 7,
        animal_id: 60002,
        slot_index: 0,
        stage: 4,
        produce_count: 2,
        can_harvest: false,
        can_deliver: false,
        can_feed: true,
        can_donate: true,
        limited_can_used: false,
        mutation: {},
        ...overrides,
    };
}

test('空的 mutation 子消息归一化为 null，普通动物不会显示巨大变异', () => {
    const { animalDto } = loadState();
    const dto = animalDto(rawAnimal({
        mutation: { mutation_type: 0, source: 0, weight_display_x10: 0, weight_final_x10: 0, tier: 0, strokable: false },
    }));
    assert.equal(dto.mutation, null);
    assert.equal(dto.name, '鼹鼠');
    assert.equal(dto.image, 'image:2060002');
});

test('mutation_type > 0 时才保留巨大变异详情并使用巨大产物图', () => {
    const { animalDto } = loadState();
    const dto = animalDto(rawAnimal({
        mutation: {
            mutation_type: 1,
            source: 2,
            weight_display_x10: 1234,
            weight_final_x10: 5678,
            tier: 3,
            strokable: true,
        },
    }));
    assert.equal(dto.name, '巨大鼹鼠');
    assert.equal(dto.image, 'image:2065002');
    assert.deepEqual(JSON.parse(JSON.stringify(dto.mutation)), {
        type: 1,
        source: 2,
        weightX10: 1234,
        finalWeightX10: 5678,
        tier: 3,
        canStroke: true,
    });
});

test('limited_can_used 透传为普通罐头已用布尔位，而不是对象或 undefined', () => {
    const { animalDto } = loadState();
    assert.equal(animalDto(rawAnimal({ limited_can_used: true })).limitedCanUsed, true);
    assert.equal(animalDto(rawAnimal({ limited_can_used: false })).limitedCanUsed, false);
    assert.equal(animalDto(rawAnimal({ limited_can_used: undefined })).limitedCanUsed, false);
});

// ===== 仓鼠集市（RotationShopInfo）折扣：只认「折后价低于原价且在有效期内」 =====
// 移植自 muyuewang/qq-farm-bot-404 d24454fe：松果换化肥打折，state.market() 按折后价结算并下发原价与折扣标记。
function loadStateWithRpc(rpcImpl) {
    const module = { exports: {} };
    const imports = {
        './friend-roster': { getRanchFriendList: async () => [] },
        './transport': { rpc: rpcImpl, inScene: work => work({}), isUnlocked: () => true },
        './model': {
            animalMap: new Map(),
            mutationMap: new Map(),
            cubMap: new Map(),
            canMap: new Map(),
            facilityMap: new Map(),
            itemMap: new Map(),
            taskMap: new Map(),
            itemDto: item => ({ id: Number(item.id), count: String(item.count), name: `物品${item.id}`, image: `image:${item.id}` }),
            pendingOperationView: view => view,
            quantity: value => String(value ?? '0'),
            levelInfo: () => ({ level: 80 }),
            error: (code, message) => Object.assign(new Error(message), { code }),
        },
        '../../utils/utils': { getServerTimeSec: () => 1_800_000_000 },
        '../../utils/proto': { types: {} },
        '../../utils/network': { getUserState: () => ({ gid: 1 }) },
        '../career': { getCareerInfoOrNull: async () => null },
        '../automation-lock': { isAutomationTaskRunning: () => false },
    };
    vm.runInNewContext(fs.readFileSync(STATE_PATH, 'utf8'), {
        exports: module.exports,
        module,
        BigInt,
        console,
        require: name => {
            assert.ok(name in imports, `未注入依赖: ${name}`);
            return imports[name];
        },
    });
    return module.exports;
}

function marketCard(extra = {}) {
    return {
        shelf_id: 3, slot: 0, item_id: 80012, item_count: 1, cost_item_id: 1008, cost_count: 2850,
        goods_id: 9003, limit_count: 2, limit_used: 0,
        buy_conds: [{ type: '最低等级', params: '5' }],
        ...extra,
    };
}

async function marketGood(card) {
    const { market } = loadStateWithRpc(async () => ({
        opened: true, present: true, period_day: 1, round_index: 1,
        shelves: [{ shelf_id: 3, shelf_name: '农场精选', sort: 3 }],
        goods: [card],
    }));
    const result = await market({ bag: { physical_items: [], virtual_items: [] } });
    return result.goods[0];
}

test('集市折扣：折后价低于原价且在有效期内按折后价结算并下发原价', async () => {
    const nowSec = 1_800_000_000;
    const good = await marketGood(marketCard({ discount_price: 750, discount_start_time: nowSec - 3600, discount_end_time: nowSec + 3600 }));
    assert.equal(good.price.count, '750');
    assert.equal(good.price.id, 1008);
    assert.equal(good.originalPrice.count, '2850');
    assert.equal(good.discounted, true);
    assert.equal(good.discountStartTime, nowSec - 3600);
    assert.equal(good.discountEndTime, nowSec + 3600);
});

test('集市折扣：服务端省略折扣时间（proto3 的 0 值）时视为全程有效', async () => {
    const good = await marketGood(marketCard({ discount_price: 750 }));
    assert.equal(good.price.count, '750');
    assert.equal(good.discounted, true);
    assert.equal(good.discountEndTime, 0);
});

test('集市折扣：无折扣价、折后不低于原价、未开始或已过期都按原价且不标折扣', async () => {
    const nowSec = 1_800_000_000;
    const cases = [
        marketCard(),
        marketCard({ discount_price: 2850 }),
        marketCard({ discount_price: 3000 }),
        marketCard({ discount_price: 750, discount_start_time: nowSec + 60, discount_end_time: nowSec + 3600 }),
        marketCard({ discount_price: 750, discount_start_time: nowSec - 7200, discount_end_time: nowSec - 60 }),
    ];
    for (const card of cases) {
        const good = await marketGood(card);
        assert.equal(good.discounted, false);
        assert.equal(good.price.count, '2850');
        assert.equal(good.originalPrice.count, '2850');
    }
});