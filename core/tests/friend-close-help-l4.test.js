const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { EventEmitter } = require('node:events');
const Long = require('long');
const protobuf = require('protobufjs');
const ts = require('typescript');

const SRC_DIR = path.join(__dirname, '..', 'src');

/** 直接从 src 加载 TS 模块（不依赖、也不写入 core/dist），并按显式 mocks 注入依赖。 */
function loadTsModule(relPath, mocks = {}, cache = new Map()) {
    const fullPath = path.join(SRC_DIR, relPath);
    if (cache.has(fullPath)) return cache.get(fullPath);
    const source = fs.readFileSync(fullPath, 'utf8');
    const { outputText } = ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    });
    const moduleObj = { exports: {} };
    cache.set(fullPath, moduleObj.exports);
    const localRequire = (id) => {
        if (Object.prototype.hasOwnProperty.call(mocks, id)) return mocks[id];
        if (id.startsWith('.')) {
            const base = path.resolve(path.dirname(fullPath), id);
            for (const candidate of [`${base}.ts`, path.join(base, 'index.ts'), `${base}.js`]) {
                if (fs.existsSync(candidate)) {
                    const rel = path.relative(SRC_DIR, candidate);
                    return loadTsModule(rel, mocks, cache);
                }
            }
        }
        return require(id);
    };
    // eslint-disable-next-line no-new-func
    new Function('require', 'module', 'exports', outputText)(localRequire, moduleObj, moduleObj.exports);
    cache.set(fullPath, moduleObj.exports);
    return moduleObj.exports;
}

async function loadProtoTypes() {
    const root = new protobuf.Root();
    await root.load([
        path.join(SRC_DIR, 'proto/plantpb.proto'),
        path.join(SRC_DIR, 'proto/closefriendpb.proto'),
        path.join(SRC_DIR, 'proto/corepb.proto'),
        path.join(SRC_DIR, 'proto/avatarframepb.proto'),
    ], { keepCase: true });
    const lookup = name => root.lookupType(name);
    return {
        root,
        types: {
            CheckCanHelpRequest: lookup('gamepb.plantpb.CheckCanHelpRequest'),
            CheckCanHelpReply: lookup('gamepb.plantpb.CheckCanHelpReply'),
            HarvestRequest: lookup('gamepb.plantpb.HarvestRequest'),
            HarvestReply: lookup('gamepb.plantpb.HarvestReply'),
            PlantRequest: lookup('gamepb.plantpb.PlantRequest'),
            PlantReply: lookup('gamepb.plantpb.PlantReply'),
            GetCloseFriendsRequest: lookup('gamepb.closefriendpb.GetCloseFriendsRequest'),
            GetCloseFriendsReply: lookup('gamepb.closefriendpb.GetCloseFriendsReply'),
        },
    };
}

test('plantpb.proto 补齐 CheckCanHelp / HelpHarvest / HelpPlant 字段号与枚举', async () => {
    const { types } = await loadProtoTypes();
    const harvestBody = types.HarvestRequest.encode(types.HarvestRequest.create({
        land_ids: [3, 4],
        host_gid: 123456,
        is_all: false,
        host_type: 0,
        reason: 2,
        mode: 3,
    })).finish();
    const decodedHarvest = types.HarvestRequest.decode(harvestBody);
    assert.equal(Number(decodedHarvest.host_gid), 123456);
    assert.equal(decodedHarvest.mode, 3);
    assert.equal(decodedHarvest.reason, 2);
    assert.deepEqual(Array.from(decodedHarvest.land_ids).map(Number), [3, 4]);

    const plantBody = types.PlantRequest.encode(types.PlantRequest.create({
        items: [{ seed_id: 1001, land_ids: [5, 6] }],
        mode: 2,
        host_gid: 123456,
        reason: 2,
    })).finish();
    const decodedPlant = types.PlantRequest.decode(plantBody);
    assert.equal(decodedPlant.mode, 2);
    assert.equal(Number(decodedPlant.host_gid), 123456);
    assert.equal(Number(decodedPlant.items[0].seed_id), 1001);

    const checkBody = types.CheckCanHelpRequest.encode(types.CheckCanHelpRequest.create({ host_gid: 123456 })).finish();
    assert.equal(Number(types.CheckCanHelpRequest.decode(checkBody).host_gid), 123456);
    const emptyReply = types.CheckCanHelpReply.decode(Buffer.alloc(0));
    assert.equal(Object.keys(emptyReply).length, 0);
});

