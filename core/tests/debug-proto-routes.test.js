const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { sendRawProto, isDebugProtoEnabled, getSwitchFile } = require('../dist/services/debug-proto');

test('debug-proto 默认关闭并拒绝裸发', async () => {
    const origEnv = process.env.FARM_DATA_DIR;
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-debug-proto-'));
    process.env.FARM_DATA_DIR = tempDir;
    try {
        assert.equal(isDebugProtoEnabled(), false);
        await assert.rejects(
            () => sendRawProto({ service: 'gamepb.animalpb.RanchService', method: 'StrokeAnimal' }),
            { code: 'DEBUG_PROTO_DISABLED' },
        );

        fs.writeFileSync(getSwitchFile(), '1');
        assert.equal(isDebugProtoEnabled(), true);
        await assert.rejects(
            () => sendRawProto({ service: 'bad service', method: 'Test' }),
            /非法字符/,
        );
        await assert.rejects(
            () => sendRawProto({ service: 'gamepb.test.Svc', method: 'Ping', payloadHex: 'abc' }),
            /偶数/,
        );
    } finally {
        if (origEnv === undefined) delete process.env.FARM_DATA_DIR;
        else process.env.FARM_DATA_DIR = origEnv;
        fs.rmSync(tempDir, { recursive: true, force: true });
    }
});

test('debug-routes 优先通过 provider.rawProto 转发到 worker', async () => {
    const origEnv = process.env.FARM_DATA_DIR;
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-debug-route-'));
    process.env.FARM_DATA_DIR = tempDir;
    fs.writeFileSync(path.join(tempDir, 'debug_proto.on'), '1');

    const { mountDebugRoutes } = require('../dist/controllers/admin/debug-routes');
    const handlers = {};
    const app = {
        get: (p, fn) => { handlers[`GET ${p}`] = fn; },
        post: (p, fn) => { handlers[`POST ${p}`] = fn; },
    };
    const forwarded = [];
    const ctx = {
        provider: {
            resolveAccountId: id => String(id),
            rawProto: async (...args) => {
                forwarded.push(args);
                return { service: args[1], method: args[2], replyHex: '0801' };
            },
        },
    };
    mountDebugRoutes(app, ctx);

    try {
        let jsonBody = null;
        const res = { status: () => res, json: (p) => { jsonBody = p; return res; } };
        await handlers['POST /api/debug/proto']({
            headers: { 'x-account-id': 'acc-1' },
            body: { service: 'gamepb.test.Svc', method: 'Ping', payloadHex: '0801' },
        }, res);
        assert.equal(forwarded.length, 1);
        assert.deepEqual(forwarded[0], ['acc-1', 'gamepb.test.Svc', 'Ping', '0801', 25000]);
        assert.equal(jsonBody.ok, true);
        assert.equal(jsonBody.data.replyHex, '0801');
    } finally {
        if (origEnv === undefined) delete process.env.FARM_DATA_DIR;
        else process.env.FARM_DATA_DIR = origEnv;
        fs.rmSync(tempDir, { recursive: true, force: true });
    }
});
