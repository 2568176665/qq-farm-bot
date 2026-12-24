const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { EventEmitter } = require('node:events');
const protobuf = require('protobufjs');

async function loadPlantTypes() {
    const root = new protobuf.Root();
    await root.load([
        path.join(__dirname, '../src/proto/plantpb.proto'),
        path.join(__dirname, '../src/proto/corepb.proto'),
    ], { keepCase: true });
    return {
        request: root.lookupType('gamepb.plantpb.CheckCanHelpRequest'),
        reply: root.lookupType('gamepb.plantpb.CheckCanHelpReply'),
    };
}

test('CheckCanHelp 请求 field 1 为好友 GID，回包为空消息', async () => {
    const types = await loadPlantTypes();
    const body = Buffer.from(types.request.encode(types.request.create({
        host_gid: 1234567890,
    })).finish());
    const decoded = types.request.decode(body);
    assert.equal(Number(decoded.host_gid), 1234567890);

    const empty = types.reply.decode(Buffer.alloc(0));
    assert.ok(empty);
    assert.equal(Object.keys(empty).length, 0);
});

test('checkCanHelp 发起只读 PlantService.CheckCanHelp 并按空回包解码', async () => {
    const types = await loadPlantTypes();
    const calls = [];
    const networkPath = require.resolve('../dist/utils/network');
    const protoPath = require.resolve('../dist/utils/proto');
    const utilsPath = require.resolve('../dist/utils/utils');
    const apiPath = require.resolve('../dist/services/friend/api');
    const dogGiftsPath = require.resolve('../dist/services/dog-skill-gifts');
    const petCachePath = require.resolve('../dist/services/friend/pet-cache');
    const gidManagerPath = require.resolve('../dist/services/friend/gid-manager');
    const paths = [networkPath, protoPath, utilsPath, apiPath, dogGiftsPath, petCachePath, gidManagerPath];
    for (const file of paths) delete require.cache[file];

    class GatewayError extends Error {
        constructor(code, message) {
            super(message || `code=${code}`);
            this.code = code;
        }
    }
    require.cache[networkPath] = {
        exports: {
            sendMsgAsync: async (service, method, body, options) => {
                calls.push({ service, method, body: Buffer.from(body), options });
                return { body: Buffer.alloc(0) };
            },
            getUserState: () => ({ gid: 1000000001 }),
            networkEvents: new EventEmitter(),
            GatewayError,
        },
    };
    require.cache[protoPath] = {
        exports: {
            types: {
                CheckCanHelpRequest: types.request,
                CheckCanHelpReply: types.reply,
            },
        },
    };
    require.cache[utilsPath] = {
        exports: {
            toLong: value => Number(value),
            toNum: value => Number(value) || 0,
            log: () => {},
            logWarn: () => {},
            sleep: async () => {},
            randomDelay: async () => {},
        },
    };
    require.cache[dogGiftsPath] = {
        exports: { getFarmingSkillGiftCount: () => 0 },
    };
    require.cache[petCachePath] = {
        exports: { recordFriendDogFromEnterReply: () => {} },
    };
    require.cache[gidManagerPath] = {
        exports: {
            syncKnownFriendGidsFromRecentVisitors: async () => {},
            fetchQqFriendsByKnownGids: async () => ({ friends: [], partial: false }),
            syncKnownFriendGidsFromFriends: () => {},
            getEffectiveKnownQqFriendGids: () => [],
            isInvalidFriendAccessError: () => false,
            fetchQqFriendsByLegacyMethod: async () => [],
            dedupeFriendsByGid: value => value,
            buildFriendReply: () => ({ friends: [] }),
        },
    };

    const api = require('../dist/services/friend/api');
    const reply = await api.checkCanHelp(1234567890, 'low');

    assert.ok(reply);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].service, 'gamepb.plantpb.PlantService');
    assert.equal(calls[0].method, 'CheckCanHelp');
    assert.deepEqual(calls[0].options, { priority: 'low' });
    assert.equal(Number(types.request.decode(calls[0].body).host_gid), 1234567890);
    await assert.rejects(api.checkCanHelp(0), /无效的好友 GID/);
    assert.equal(calls.length, 1);

    for (const file of paths) delete require.cache[file];
});
