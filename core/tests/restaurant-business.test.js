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

test('装修预览收费或未确认目标家具时不保存，免费且已确认才保存', async () => {
    const furniture = { instance_id: 193 };
    const preview = { result: { furnitures: [furniture, { instance_id: 186 }] }, costs: [{ id: 1034, count: 20800 }] };
    const { service, calls } = harness({
        PreviewSaveLayout: preview,
        SaveLayout: { layout: { version: 7, furnitures: [furniture] } },
    });
    const place = instanceId => service.placeFurnitureAt({ instanceId, gridX: 13, gridY: 2 });
    await assert.rejects(place(193), /20800/);
    preview.costs = [];
    await assert.rejects(place(194), /未确认/);
    assert.equal(calls.some(([method]) => method === 'SaveLayout'), false);
    assert.equal((await place(193)).placed.instanceId, 193);
});

test('三种外卖只使用已开启的规格，实际数量以回包为准', async () => {
    const physical_items = [80043, 80042, 80041].map(id => ({ id, count: 8 }));
    for (const [id, config, settings] of [
        [80041, 27, undefined],
        [80042, 28, { restaurant_auto_use_medium_takeout: true, restaurant_auto_use_large_takeout: true }],
        [80043, 29, { restaurant_auto_use_large_takeout: true }],
    ]) {
        const { service, calls } = harness({
            GetBag: { physical_items },
            Use: { used_items: [{ id, count: 2 }], takeout_result: { used_pack_count: 2, total_sold_portions: 688, gold_gain: 99932, exp_gain: 75852 } },
        });
        const result = await service.autoUseTakeout(5, settings);
        assert.equal(result.usedCount, 2);
        assert.equal(result.result.takeoutResult.goldGain, 99932);
        assert.deepEqual(calls.slice(1), [['Use', { item: { id, count: 5 }, target: { use_config_id: config } }]]);
    }
});

test('外卖不越权使用其他规格，回包缺失或消耗数冲突时不报成功', async () => {
    const replies = { GetBag: { physical_items: [{ id: 80043, count: 1 }] }, Use: {} };
    const { service, calls } = harness(replies);
    assert.equal((await service.autoUseTakeout()).usedCount, 0);
    await assert.rejects(service.useRestaurantItem({ itemId: 80043, hostGid: 12 }), /自家餐厅/);
    assert.equal(calls.length, 1);
    await assert.rejects(service.useRestaurantItem({ itemId: 80043 }), /未确认/);
    replies.Use = { used_items: [{ id: 80043, count: 2 }], takeout_result: { used_pack_count: 1 } };
    await assert.rejects(service.useRestaurantItem({ itemId: 80043 }), /未确认/);
});

test('兼职工资只领取已到期未领记录，长编号去重，部分确认不报成功', async () => {
    const id = '9007199254740993';
    const due = { employment_id: id, end_sec: 100, wage_state: 2 };
    const records = [due, due, { ...due, employment_id: '2', wage_state: 3 },
        { ...due, employment_id: '3', end_sec: 4102444800 }, { ...due, employment_id: '4', end_sec: 0 }];
    const replies = {
        GetEmployOverview: { buff_state: { wage_records: records } },
        ClaimWage: { employment_ids: [id], wage: { id: 1034, count: 42543 } },
    };
    const { service, calls } = harness(replies);
    assert.deepEqual(await service.claimDueWages(), { count: 1, gold: 42543 });
    assert.deepEqual(calls[1][1].employment_ids.map(v => require('long').fromValue(v).toString()), [id]);
    replies.ClaimWage.employment_ids = [];
    await assert.rejects(service.claimDueWages(), /未完整确认/);
    due.wage_state = 3;
    assert.equal(await service.claimDueWages(), null);
    assert.deepEqual(calls.map(c => c[0]), ['GetEmployOverview', 'ClaimWage', 'GetEmployOverview', 'ClaimWage', 'GetEmployOverview']);
});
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
