const assert = require('node:assert/strict');
const test = require('node:test');

const {
    RANCH_AUTOMATION_DEFAULTS,
    RANCH_FRIEND_ACTION_KEYS,
    RANCH_SWITCH_KEYS,
    RANCH_MARKET_SWITCH_KEYS,
    RANCH_MARKET_DISCOUNT_KEY,
    migrateRanchFriendMasterAutomation,
    migrateRanchMarketAutomation,
    isRanchMarketEnabled,
    isRanchMarketCurrencyEnabled,
} = require('../dist/config/ranch-automation');
const { DEFAULT_ACCOUNT_CONFIG, normalizeAccountConfig } = require('../dist/models/store/shared-state');

const AUTO_PATH = require.resolve('../dist/services/ranch/automation');

function stub(modulePath, exports) {
    const resolved = require.resolve(modulePath);
    require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
}

function loadAutomation({ automation = {}, visits = [], quiet = () => false, tasks = [] } = {}) {
    delete require.cache[AUTO_PATH];
    stub('../dist/models/store', {
        getAutomation: () => automation,
        getRanchFriendBlacklist: () => [],
    });
    stub('../dist/services/ranch/transport', { inScene: fn => fn({ facilities: [] }), isUnlocked: () => true });
    stub('../dist/services/ranch/state', {
        loadRaw: async () => ({ cells: { facilities: [] } }),
        isPendingShed: () => false,
        shedAwaitingActivation: () => false,
        snapshot: () => ({ facilities: [], serverTime: Date.now() }),
        inventory: () => [],
        catalog: () => ({}),
        market: () => ({}),
        readMarketRotation: () => ({}),
        balance: () => 0n,
    });
    stub('../dist/services/ranch/actions', {
        prepareAction: async () => ({ skipped: true }),
        operate: async () => ({ status: 'skipped' }),
    });
    stub('../dist/services/ranch/daily', {
        getDateKey: () => '2026-12-18',
        getTaskRoutineState: () => ({ doneToday: false, nextCheckAt: 0 }),
        getShareRoutineState: () => ({ doneToday: true, nextCheckAt: 0 }),
        getBenefitRoutineState: () => ({ doneToday: true, nextCheckAt: 0 }),
        markTasksChanged: () => {},
        claimTasks: async () => { tasks.push('claim'); },
        claimShare: async () => {},
        claimBenefit: async () => {},
    });
    stub('../dist/services/ranch/friends', {
        getInteractionQuotaResetAt: () => 0,
        getInteractionTimes: async () => ({}),
        automateFriend: async (gid) => { visits.push(gid); return { times: {} }; },
    });
    stub('../dist/services/ranch/friend-roster', {
        getRanchFriendList: async () => [{ gid: 1, name: 'A', canSteal: true, statusAtMs: Date.now() }],
        refreshRanchFriendStatus: async () => ({ rejected: false }),
    });
    stub('../dist/services/friend/visit-strategy', {
        inFriendQuietHours: quiet,
    });
    stub('../dist/services/ranch/operation-state', {
        getReserved: () => 0n,
    });
    return require(AUTO_PATH);
}