test('buildFriendVisitPlan 接入密友帮收/帮种并尊重好友黑名单与不偷名单', () => {
    const { buildFriendVisitPlan } = loadTsModule('services/friend/visit-plan.ts');
    const closeFriendHelp = new Map([
        [11, { harvest: true, plant: false }],
        [12, { harvest: false, plant: true }],
        [13, { harvest: true, plant: true }],
        [14, { harvest: true, plant: true }],
    ]);
    const plan = buildFriendVisitPlan({
        friends: [
            { gid: 11, name: 'a', level: 10 },
            { gid: 12, name: 'b', level: 20 },
            { gid: 13, name: 'c', level: 30 },
            { gid: 14, name: 'd', level: 40 },
            { gid: 15, name: 'e', level: 50 },
        ],
        myGid: 999,
        blacklist: new Set([14]),
        stealBlacklist: new Set([13]),
        stealEnabled: false,
        helpEnabled: false,
        badEnabled: false,
        helpAllowedForAll: true,
        protectDogBypassEnabled: false,
        getDogState: () => 'unknown',
        badBudget: 0,
        maxBadOnlyVisits: 0,
        closeFriendHelp,
    });
    assert.deepEqual(plan.visits.map(v => v.gid).sort((a, b) => a - b), [11, 12]);
    assert.equal(plan.closeHelpCount, 2);
    const byGid = new Map(plan.visits.map(v => [v.gid, v]));
    assert.equal(byGid.get(11).wantCloseHelpHarvest, true);
    assert.equal(byGid.get(11).wantCloseHelpPlant, false);
    assert.equal(byGid.get(12).wantCloseHelpHarvest, false);
    assert.equal(byGid.get(12).wantCloseHelpPlant, true);
});

