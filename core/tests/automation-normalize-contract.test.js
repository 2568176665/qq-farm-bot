const assert = require('node:assert/strict');
const test = require('node:test');
const store = require('../src/models/store');
const sharedState = require('../src/models/store/shared-state');
const { createDataProvider } = require('../src/runtime/data-provider');
const { usesBooleanAutomationFallback } = require('../src/config/automation-field-rules');

const accountId = '__test_automation_normalize_contract__';

function makeProvider() {
    const safeStore = {
        ...store,
        applyConfigSnapshot: (snapshot, options) => store.applyConfigSnapshot(snapshot, { ...options, persist: false }),
    };
    return createDataProvider({
        workers: { [accountId]: {} },
        globalLogs: [],
        accountLogs: [],
        store: safeStore,
        getAccounts: () => ({ accounts: [{ id: accountId }] }),
        nextConfigRevision: () => 1,
        buildConfigSnapshotForAccount: () => ({ ...store.getConfigSnapshot(accountId), __revision: 1 }),
        callWorkerApi: async () => ({ appliedRevision: 1 }),
    });
}

const NON_BOOLEAN_SAMPLES = {
    ranch_market_poop_reserve: 15,
    ranch_market_poop_daily: 5,
    ranch_market_pinecone_reserve: 20,
    ranch_market_pinecone_daily: 6,
    ranch_grass_threshold_percent: 45,
    ranch_feed_normal_stage: 'any',
    ranch_feed_organic_stage: 'ripe',
    ranch_check_minutes: 12,
    ranch_check_max_minutes: 25,
    ranch_strategy: 'balanced',
    ranch_bag_fallback: 'normal',
    ranch_giant_book_fallback: 'normal',
    ranch_coop_animal: 0,
    ranch_shed_animal: 0,
    ranch_coop_cub_priority: [],
    ranch_shed_cub_priority: [],
    close_friend_auto_interval_minutes: 45,
    close_friend_auto_gids: [10001, '10002'],
    travel_auto_dog_strategy: 'smart',
    travel_auto_invite_uids: ['12345678'],
    travel_auto_accept_uids: ['87654321'],
    mystery_shop_buy_types: ['seed'],
    mystery_shop_seed_tiers: [3],
    mystery_shop_seed_ids: [20001],
    rare_shop_execute_time: '8:30',
    rare_shop_stagger_minutes: 12,
    fertilizer: 'organic',
    fertilizer_land_types: ['gold', 'red'],
    fertilizer_smart_seconds: 240,
    pet_auto_feed_target_days: 4,
    restaurant_auto_interval_minutes: 10,
    restaurant_auto_min_gold: 50000,
};

test('所有非布尔 automation 键都有专属归一化规则且往返不丢类型', () => {
    const defaults = sharedState.DEFAULT_ACCOUNT_CONFIG.automation;
    const nonBoolKeys = Object.keys(defaults).filter(k => typeof defaults[k] !== 'boolean');
    for (const k of nonBoolKeys) {
        assert.ok(!usesBooleanAutomationFallback(k), `非布尔键 ${k} 落入布尔 !!v 兜底，未在 automation-field-rules 中登记`);
        assert.ok(Object.hasOwn(NON_BOOLEAN_SAMPLES, k), `测试缺少非布尔键 ${k} 的样本`);
    }
    // 纯布尔键不应误登记为特殊键
    const boolKeys = Object.keys(defaults).filter(k => typeof defaults[k] === 'boolean');
    for (const k of boolKeys) {
        if (k.startsWith('ranch_')) continue; // 牧场布尔键由 normalizeRanchSetting 统一处理
        assert.ok(usesBooleanAutomationFallback(k), `布尔键 ${k} 应走布尔归一化`);
    }

    for (const k of nonBoolKeys) {
        const input = k.startsWith('ranch_') ? defaults[k] : NON_BOOLEAN_SAMPLES[k];
        const canonical = sharedState.normalizeAccountConfig({ automation: { [k]: input } }).automation[k];
        const viaSnap = store.applyConfigSnapshot({ automation: { [k]: input } }, { persist: false, accountId }).automation[k];
        assert.notEqual(typeof viaSnap, 'boolean', `${k} 不应被转成布尔: ${JSON.stringify(viaSnap)}`);
        assert.deepEqual(viaSnap, canonical, `${k} applyConfigSnapshot 应与标准 normalizeAccountConfig 结果一致`);
    }
});

test('历史 bug 写坏的布尔数值在归一化时自动恢复默认数值而非 Number(true)=1', () => {
    const healed = sharedState.normalizeAccountConfig({
        automation: {
            restaurant_auto_interval_minutes: true,
            restaurant_auto_min_gold: true,
            pet_auto_feed_target_days: true,
        },
    }).automation;
    assert.equal(healed.restaurant_auto_interval_minutes, 3);
    assert.equal(healed.restaurant_auto_min_gold, 2000);
    assert.equal(healed.pet_auto_feed_target_days, 3);
});

test('applyConfigSnapshot / setAutomation / provider.saveSettings 三入口都保留数组与餐厅数值', async () => {
    const patch = {
        mystery_shop_buy_types: ['fertilizer'],
        mystery_shop_seed_tiers: [4],
        mystery_shop_seed_ids: [20001],
        restaurant_auto_interval_minutes: 15,
        restaurant_auto_min_gold: 88000,
        pet_auto_feed_target_days: 5,
    };
    const expected = {
        mystery_shop_buy_types: ['fertilizer'],
        mystery_shop_seed_tiers: [4],
        mystery_shop_seed_ids: [20001],
        restaurant_auto_interval_minutes: 15,
        restaurant_auto_min_gold: 88000,
        pet_auto_feed_target_days: 5,
    };

    store.applyConfigSnapshot({ automation: patch }, { persist: false, accountId });
    for (const [k, v] of Object.entries(expected)) {
        assert.deepEqual(store.getAutomation(accountId)[k], v, `applyConfigSnapshot 后 ${k} 错误`);
    }

    store.setAutomation('mystery_shop_buy_types', ['golden_bug'], accountId);
    store.setAutomation('restaurant_auto_interval_minutes', 22, accountId);
    assert.deepEqual(store.getAutomation(accountId).mystery_shop_buy_types, ['golden_bug']);
    assert.equal(store.getAutomation(accountId).restaurant_auto_interval_minutes, 22);

    const provider = makeProvider();
    await provider.saveSettings(accountId, {
        automation: { ...patch, restaurant_auto_interval_minutes: 12, restaurant_auto_min_gold: 0 },
    });
    const after = store.getAutomation(accountId);
    assert.deepEqual(after.mystery_shop_buy_types, ['fertilizer']);
    assert.deepEqual(after.mystery_shop_seed_tiers, [4]);
    assert.deepEqual(after.mystery_shop_seed_ids, [20001]);
    assert.equal(after.restaurant_auto_interval_minutes, 12);
    assert.equal(after.restaurant_auto_min_gold, 0);
    assert.equal(after.pet_auto_feed_target_days, 5);

    // 部分补丁不应顺带覆盖同牧场主开关或无关键
    store.applyConfigSnapshot({ automation: { ranch_friend_enabled: false } }, { persist: false, accountId });
    store.applyConfigSnapshot({ automation: { ranch_stroke: true } }, { persist: false, accountId });
    assert.equal(store.getAutomation(accountId).ranch_friend_enabled, false);
});
