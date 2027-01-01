const test = require('node:test');
const assert = require('node:assert/strict');

function harness(replies) {
    const calls = [];
    let reply;
    const codec = { verify: () => null, create: x => x, encode: x => ({ finish: () => Buffer.from(JSON.stringify(x)) }), decode: () => reply };
    for (const [name, exports] of Object.entries({
        proto: { types: new Proxy({}, { get: () => codec }) },
        network: { sendMsgAsync: async (_, method, body) => {
            calls.push([method, JSON.parse(body)]);
            reply = replies[method];
            if (reply instanceof Error) throw reply;
            if (!reply) throw new Error('意外调用 ' + method);
            return { body: [] };
        } },
    })) {
        const id = require.resolve('../dist/utils/' + name);
        require.cache[id] = { id, loaded: true, exports };
    }
    const id = require.resolve('../dist/services/restaurant');
    delete require.cache[id];
    return { service: require(id), calls };
}

const slot = { slot_id: 1, recipe_id: 1901002, stock: 1, max_stock: 10 };
function business(gold, slots) {
    const h = harness({
        GetRestaurant: { data: { base: {}, slots: { main_slots: [slot] } } },
        GetBag: gold == null ? new Error('读取失败') : { virtual_items: [{ id: 1034, count: gold }] },
        RestockDish: { slots },
    });
    return { calls: h.calls, run: () => h.service.runRestaurantBusinessCycle({ settle: false, create: false, cleanSelf: false, minRestockGold: 2000 }) };
}

test('余额未知或全补后会跌破保底时不下单', async () => {
    for (const gold of [null, 2001]) {
        const h = business(gold, []);
        await h.run();
        assert.equal(h.calls.some(([m]) => m === 'RestockDish'), false);
    }
});

test('只计入同一槽位同一菜品的真实补货增量', async () => {
    for (const slots of [[], [slot], [{ ...slot, recipe_id: 1901003, stock: 10 }]]) {
        const result = await business(5000, slots).run();
        assert.equal(result.restocked, false);
        assert.match(result.restockSkippedReason, /增量/);
    }
    const result = await business(5000, [{ ...slot, stock: 6 }]).run();
    assert.equal(result.restockAdded, 5);
    assert.equal(result.restocked, true);
});

test('三食材菜谱按配置试菜，跨轮不重复失败组合，拒绝重复食材', async () => {
    const { service, calls } = harness({
        GetRestaurant: { data: { base: {} } },
        GetAllRecipeProgress: { recipes: [{ progress: { recipe_id: 1903007, status: 1 } }] },
        TrialRecipe: { success: 0 },
    });
    for (let i = 0; i < 2; i++) await service.runRecipeResearchStep({ maxTrialPerRun: 2 });
    const trials = calls.filter(([m]) => m === 'TrialRecipe').map(([, body]) => body.material_item_ids);
    assert.equal(trials.length, 4);
    assert.ok(trials.every(ids => new Set(ids).size === 3));
    assert.equal(new Set(trials.map(ids => ids.sort().join(','))).size, 4);
    await assert.rejects(service.trialRecipe(1903007, [1, 1, 2]), /不同/);
});

test('建单沿用服务端更高计数，未确认餐桌时停止本轮', async () => {
    const replies = {
        GetRestaurant: { data: { base: {}, layout: { furnitures: [1, 2, 3].map(instance_id => ({ instance_id, item_id: 18010001 })) } } },
        ProcessOrders: { created_order: { order_id: 10, table_instance_id: 1, count_param: 23 } },
    };
    const { service, calls } = harness(replies);
    const result = await service.runRestaurantBusinessCycle({ settle: false, restock: false, cleanSelf: false, intervalMs: 0 });
    const orders = calls.filter(([m]) => m === 'ProcessOrders');
    assert.equal(orders[1][1].create.count_param, 25);
    assert.equal(orders.length, 2);
    assert.equal(result.createdOrders, 1);
    assert.match(result.skippedReasons.join(), /未确认/);
});

test('研发使用试菜回包报价，预留保底后不够时不发起研究', async () => {
    const progress = { recipe_id: 1903005, status: 1 };
    const { service, calls } = harness({
        GetAllRecipeProgress: { recipes: [{ progress }] },
        TrialRecipe: { success: 1, research_cost: { id: 1034, count: 9000 } },
        GetBag: { virtual_items: [{ id: 1034, count: 10000 }] },
    });
    const result = await service.runRecipeResearchStep({ minGold: 2000 });
    assert.equal(result.startedRecipeId, 0);
    assert.match(result.reason, /9000/);
    progress.trial_passed = 1;
    const next = await service.runRecipeResearchStep({ minGold: 2000 });
    assert.match(next.reason, /9000/);
    assert.equal(calls.some(([method]) => method === 'ResearchRecipe'), false);
});