test('friend/api.ts helpHarvest / helpPlant 发送正确 service/method 与 mode', async () => {
    const { types } = await loadProtoTypes();
    const calls = [];
    class GatewayError extends Error {
        constructor(code, message) {
            super(message || `code=${code}`);
            this.code = code;
        }
    }
    const schedulerMock = {
        limits: [],
        updateOperationLimits(limits) { this.limits.push(limits); },
    };
    const mocks = {
        '../../config/config': { CONFIG: { platform: 'qq' } },
        '../../utils/network': {
            sendMsgAsync: async (service, method, body, options) => {
                calls.push({ service, method, body: Buffer.from(body), options });
                if (method === 'Harvest') {
                    return { body: types.HarvestReply.encode(types.HarvestReply.create({ mode: 3 })).finish() };
                }
                return { body: types.PlantReply.encode(types.PlantReply.create({ mode: 2 })).finish() };
            },
            getUserState: () => ({ gid: 1 }),
            networkEvents: new EventEmitter(),
            GatewayError,
        },
        '../../utils/proto': { types },
        '../../utils/utils': {
            toLong: value => Long.fromNumber(Number(value)),
            toNum: value => Number(value) || 0,
            log: () => {},
            logWarn: () => {},
            sleep: async () => {},
            randomDelay: async () => {},
        },
        '../dog-skill-gifts': { getFarmingSkillGiftCount: () => 0 },
        './pet-cache': { recordFriendDogFromEnterReply: () => {} },
        './scheduler': schedulerMock,
        './gid-manager': {
            syncKnownFriendGidsFromRecentVisitors: async () => {},
            fetchQqFriendsByKnownGids: async () => ({ friends: [] }),
            syncKnownFriendGidsFromFriends: () => {},
            getEffectiveKnownQqFriendGids: () => [],
            isInvalidFriendAccessError: () => false,
            fetchQqFriendsByLegacyMethod: async () => [],
            dedupeFriendsByGid: v => v,
            buildFriendReply: () => ({ friends: [] }),
        },
    };
    const api = loadTsModule('services/friend/api.ts', mocks);
    const harvestResult = await api.helpHarvest(123456, [1, 2, 2, 0]);
    assert.equal(harvestResult.count, 2);
    assert.deepEqual(harvestResult.landIds, [1, 2]);
    assert.equal(calls[0].service, 'gamepb.plantpb.PlantService');
    assert.equal(calls[0].method, 'Harvest');
    const decodedHarvest = types.HarvestRequest.decode(calls[0].body);
    assert.equal(decodedHarvest.mode, 3);
    assert.equal(decodedHarvest.host_type, 0);
    assert.equal(decodedHarvest.reason, 2);
    assert.equal(decodedHarvest.is_all, false);
    assert.equal(Number(decodedHarvest.host_gid), 123456);

    const plantResult = await api.helpPlant(123456, 1001, [7, 8]);
    assert.equal(plantResult.count, 2);
    assert.equal(calls[1].service, 'gamepb.plantpb.PlantService');
    assert.equal(calls[1].method, 'Plant');
    const decodedPlant = types.PlantRequest.decode(calls[1].body);
    assert.equal(decodedPlant.mode, 2);
    assert.equal(decodedPlant.reason, 2);
    assert.equal(Number(decodedPlant.host_gid), 123456);
    assert.equal(Number(decodedPlant.items[0].seed_id), 1001);
    assert.deepEqual(Array.from(decodedPlant.items[0].land_ids).map(Number), [7, 8]);

    // 空参数不发 RPC
    const before = calls.length;
    await api.helpHarvest(123456, []);
    await api.helpPlant(123456, 0, [1]);
    assert.equal(calls.length, before);
});

test('close-friend.ts fetchHelpableCloseFriends 只挑关系等级 >=4 的密友并缓存列表', async () => {
    const { types } = await loadProtoTypes();
    const replyBytes = types.GetCloseFriendsReply.encode(types.GetCloseFriendsReply.create({
        friends: [
            // f6=status 是真实关系等级，f10=relation_level 旧字段名实为 claimed_level：
            // 101 真实 4 级但只领过 1 级奖；102 真实 3 级；103 真实 5 级。
            { gid: 101, name: 'lv4', relation_type: 3, status: 4, relation_level: 1 },
            { gid: 102, name: 'lv3', relation_type: 3, status: 3, relation_level: 3 },
            { gid: 103, name: 'lv5', relation_type: 2, status: 5, relation_level: 5 },
            { gid: 104, name: 'none', relation_type: 0, status: 0, relation_level: 9 },
        ],
        page: 1,
        total: 4,
    })).finish();
    let rpcCount = 0;
    const service = loadTsModule('services/close-friend.ts', {
        '../utils/network': {
            sendMsgAsync: async () => { rpcCount += 1; return { body: replyBytes }; },
            networkEvents: new EventEmitter(),
        },
        '../utils/proto': { types },
        '../utils/utils': { toNum: v => Number(v) || 0, logWarn: () => {} },
        '../config/closeFriendOptions': {
            RELATION_CATALOG: [{ type: 3 }],
            RELATION_TYPE_NAMES: { 3: '兄弟' },
            REMARK_CATALOG: [],
            getCloseFriendOptions: () => ({}),
        },
    });
    const helpable = await service.fetchHelpableCloseFriends();
    assert.deepEqual([...helpable.keys()].sort((a, b) => a - b), [101, 103]);
    assert.equal(helpable.get(101).level, 4);
    assert.equal(service.getCachedCloseFriendMap().get(101).relationLevel, 4);
    await service.ensureCloseFriendViewMap(false);
    assert.equal(rpcCount, 1, '60s TTL 内命中缓存不重复发请求');
});

