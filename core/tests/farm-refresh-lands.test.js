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
        request: root.lookupType('gamepb.plantpb.RefreshLandsRequest'),
        reply: root.lookupType('gamepb.plantpb.RefreshLandsReply'),
    };
}

test('RefreshLands 请求保留 host_gid、packed land_ids 和显式 0 场景字段', async () => {
    const types = await loadPlantTypes();
    const body = Buffer.from(types.request.encode(types.request.create({
        host_gid: 1234567890,
        land_ids: [4],
        field_3: 0,
        field_4: 0,
    })).finish());

    const decoded = types.request.decode(body);
    assert.equal(Number(decoded.host_gid), 1234567890);
    assert.deepEqual(decoded.land_ids.map(Number), [4]);
    assert.equal(Number(decoded.field_3), 0);
    assert.equal(Number(decoded.field_4), 0);
    // 抓包中这两个值为 0 的字段仍出现在 wire 上，不能依赖 proto3 默认省略。
    assert.equal(body.subarray(-4).toString('hex'), '18002000');
});

test('RefreshLands 回包按 field 1 解码 LandInfo 列表', async () => {
    const types = await loadPlantTypes();
    // field 1 = LandInfo { id:4, unlocked:true, level:5 }，不包含任何真实账号数据。
    const reply = types.reply.decode(Buffer.from('0a06080410011805', 'hex'));
    assert.equal(reply.lands.length, 1);
    assert.equal(Number(reply.lands[0].id), 4);
    assert.equal(reply.lands[0].unlocked, true);
    assert.equal(Number(reply.lands[0].level), 5);
});

test('refreshLands 默认使用本人 GID、发起 RefreshLands 并推送局部土地更新', async () => {
    const types = await loadPlantTypes();
    const networkEvents = new EventEmitter();
    const calls = [];
    const networkPath = require.resolve('../dist/utils/network');
    const protoPath = require.resolve('../dist/utils/proto');
    const utilsPath = require.resolve('../dist/utils/utils');
    const apiPath = require.resolve('../dist/services/farm/api');

    delete require.cache[apiPath];
    require.cache[networkPath] = {
        exports: {
            sendMsgAsync: async (service, method, body) => {
                calls.push({ service, method, body: Buffer.from(body) });
                const reply = types.reply.encode(types.reply.create({
                    lands: [{ id: 4, unlocked: true, level: 5 }],
                })).finish();
                return { body: reply };
            },
            getUserState: () => ({ gid: 1234567890 }),
            networkEvents,
        },
    };
    require.cache[protoPath] = {
        exports: {
            types: {
                RefreshLandsRequest: types.request,
                RefreshLandsReply: types.reply,
            },
        },
    };
    require.cache[utilsPath] = {
        exports: {
            toLong: value => Number(value),
            toNum: value => Number(value) || 0,
            sleep: async () => {},
            randomDelay: async () => {},
            log: () => {},
            logWarn: () => {},
        },
    };

    const api = require('../dist/services/farm/api');
    const updated = [];
    networkEvents.on('ownFarmLandsUpdated', (lands, full) => updated.push({ lands, full }));
    const reply = await api.refreshLands([4]);

    assert.equal(calls.length, 1);
    assert.equal(calls[0].service, 'gamepb.plantpb.PlantService');
    assert.equal(calls[0].method, 'RefreshLands');
    const request = types.request.decode(calls[0].body);
    assert.equal(Number(request.host_gid), 1234567890);
    assert.deepEqual(request.land_ids.map(Number), [4]);
    assert.equal(calls[0].body.subarray(-4).toString('hex'), '18002000');
    assert.equal(Number(reply.lands[0].id), 4);
    assert.equal(updated.length, 1);
    assert.equal(updated[0].full, undefined);
    assert.equal(Number(updated[0].lands[0].id), 4);

    delete require.cache[apiPath];
    delete require.cache[networkPath];
    delete require.cache[protoPath];
    delete require.cache[utilsPath];
});