test('好友牧场总开关字段与迁移规则', () => {
    assert.equal(RANCH_AUTOMATION_DEFAULTS.ranch_friend_enabled, true);
    assert.deepEqual([...RANCH_FRIEND_ACTION_KEYS], [
        'ranch_stroke', 'ranch_friend_steal', 'ranch_friend_produce', 'ranch_friend_clean', 'ranch_friend_mosquito',
    ]);
    assert.ok(RANCH_SWITCH_KEYS.includes('ranch_friend_enabled'));

    const legacyOff = normalizeAccountConfig({
        automation: {
            ranch_stroke: false,
            ranch_friend_steal: false,
            ranch_friend_produce: false,
            ranch_friend_clean: false,
            ranch_friend_mosquito: false,
        },
    }, DEFAULT_ACCOUNT_CONFIG);
    assert.equal(legacyOff.automation.ranch_friend_enabled, false, '旧配置全关时总开关迁移为关闭');

    const legacyOn = normalizeAccountConfig({
        automation: { ranch_friend_steal: true, ranch_stroke: false },
    }, DEFAULT_ACCOUNT_CONFIG);
    assert.equal(legacyOn.automation.ranch_friend_enabled, true, '旧配置有子动作开启时总开关迁移为开启');

    const explicitOff = normalizeAccountConfig({
        automation: { ranch_friend_enabled: false, ranch_friend_steal: true, ranch_stroke: true },
    }, DEFAULT_ACCOUNT_CONFIG);
    assert.equal(explicitOff.automation.ranch_friend_enabled, false);
    assert.equal(explicitOff.automation.ranch_friend_steal, true, '关闭总开关不清空子动作勾选');
    assert.equal(explicitOff.automation.ranch_stroke, true);

    assert.deepEqual(migrateRanchFriendMasterAutomation({ ranch_harvest: true }), { ranch_harvest: true }, '未包含好友键的局部更新不注入总开关');
});

test('集市折扣松果开关默认关、旧总开关不推导开启且仍纳入巡查', () => {
    assert.equal(RANCH_AUTOMATION_DEFAULTS[RANCH_MARKET_DISCOUNT_KEY], false);
    assert.ok(RANCH_SWITCH_KEYS.includes(RANCH_MARKET_DISCOUNT_KEY));
    assert.ok(!RANCH_MARKET_SWITCH_KEYS.includes(RANCH_MARKET_DISCOUNT_KEY));

    const migrated = migrateRanchMarketAutomation({ ranch_market_organic: true });
    assert.equal(migrated[RANCH_MARKET_DISCOUNT_KEY], undefined, '旧总开关不应凭空打开折扣开关');

    assert.equal(isRanchMarketEnabled({ [RANCH_MARKET_DISCOUNT_KEY]: true }), true, '仅开折扣开关也要巡查集市');
    assert.equal(isRanchMarketCurrencyEnabled(1008, { [RANCH_MARKET_DISCOUNT_KEY]: true }), true, '松果到账应唤醒折扣巡查');
    assert.equal(isRanchMarketCurrencyEnabled(1008, { ranch_market_organic_pinecone: false, ranch_market_organic: true }), false);
    assert.equal(isRanchMarketCurrencyEnabled(7002, { [RANCH_MARKET_DISCOUNT_KEY]: true }), false, '折扣开关不影响便便档');
});

test('好友牧场总开关关闭时不排巡查，重新打开后保留的子动作恢复', async () => {
    const visits = [];
    const automation = {
        ranch_friend_enabled: false,
        ranch_friend_steal: true,
        ranch_stroke: true,
        ranch_friend_mosquito: true,
    };
    const auto = loadAutomation({ automation, visits });

    assert.equal(auto.getRoutineState().doneToday, true, '总开关关闭时子动作仍为 true 也不能排入巡查');

    automation.ranch_friend_enabled = true;
    assert.equal(auto.getRoutineState().doneToday, false, '重新打开总开关后保留的子动作应恢复排程');

    const emptyAuto = loadAutomation({ automation: { ranch_friend_enabled: true }, visits });
    assert.equal(emptyAuto.getRoutineState().doneToday, true, '总开关开启但无任何子动作时不排巡查');
});

test('静默期间仍执行牧场日常，结束后好友巡查恢复', async () => {
    const visits = [];
    const tasks = [];
    let silent = true;
    const automation = { ranch_friend_enabled: true, ranch_friend_steal: true, ranch_task: true, ranch_check_minutes: 10 };
    const patrol = loadAutomation({ automation, visits, tasks, quiet: () => silent });
    await patrol.run({ force: true });
    assert.deepEqual(tasks, ['claim']);
    assert.deepEqual(visits, []);
    silent = false;
    await patrol.run({ force: true });
    assert.deepEqual(visits, [1]);
});