function createVisitStrategyHarness(overrides = {}) {
    const state = {
        automation: {
            friend_help: false,
            friend_steal: false,
            friend_bad: false,
            friend_close_help_harvest: true,
            friend_close_help_plant: true,
            ...overrides.automation,
        },
        quietHours: overrides.quietHours || { enabled: false, start: '00:00', end: '01:00' },
        stealBlacklist: overrides.stealBlacklist || [],
        friendBlacklist: overrides.friendBlacklist || [],
        canHelpReply: overrides.canHelpReply || {},
        lands: overrides.lands || [
            { id: 1, unlocked: true, plant: { id: 5001, phases: [{ phase: 6 }] } },
            { id: 2, unlocked: true, plant: null },
            { id: 3, unlocked: true, plant: { id: 5001, phases: [{ phase: 6 }] } },
        ],
        calls: { enter: 0, leave: 0, checkCanHelp: 0, helpHarvest: [], helpPlant: [], steal: 0 },
    };
    const { types } = overrides;
    const utilsMock = {
        toNum: v => Number(v) || 0,
        getServerTimeSec: () => 1000,
        getSystemClockMinutes: () => 30, // 00:30，落在 00:00-01:00 静默内
        log: () => {},
        logWarn: () => {},
        sleep: async () => {},
        randomDelay: async () => {},
    };
    const apiMock = {
        getAllFriends: async () => ({ friends: [] }),
        delFriend: async () => {},
        enterFriendFarm: async () => {
            state.calls.enter += 1;
            return { lands: state.lands };
        },
        leaveFriendFarm: async () => { state.calls.leave += 1; },
        helpFarming: async () => ({ effect: 'noop', landCount: 0, operationCount: 0, landIds: [], dogSkillGiftCount: 0 }),
        stealHarvest: async () => { state.calls.steal += 1; return { effect: 'confirmed', landIds: [], okLandIds: [] }; },
        checkCanHelp: async () => {
            state.calls.checkCanHelp += 1;
            if (state.canHelpReply instanceof Error) throw state.canHelpReply;
            return state.canHelpReply;
        },
        helpHarvest: async (gid, ids) => {
            state.calls.helpHarvest.push({ gid, ids: [...ids] });
            return { landIds: [...ids], count: ids.length, mode: 3 };
        },
        helpPlant: async (gid, seedId, ids) => {
            state.calls.helpPlant.push({ gid, seedId, ids: [...ids] });
            return { landIds: [...ids], count: ids.length, mode: 2 };
        },
        putInsects: async () => 0,
        putWeeds: async () => 0,
        putInsectsDetailed: async () => ({ ok: 0, failed: [] }),
        putWeedsDetailed: async () => ({ ok: 0, failed: [] }),
    };
    const closeFriendMock = {
        getCachedCloseFriendMap: () => new Map([[2002, { relationLevel: 3, relationType: 3, name: 'lv3密友' }]]),
        ensureCloseFriendViewMap: async () => new Map(),
    };
    const strategy = loadTsModule('services/friend/visit-strategy.ts', {
        '../../config/config': { PlantPhase: { MATURE: 6, DEAD: 7 } },
        '../../config/gameConfig': {
            getPlantName: () => '小麦',
            getPlantById: () => ({ seed_id: 1001 }),
            getItemById: () => null,
            getItemImageById: () => '',
        },
        '../../models/store': {
            isAutomationOn: key => !!state.automation[key],
            getFriendQuietHours: () => state.quietHours,
            getFriendStealQuietHours: () => ({ enabled: false }),
            getFriendBlacklist: () => state.friendBlacklist,
            getStealBlacklist: () => state.stealBlacklist,
            getPlantBlacklist: () => [],
            getFriendsListCacheTtlSec: () => 60,
            getBagSeedPriority: () => [],
        },
        '../../utils/network': { getUserState: () => ({ gid: 999 }), networkEvents: new EventEmitter() },
        '../../utils/low-priority-gate': { isGatewayYieldError: () => false },
        '../../utils/utils': utilsMock,
        '../farm': {
            getCurrentPhase: phases => phases[phases.length - 1],
            buildLandMap: lands => new Map(lands.map(l => [Number(l.id), l])),
            buildLandDetail: l => l,
            getPlantStatusFlags: () => ({ needWater: false, needWeed: false, needBug: false }),
            isOccupiedSlaveLand: () => false,
        },
        '../career': { getCareerInfoOrNull: async () => null },
        '../stats': { recordOperation: () => {} },
        '../warehouse': { sellAllFruits: async () => {}, getBagSeeds: async () => [{ seedId: 1001, count: 10, plantSize: 1 }] },
        '../farm/planting': { sortBagSeedsForPlanting: seeds => seeds },
        '../farm/land-analysis': {
            buildPlantingLayouts: (ids) => ids.map(id => ({ landIds: [id] })),
            selectNonOverlappingLayouts: (layouts, max) => layouts.slice(0, max),
        },
        './api': apiMock,
        './gid-manager': {
            extractReplyFriends: r => r?.friends || [],
            parseRpcErrorCode: () => 0,
            isInvalidFriendAccessError: () => false,
            getInvalidKnownFriendGidSet: () => new Set(),
            getEffectiveKnownQqFriendGids: () => [],
            hasDueFriendSummary: () => false,
            postToMaster: () => {},
            removeKnownFriendGid: () => {},
        },
        './pet-cache': { PROTECT_DOG_ID: 1, getFriendDogState: () => 'unknown', getFriendDogId: () => 0 },
        './steal-gone-cache': { filterCoolingStealLands: (_g, ids) => ids, markStealLandGone: () => {} },
        '../close-friend': closeFriendMock,
        './scheduler': {
            isBadOperationLimitReached: () => false,
            getRemainingBadOperationTimes: () => 0,
            setCanGetHelpExp: () => {},
            getCanGetHelpExp: () => true,
            canGetExpByCandidates: () => true,
        },
    });
    return { state, strategy };
}

