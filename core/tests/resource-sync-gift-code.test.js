const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { normalizeGiftCode, decodeRedeemReply, redeemGiftCode } = require('../dist/services/gift-code');
const { assertAllowedCdnUrl, parseSettingsPayload, validatePng } = require('../dist/services/game-resource-sync');
const proto = require('../dist/utils/proto');
const network = require('../dist/utils/network');
const runtimePaths = require('../dist/config/runtime-paths');
const { resetGameResourceOverlay } = require('../dist/services/game-resource-sync');

test('礼包码清理不可见字符并拒绝空值和过长输入', () => {
    assert.equal(normalizeGiftCode('  AB\u200bC\n '), 'ABC');
    assert.throws(() => normalizeGiftCode(' \n '), { code: 'EMPTY_GIFT_CODE' });
    assert.throws(() => normalizeGiftCode('x'.repeat(65)), { code: 'INVALID_GIFT_CODE' });
    assert.deepEqual(decodeRedeemReply(Buffer.alloc(0)), { items: [], message: '', rawByteLength: 0 });
});

test('礼包码使用正确的协议请求并保留超时未知状态', async () => {
    await proto.loadProto();
    const originalSend = network.sendMsgAsync;
    try {
        network.sendMsgAsync = async (service, method, body) => {
            assert.equal(service, 'gamepb.giftcode.GiftCodeService');
            assert.equal(method, 'RedeemGiftCode');
            assert.equal(proto.types.RedeemGiftCodeRequest.decode(body).code, 'TEST123');
            return { body: proto.types.RedeemGiftCodeReply.encode({ items: [{ id: 1001, count: 5 }] }).finish() };
        };
        const result = await redeemGiftCode(' TEST123 ');
        assert.equal(result.status, 'succeeded');
        assert.equal(result.items[0].count, 5);
        network.sendMsgAsync = async () => { throw Object.assign(new Error('连接已关闭'), { outcomeUnknown: true }); };
        const unknown = await redeemGiftCode('TEST123');
        assert.equal(unknown.status, 'unknown');
        assert.equal(unknown.outcomeUnknown, true);
    } finally {
        network.sendMsgAsync = originalSend;
    }
});

test('资源同步仅接受官方 HTTPS CDN 和有效的资源版本', () => {
    assert.equal(assertAllowedCdnUrl('https://cdn-resource.nqf.qq.com/release').pathname, '/release/');
    assert.throws(() => assertAllowedCdnUrl('http://cdn-resource.nqf.qq.com/'), { code: 'INVALID_CDN_PROTOCOL' });
    assert.throws(() => assertAllowedCdnUrl('https://cdn-resource.nqf.qq.com.evil.example/'), { code: 'DISALLOWED_CDN_HOST' });
    assert.throws(() => parseSettingsPayload('{'), { code: 'INVALID_SETTINGS_JSON' });
    assert.throws(() => parseSettingsPayload({ bundleVers: { mainscene: '../x' } }), { code: 'INVALID_BUNDLE_VERSION' });
    assert.throws(() => parseSettingsPayload({ bundleVers: {} }), { code: 'MISSING_MAINSCENE_BUNDLE' });
    const settings = parseSettingsPayload({ bundleVers: { mainscene: '123abc' } });
    assert.equal(settings.bundleVers.mainscene, '123abc');
    assert.throws(() => validatePng(Buffer.from('not a png')));
});

test('资源覆盖层优先读取，重置时恢复内置文件并通知重载', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-resource-overlay-'));
    const original = runtimePaths.getDataDir;
    try {
        runtimePaths.getDataDir = () => dir;
        const overlay = runtimePaths.getGameConfigOverlayDir();
        fs.mkdirSync(overlay);
        fs.writeFileSync(path.join(overlay, 'Plant.json'), '[]');
        assert.equal(runtimePaths.resolveGameConfigFile('Plant.json'), path.join(overlay, 'Plant.json'));
        let reloaded = false;
        await resetGameResourceOverlay({ reloadAllGameConfigs: async () => {
            reloaded = true;
            return { reloadedWorkers: 1, totalWorkers: 1 };
        } });
        assert.equal(reloaded, true);
        assert.equal(fs.existsSync(overlay), false);
        assert.notEqual(runtimePaths.resolveGameConfigFile('Plant.json'), path.join(overlay, 'Plant.json'));
    } finally {
        runtimePaths.getDataDir = original;
        fs.rmSync(dir, { recursive: true, force: true });
    }
});
