const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const test = require('node:test');
const ts = require('typescript');
const protobuf = require('protobufjs');

const TS_COMPILER_OPTIONS = { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true };
if (!require.extensions['.ts']) {
    require.extensions['.ts'] = (mod, filename) => {
        const output = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: TS_COMPILER_OPTIONS }).outputText;
        mod._compile(output, filename);
    };
}

function loadRoster({ rows, platform = 'wx' }) {
    const filename = path.resolve(__dirname, '../src/services/ranch/friend-roster.ts');
    const output = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: TS_COMPILER_OPTIONS }).outputText;
    const mod = { exports: {} };
    const socket = {};
    const overrides = {
        '../friend/gid-manager': {
            extractReplyFriends: reply => reply.game_friends || [],
            fetchAllFriendsForScene: async () => ({ game_friends: rows }),
            fetchFriendsByGids: async () => rows,
            QQ_FRIEND_LIST_BATCH_SIZE: 50,
        },
        '../../config/config': { CONFIG: { platform } },
        '../../models/store': { getKnownFriendGids: () => [], getFriendsListCacheTtlSec: () => 60 },
        '../../utils/network': {
            getWs: () => socket,
            getUserState: () => ({ gid: '1001', globalSceneId: 2 }),
        },
        '../../utils/utils': {
            randomDelay: async () => {},
            toNum: value => (value && typeof value === 'object' && typeof value.toNumber === 'function' ? value.toNumber() : Number(value) || 0),
        },
        './model': { error: (code, message) => Object.assign(new Error(message), { code }) },
    };
    new Function('require', 'module', 'exports', output)(
        name => Object.hasOwn(overrides, name) ? overrides[name] : createRequire(filename)(name),
        mod,
        mod.exports,
    );
    return mod.exports;
}

function protoRoot() {
    const root = new protobuf.Root();
    root.loadSync(
        ['corepb.proto', 'avatarframepb.proto', 'weatherpb.proto', 'friendpb.proto']
            .map(name => path.join(__dirname, '../src/proto', name)),
        { keepCase: true },
    );
    return root;
}

test('GameFriend proto declares big_farm_level = 25 and decodes wire bytes for GetAll/GetGameFriends replies', () => {
    const root = protoRoot();
    const GameFriend = root.lookupType('gamepb.friendpb.GameFriend');
    assert.equal(GameFriend.fields.big_farm_level?.id, 25);

    // field 1 game_friends tag 0x0A，长度 6；内层 field 1 gid=3003，field 25 (tag 0xC8 0x01) = 69。
    const raw = Buffer.from([0x0a, 0x06, 0x08, 0xbb, 0x17, 0xc8, 0x01, 0x45]);
    for (const typeName of ['gamepb.friendpb.GetAllReply', 'gamepb.friendpb.GetGameFriendsReply']) {
        const Reply = root.lookupType(typeName);
        const decoded = Reply.decode(raw);
        assert.equal(Number(decoded.game_friends[0].big_farm_level), 69, typeName);
        const roundTrip = Reply.decode(Reply.encode(Reply.create({ game_friends: [{ gid: 3003, big_farm_level: 69 }] })).finish());
        assert.equal(Number(roundTrip.game_friends[0].big_farm_level), 69, `${typeName} round-trip`);
    }
});

test('proto load through utils/proto.ts lookups keeps GetAllFriendsReply decoding field 25 (no new lookup needed)', async () => {
    const source = fs.readFileSync(path.join(__dirname, '../src/utils/proto.ts'), 'utf8');
    assert.match(source, /types\.GetAllFriendsReply = root\.lookupType\('gamepb\.friendpb\.GetAllReply'\)/);
    assert.match(source, /types\.GetGameFriendsReply = root\.lookupType\('gamepb\.friendpb\.GetGameFriendsReply'\)/);
});

test('ranch friend roster carries bigFarmLevel and refresh updates without clearing on missing field', async () => {
    const rows = [
        { gid: 3003, name: '  ', remark: '备注名', avatar_url: '', big_farm_level: 55, big_farm_status: { can_steal: false, can_help: true } },
        { gid: 3004, name: '无等级', avatar_url: '', big_farm_status: { can_steal: false, can_help: false } },
        { gid: 3005, name: '纯农场', avatar_url: '', big_farm_level: 90 },
    ];
    const roster = loadRoster({ rows });
    const friends = await roster.getRanchFriendList();
    assert.deepEqual(friends.map(friend => friend.gid), [3003, 3004]);
    assert.equal(friends[0].bigFarmLevel, 55);
    assert.equal(friends[0].name, '备注名');
    assert.equal(friends[1].bigFarmLevel, 0);

    rows[0] = { ...rows[0], big_farm_level: 62 };
    await roster.refreshRanchFriendStatus(friends, 0);
    assert.equal(friends[0].bigFarmLevel, 62);
    rows[0] = { ...rows[0], big_farm_level: undefined };
    await roster.refreshRanchFriendStatus(friends, 0);
    assert.equal(friends[0].bigFarmLevel, 62, '刷新未下发等级时保留已知等级');
});

test('RanchFriendsPanel renders level badge inside ranch panel only (no shared friend card edit)', () => {
    const panel = fs.readFileSync(path.join(__dirname, '../../web/src/components/ranch/RanchFriendsPanel.vue'), 'utf8');
    assert.match(panel, /Number\(entry\.friend\.bigFarmLevel\) > 0/);
    assert.match(panel, /牧场 Lv\.\{\{ entry\.friend\.bigFarmLevel \}\}/);
});