test('visitFriend 自动帮收帮种：CheckCanHelp 通过才执行，且跳过已帮收地块偷菜', async () => {
    const { state, strategy } = createVisitStrategyHarness({
        automation: { friend_steal: true },
        canHelpReply: { can_help_harvest: true, can_help_plant: true },
    });
    // 让 3 号地在帮收后不再可偷：把 1、3 都设为 mature+stealable
    state.lands[0].plant.stealable = true;
    state.lands[2].plant.stealable = true;
    const totalActions = { steal: 0, farming: 0, putBug: 0, putWeed: 0, closeHarvest: 0, closePlant: 0 };
    const result = await strategy.visitFriend({ gid: 2001, name: 'lv4密友' }, totalActions, 999, 'acc1', {
        allowSteal: true,
        allowHelp: false,
        allowBad: false,
        allowCloseHelpHarvest: true,
        allowCloseHelpPlant: true,
    });
    assert.equal(result.acted, true);
    assert.equal(state.calls.checkCanHelp, 1);
    assert.deepEqual(state.calls.helpHarvest[0].ids, [1, 3]);
    assert.equal(state.calls.helpPlant.length, 1);
    assert.deepEqual(state.calls.helpPlant[0].ids, [2]);
    assert.equal(totalActions.closeHarvest, 2);
    assert.equal(totalActions.closePlant, 1);
    assert.equal(state.calls.steal, 0, '已帮收的地块不再重复偷取');
    assert.equal(state.calls.enter, 1);
    assert.equal(state.calls.leave, 1);
});

