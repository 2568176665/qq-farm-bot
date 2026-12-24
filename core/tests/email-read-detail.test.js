const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

async function loadEmailTypes() {
    const root = new protobuf.Root();
    await root.load([
        path.join(__dirname, '../src/proto/emailpb.proto'),
        path.join(__dirname, '../src/proto/corepb.proto'),
    ], { keepCase: true });
    return {
        request: root.lookupType('gamepb.emailpb.ReadEmailRequest'),
        reply: root.lookupType('gamepb.emailpb.ReadEmailReply'),
        detail: root.lookupType('gamepb.emailpb.EmailDetail'),
    };
}

test('ReadEmail 请求包含 box_type、email_id 与抓包固定 field_3=1', async () => {
    const types = await loadEmailTypes();
    const body = Buffer.from(types.request.encode(types.request.create({
        box_type: 2,
        email_id: 'mail-1',
        field_3: 1,
    })).finish());
    const decoded = types.request.decode(body);
    assert.equal(Number(decoded.box_type), 2);
    assert.equal(decoded.email_id, 'mail-1');
    assert.equal(Number(decoded.field_3), 1);
    assert.equal(body.subarray(-2).toString('hex'), '1801');
});

test('ReadEmail 回包按 field 1 EmailDetail 解码正文、附件和来源字段', async () => {
    const types = await loadEmailTypes();
    // ReadEmailReply { email: {
    //   id:"m1", mail_type:2, title:"hello", content:"body",
    //   items:[{id:80001,count:2}], sent_at:100, status_time:200,
    //   status:1, source:"src", field_10:1
    // } }
    const reply = types.reply.decode(Buffer.from(
        '0a29'
        + '0a026d31'
        + '1002'
        + '1a0568656c6c6f'
        + '2204626f6479'
        + '2a060881f1041002'
        + '3064'
        + '38c801'
        + '4001'
        + '4a03737263'
        + '5001',
        'hex',
    ));
    assert.equal(reply.email.id, 'm1');
    assert.equal(Number(reply.email.mail_type), 2);
    assert.equal(reply.email.title, 'hello');
    assert.equal(reply.email.content, 'body');
    assert.equal(reply.email.items.length, 1);
    assert.equal(Number(reply.email.items[0].id), 80001);
    assert.equal(Number(reply.email.items[0].count), 2);
    assert.equal(Number(reply.email.sent_at), 100);
    assert.equal(Number(reply.email.status_time), 200);
    assert.equal(Number(reply.email.status), 1);
    assert.equal(reply.email.source, 'src');
    assert.equal(Number(reply.email.field_10), 1);
});

test('readEmail 发起 EmailService.ReadEmail 并返回完整邮件详情', async () => {
    const types = await loadEmailTypes();
    const calls = [];
    const networkPath = require.resolve('../dist/utils/network');
    const protoPath = require.resolve('../dist/utils/proto');
    const utilsPath = require.resolve('../dist/utils/utils');
    const emailPath = require.resolve('../dist/services/email');
    const paths = [networkPath, protoPath, utilsPath, emailPath];

    const replyBytes = types.reply.encode(types.reply.create({
        email: {
            id: 'mail-2',
            mail_type: 1,
            title: 'notice',
            content: 'content',
            items: [{ id: 80001, count: 2 }],
            sent_at: 100,
            status_time: 200,
            status: 1,
            source: 'test.source',
            field_10: 1,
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
                ReadEmailRequest: types.request,
                ReadEmailReply: types.reply,
            },
        },
    };
    require.cache[utilsPath] = {
        exports: {
            log: () => {},
            toNum: value => Number(value) || 0,
            getSystemDateKey: () => 'test',
            getSystemClockMinutes: () => 600,
            getServerTimeSec: () => 0,
        },
    };

    const email = require('../dist/services/email');
    const reply = await email.readEmail(2, 'mail-1');

    assert.equal(calls.length, 1);
    assert.equal(calls[0].service, 'gamepb.emailpb.EmailService');
    assert.equal(calls[0].method, 'ReadEmail');
    const request = types.request.decode(calls[0].body);
    assert.equal(Number(request.box_type), 2);
    assert.equal(request.email_id, 'mail-1');
    assert.equal(Number(request.field_3), 1);
    assert.equal(reply.email.title, 'notice');
    assert.equal(Number(reply.email.items[0].id), 80001);

    // 非法 box_type 沿用现有邮箱接口的兜底规则，回落到 1。
    await email.readEmail(9, 'mail-1');
    assert.equal(Number(types.request.decode(calls[1].body).box_type), 1);

    for (const file of paths) delete require.cache[file];
});
