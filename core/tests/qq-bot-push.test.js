const assert = require('node:assert/strict');
const test = require('node:test');

const {
    defaultQqBotPushConfig,
    normalizeQqBotPushConfig,
    DEFAULT_QQ_BOT_EVENT_KEYS,
} = require('../dist/config/qq-bot-push.js');
const { decorateMessageWithIcons } = require('../dist/services/qq-bot-push.js');

test('defaultQqBotPushConfig returns safe disabled defaults', () => {
    const cfg = defaultQqBotPushConfig();
    assert.equal(cfg.channelEnabled, false);
    assert.equal(cfg.enabled, false);
    assert.equal(cfg.reloginEnabled, false);
    assert.equal(cfg.batchWindowSec, 60);
    assert.equal(cfg.dailyLimit, 800);
    assert.equal(cfg.minuteLimit, 8);
    assert.deepEqual(cfg.eventKeys, DEFAULT_QQ_BOT_EVENT_KEYS);
});

test('normalizeQqBotPushConfig filters unknown events, clamps ranges, and normalizes users', () => {
    const cfg = normalizeQqBotPushConfig({
        channelEnabled: true,
        enabled: true,
        appId: ' 12345 ',
        appSecret: ' secret ',
        openid: ' openid-1 ',
        eventKeys: ['sell_success', 'invalid_event', 'sell_success', '收获作物'],
        batchWindowSec: 9999,
        dailyLimit: 0,
        minuteLimit: 20,
        accountRoutes: { acc1: ['openid-1', 2] },
        discoveredUsers: [
            { openid: ' u1 ', nickname: ' Alice ', avatar: ' https://a.png ', lastSeenAt: 100 },
            { openid: '   ', nickname: 'Empty' },
            null,
        ],
    });
    assert.equal(cfg.channelEnabled, true);
    assert.equal(cfg.appId, '12345');
    assert.equal(cfg.appSecret, 'secret');
    assert.equal(cfg.openid, 'openid-1');
    assert.deepEqual(cfg.eventKeys, ['sell_success', '收获作物']);
    assert.equal(cfg.batchWindowSec, 60);
    assert.equal(cfg.dailyLimit, 800);
    assert.equal(cfg.minuteLimit, 20);
    assert.deepEqual(cfg.accountRoutes, { acc1: ['openid-1', '2'] });
    assert.deepEqual(cfg.discoveredUsers, [
        { openid: 'u1', nickname: 'Alice', avatar: 'https://a.png', lastSeenAt: 100 },
    ]);
});

test('decorateMessageWithIcons prefers longest match and skips non-item words', async () => {
    const map = new Map([
        ['狐狸', '/icons/fox.png'],
        ['狐狸崽', '/icons/fox-cub.png'],
        ['收获', '/icons/harvest.png'],
    ]);
    const uploaded = [];
    const missing = [];
    const result = await decorateMessageWithIcons(
        '收获了狐狸崽和狐狸',
        map,
        async (localPath) => {
            uploaded.push(localPath);
            return `https://cdn/${localPath.split('/').pop()}`;
        },
        names => missing.push(...names),
    );
    assert.equal(result, '收获了狐狸崽![狐狸崽 #20px #20px](https://cdn/fox-cub.png)和狐狸![狐狸 #20px #20px](https://cdn/fox.png)');
    assert.deepEqual(uploaded.sort(), ['/icons/fox-cub.png', '/icons/fox.png']);
    assert.deepEqual(missing, []);
});

test('decorateMessageWithIcons reports missing icons without losing message text', async () => {
    const map = new Map([['苹果', '/icons/apple.png']]);
    let missing = [];
    const result = await decorateMessageWithIcons(
        '收获苹果 x2',
        map,
        async () => '',
        (names) => { missing = names; },
    );
    assert.equal(result, '收获苹果 x2');
    assert.deepEqual(missing, ['苹果']);
});