test('visitFriend 尊重夜间静默(friendQuiet)、不偷名单、开关默认关闭与 CheckCanHelp 拒绝', async () => {
    // 1. 夜间静默：即便 options.ignoreQuietHours=true，密友帮收帮种也不执行
    const quietCase = createVisitStrategyHarness({
        automation: { friend_steal: false },
        quietHours: { enabled: true, start: '00:00', end: '01:00' },
    });
    const quietRes = await quietCase.strategy.visitFriend({ gid: 2001, name: 'q' }, {}, 999, 'acc1', {
        allowSteal: false,
        allowHelp: false,
        allowBad: false,
        allowCloseHelpHarvest: true,
        allowCloseHelpPlant: true,
        ignoreQuietHours: true,
    });
    assert.equal(quietRes.entered, false);
    assert.equal(quietCase.state.calls.helpHarvest.length, 0);

    // 2. 不偷名单命中：不执行帮收帮种
    const blackCase = createVisitStrategyHarness({
        automation: { friend_steal: false },
        stealBlacklist: [2001],
    });
    await blackCase.strategy.visitFriend({ gid: 2001, name: 'b' }, {}, 999, 'acc1', {
        allowSteal: false,
        allowHelp: false,
        allowBad: false,
        allowCloseHelpHarvest: true,
        allowCloseHelpPlant: true,
    });
    assert.equal(blackCase.state.calls.helpHarvest.length, 0);
    assert.equal(blackCase.state.calls.helpPlant.length, 0);

    // 3. 开关关闭：visitFriend 不替调用方默认开启
    const offCase = createVisitStrategyHarness({
        automation: { friend_close_help_harvest: false, friend_close_help_plant: false },
    });
    await offCase.strategy.visitFriend({ gid: 2001, name: 'o' }, {}, 999, 'acc1', {
        allowSteal: false,
        allowHelp: false,
        allowBad: false,
        allowCloseHelpHarvest: true,
        allowCloseHelpPlant: true,
    });
    assert.equal(offCase.state.calls.helpHarvest.length, 0);

    // 4. CheckCanHelp 回包显式禁止：两项均不执行
    const denyCase = createVisitStrategyHarness({
        canHelpReply: { can_help_plant: false, can_help_harvest: false },
    });
    // 回包字段全 false 时 protobufjs Object.keys 为空，这里直接带非默认 true 再测其中一项关闭
    denyCase.state.canHelpReply = { can_help_plant: true, can_help_harvest: false };
    await denyCase.strategy.visitFriend({ gid: 2001, name: 'd' }, {}, 999, 'acc1', {
        allowSteal: false,
        allowHelp: false,
        allowBad: false,
        allowCloseHelpHarvest: true,
        allowCloseHelpPlant: true,
    });
    assert.equal(denyCase.state.calls.helpHarvest.length, 0);
    assert.equal(denyCase.state.calls.helpPlant.length, 1);
});

test('doFriendOperation 手动 helpHarvest / helpPlant 校验密友等级与 CheckCanHelp 并返回消息', async () => {
    const { strategy, state } = createVisitStrategyHarness({
        canHelpReply: { can_help_harvest: true },
    });
    const harvestRes = await strategy.doFriendOperation(2001, 'helpHarvest', true);
    assert.equal(harvestRes.ok, true);
    assert.equal(harvestRes.count, 2);
    assert.match(harvestRes.message, /帮收完成 2 块/);

    // 本地缓存已知 relationLevel=3 < 4 -> 拒绝且不进入帮收
    const beforeHarvest = state.calls.helpHarvest.length;
    const lowLevelRes = await strategy.doFriendOperation(2002, 'helpHarvest', true);
    assert.equal(lowLevelRes.ok, false);
    assert.match(lowLevelRes.message, /4 级/);
    assert.equal(state.calls.helpHarvest.length, beforeHarvest);

    state.canHelpReply = { can_help_harvest: true, can_help_plant: true };
    const plantRes = await strategy.doFriendOperation(2001, 'helpPlant', true);
    assert.equal(plantRes.ok, true);
    assert.equal(plantRes.count, 1, JSON.stringify(plantRes));
    assert.match(plantRes.message, /帮种完成 1 块/);
    assert.equal(state.calls.leave > 0, true);
});
