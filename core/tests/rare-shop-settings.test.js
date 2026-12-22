const assert = require('node:assert/strict');
const test = require('node:test');
const store = require('../src/models/store');
const { createDataProvider } = require('../src/runtime/data-provider');

test('稀有商店设置保存后保留类型并传递给运行中的账号', async () => {
    const accountId = '__test_rare_shop_settings__';
    const safeStore = { ...store, applyConfigSnapshot: (snapshot, options) => store.applyConfigSnapshot(snapshot, { ...options, persist: false }) };
    let applied;
    const provider = createDataProvider({ workers: { [accountId]: {} }, globalLogs: [], accountLogs: [], store: safeStore,
        getAccounts: () => ({ accounts: [{ id: accountId }] }), nextConfigRevision: () => 1,
        buildConfigSnapshotForAccount: () => ({ ...store.getConfigSnapshot(accountId), __revision: 1 }),
        callWorkerApi: async (_id, _method, snapshot) => { applied = snapshot; return { appliedRevision: 1 }; } });
    const automation = { rare_shop_auto_refresh: true, rare_shop_allow_gold: true,
        rare_shop_allow_diamond: true, rare_shop_execute_time: '9:30', rare_shop_stagger_minutes: 15 };
    const result = await provider.saveSettings(accountId, { automation });
    for (const state of [result.automation, store.getAutomation(accountId), applied.automation]) {
        assert.equal(state.rare_shop_auto_refresh, true);
        assert.equal(state.rare_shop_allow_gold, true);
        assert.equal(Object.hasOwn(state, 'rare_shop_allow_diamond'), false);
        assert.equal(state.rare_shop_execute_time, '09:30');
        assert.equal(state.rare_shop_stagger_minutes, 15);
    }
    assert.equal(result.confirmed, true);
    assert.equal(store.getAutomation('__test_rare_shop_other__').rare_shop_auto_refresh, false);
    store.applyConfigSnapshot({ automation: { rare_shop_execute_time: '99:99', rare_shop_stagger_minutes: 90 } }, { accountId, persist: false });
    assert.equal(store.getAutomation(accountId).rare_shop_execute_time, '');
    assert.equal(store.getAutomation(accountId).rare_shop_stagger_minutes, 59);
});
