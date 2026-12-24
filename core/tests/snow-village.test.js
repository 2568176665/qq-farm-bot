const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const protobuf = require('protobufjs');

const { createSnowVillageService } = require('../dist/services/activity-center/snow-village');
const { buildActivityDirectory } = require('../dist/services/activity-center');

const protoDir = path.join(__dirname, '../src/proto');
const root = new protobuf.Root();
root.resolvePath = (_origin, target) => path.join(protoDir, target);
root.loadSync(['activitypb.proto'], { keepCase: true });

const types = {
    ActivityContent: root.lookupType('gamepb.activitypb.ActivityContent'),
    ActivityListRequest: root.lookupType('gamepb.activitypb.ActivityListRequest'),
    ActivityListReply: root.lookupType('gamepb.activitypb.ActivityListReply'),
};

function varint(value) {
    const bytes = [];
    let n = value;
    while (n > 127) {
        bytes.push((n & 0x7F) | 0x80);
        n = Math.floor(n / 128);
    }
    bytes.push(n);
    return Buffer.from(bytes);
}

function tag(field, wire) {
    return varint(field * 8 + wire);
}

function lengthDelimited(field, payload) {
    const data = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
    return Buffer.concat([tag(field, 2), varint(data.length), data]);
}

function varintField(field, value) {
    return Buffer.concat([tag(field, 0), varint(value)]);
}

function content({ id, name, start, end, extra }) {
    return types.ActivityContent.encode({
        activity_id: id,
        name,
        extra: extra ? Buffer.from(JSON.stringify(extra)) : Buffer.alloc(0),
        begin_time: start,
        end_time: end,
    }).finish();
}

function makeHarness(replyBody, now = 1790000100) {
    const sent = [];
    const service = createSnowVillageService({
        types,
        getServerTimeSec: () => now,
        businessError: (code, message) => Object.assign(new Error(message), { code }),
        toTimeSec: (value) => {
            const n = Number(value) || 0;
            return n > 1e12 ? Math.floor(n / 1000) : n;
        },
        toNum: value => Number(value) || 0,
        sendMsgAsync: async (serviceName, method, body) => {
            sent.push({ serviceName, method, body });
            return { body: replyBody };
        },
    });
    return { service, sent };
}

function snowReply({ start = 1790000000, end = 1790900000 } = {}) {
    const child = Buffer.concat([
        lengthDelimited(1, content({
            id: '2026122401',
            name: '围炉夜话',
            start,
            end,
            extra: { tips: { title: '围炉须知', txt: '与好友一起围炉取暖' } },
        })),
        lengthDelimited(140, Buffer.from('child-probe')),
    ]);
    const group = Buffer.concat([
        lengthDelimited(1, content({
            id: '2026122400',
            name: '雪乡围炉',
            start,
            end,
            extra: { tips: { title: '雪乡围炉', txt: '冬日限时活动' } },
        })),
        lengthDelimited(2, child),
        varintField(141, 7),
    ]);
    return lengthDelimited(1, group);
}

test('雪乡围炉只读服务解析活动头、说明、子活动与未知协议字段', async () => {
    const { service, sent } = makeHarness(snowReply());
    const result = await service.getSnowVillageActivity();

    assert.equal(result.readOnly, true);
    assert.equal(result.title, '雪乡围炉');
    assert.equal(result.activityId, '2026122400');
    assert.equal(result.groupId, '2026122400');
    assert.equal(result.active, true);
    assert.equal(result.startTime, 1790000000);
    assert.equal(result.endTime, 1790900000);
    assert.equal(result.rules.title, '雪乡围炉');
    assert.deepEqual(result.rules.paragraphs, ['冬日限时活动']);
    assert.equal(result.note.includes('不执行自动操作'), true);

    assert.equal(result.children.length, 1);
    const child = result.children[0];
    assert.equal(child.activityId, '2026122401');
    assert.equal(child.title, '围炉夜话');
    assert.equal(child.active, true);
    assert.equal(child.rules.title, '围炉须知');
    assert.deepEqual(child.rules.paragraphs, ['与好友一起围炉取暖']);
    assert.deepEqual(child.bodyFields, [{ field: 140, wireType: 2, bytes: 11 }]);

    assert.deepEqual(result.bodyFields, [
        { field: 140, wireType: 2, bytes: 11 },
        { field: 141, wireType: 0, bytes: 1 },
    ]);

    assert.deepEqual(sent.map(item => item.method), ['List']);
    assert.equal(sent.some(item => item.method === 'Operate'), false);
});

test('雪乡围炉支持按活动 ID 读取子活动且不发送写请求', async () => {
    const { service, sent } = makeHarness(snowReply());
    const result = await service.getSnowVillageActivity('2026122401');
    assert.equal(result.activityId, '2026122401');
    assert.equal(result.title, '雪乡围炉');
    assert.equal(result.groupId, '2026122400');
    assert.equal(result.children.length, 1);
    assert.equal(sent.every(item => item.method === 'List'), true);
});

test('没有雪乡围炉活动时返回 SNOW_VILLAGE_UNAVAILABLE', async () => {
    const group = lengthDelimited(1, content({
        id: '2026122500',
        name: '川蜀纪行',
        start: 1790000000,
        end: 1790900000,
    }));
    const { service, sent } = makeHarness(lengthDelimited(1, group));
    await assert.rejects(
        () => service.getSnowVillageActivity(),
        error => error.code === 'SNOW_VILLAGE_UNAVAILABLE',
    );
    assert.deepEqual(sent.map(item => item.method), ['List']);
});

test('活动目录按名称把雪乡围炉绑定到 snow-village 玩法', () => {
    const directory = buildActivityDirectory([
        { id: '2026122400', name: '雪乡围炉', beginTime: 100, endTime: 200 },
    ], null, null, null, null);
    assert.equal(directory.length, 1);
    assert.equal(directory[0].gameplayKey, 'snow-village');
    assert.equal(directory[0].detailTarget, 'snow-village');
    assert.deepEqual(directory[0].gameplayTargets, ['snow-village']);
});

test('活动窗口名称不同时仍由原始活动名识别雪乡围炉', () => {
    const { appendMissingSceneWindows } = require('../dist/services/activity-center');
    const windows = appendMissingSceneWindows(
        [{ id: '2026122400', name: '冬日限时活动', beginTime: 100, endTime: 200 }],
        [{ activity: { activity_id: '2026122400', name: '雪乡围炉', begin_time: 100, end_time: 200 } }],
    );
    assert.equal(windows[0].gameplayKey, 'snow-village');
    const directory = buildActivityDirectory(windows, null, null, null, null);
    assert.equal(directory[0].gameplayKey, 'snow-village');
});
