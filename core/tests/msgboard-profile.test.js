const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

async function loadMsgBoardTypes() {
    const root = new protobuf.Root();
    await root.load([
        path.join(__dirname, '../src/proto/msgboardpb.proto'),
    ], { keepCase: true });
    return {
        request: root.lookupType('gamepb.msgboardpb.GetMsgBoardProfileRequest'),
        reply: root.lookupType('gamepb.msgboardpb.GetMsgBoardProfileReply'),
    };
}

test('GetMsgBoardProfile 请求 field 1 为目标 GID', async () => {
    const types = await loadMsgBoardTypes();
    const body = Buffer.from(types.request.encode(types.request.create({
        gid: 1234567890,
    })).finish());
    assert.equal(Number(types.request.decode(body).gid), 1234567890);
});

test('GetMsgBoardProfile 回包按 field 1 解码欢迎语、时间与嵌套资料', async () => {
    const types = await loadMsgBoardTypes();
    // reply.profile {
    //   welcome:"hello", updated_at:100,
    //   welcome_info:{text:"hello", updated_at:100, id:"welcome_1_100"},
    //   field_7:"token", field_8:200
    // }
    const reply = types.reply.decode(Buffer.from(
        '0a2d'
        + '0a0568656c6c6f'
        + '1064'
        + '1a180a0568656c6c6f10641a0d77656c636f6d655f315f313030'
        + '3a05746f6b656e'
        + '40c801',
        'hex',
    ));
    assert.equal(reply.profile.welcome, 'hello');
    assert.equal(Number(reply.profile.updated_at), 100);
    assert.equal(reply.profile.welcome_info.text, 'hello');
    assert.equal(Number(reply.profile.welcome_info.updated_at), 100);
    assert.equal(reply.profile.welcome_info.id, 'welcome_1_100');
    assert.equal(reply.profile.field_7, 'token');
    assert.equal(Number(reply.profile.field_8), 200);
});

test('getMsgBoardProfile 调用 MsgBoardService.GetMsgBoardProfile 并校验 GID', async () => {
    const types = await loadMsgBoardTypes();
    const calls = [];
    const networkPath = require.resolve('../dist/utils/network');
    const protoPath = require.resolve('../dist/utils/proto');
    const utilsPath = require.resolve('../dist/utils/utils');
    const servicePath = require.resolve('../dist/services/msgboard');
    const paths = [networkPath, protoPath, utilsPath, servicePath];

    const replyBytes = types.reply.encode(types.reply.create({
        profile: {
            welcome: 'hello',
            updated_at: 100,
            welcome_info: { text: 'hello', updated_at: 100, id: 'welcome_1_100' },
            field_7: 'token',
            field_8: 200,
        },
    })).finish();

    require.cache[networkPath] = {
        exports: {
            sendMsgAsync: async (service, method, body) => {
                calls.push({ service, method, body: Buffer.from(body) });
                return { body: replyBytes };
            },
        },
    };
    require.cache[protoPath] = {
        exports: {
            types: {
                GetMsgBoardProfileRequest: types.request,
                GetMsgBoardProfileReply: types.reply,
            },
        },
    };
    require.cache[utilsPath] = {
        exports: {
            toLong: value => Number(value),
            toNum: value => Number(value) || 0,
        },
    };

    const service = require('../dist/services/msgboard');
    const reply = await service.getMsgBoardProfile(1234567890);

    assert.equal(calls.length, 1);
    assert.equal(calls[0].service, 'gamepb.msgboardpb.MsgBoardService');
    assert.equal(calls[0].method, 'GetMsgBoardProfile');
    assert.equal(Number(types.request.decode(calls[0].body).gid), 1234567890);
    assert.equal(reply.profile.welcome, 'hello');
    assert.equal(reply.profile.field_7, 'token');
    await assert.rejects(service.getMsgBoardProfile(0), /无效的 GID/);
    assert.equal(calls.length, 1);

    for (const file of paths) delete require.cache[file];
});
