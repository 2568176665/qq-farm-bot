const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const test = require('node:test');

let pushResponse;
const pushooPath = require.resolve('pushoo');
require.cache[pushooPath] = { id: pushooPath, filename: pushooPath, loaded: true, exports: { default: async () => pushResponse } };
const {
    buildDingTalkWebhook,
    createDingTalkSign,
    sendPushooMessage,
} = require('../dist/services/push');

test('buildDingTalkWebhook converts a legacy access token to an official webhook', () => {
    const url = new URL(buildDingTalkWebhook('', 'legacy-token'));

    assert.equal(url.origin, 'https://oapi.dingtalk.com');
    assert.equal(url.pathname, '/robot/send');
    assert.equal(url.searchParams.get('access_token'), 'legacy-token');
});

test('buildDingTalkWebhook keeps a complete webhook address', () => {
    const endpoint = 'https://oapi.dingtalk.com/robot/send?access_token=complete-token';

    assert.equal(buildDingTalkWebhook(endpoint, ''), endpoint);
});

test('buildDingTalkWebhook appends the documented timestamp and signature', () => {
    const endpoint = 'https://oapi.dingtalk.com/robot/send?access_token=signed-token';
    const secret = 'SEC-test-secret';
    const timestamp = 1_700_000_000_000;
    const expectedSign = crypto
        .createHmac('sha256', secret)
        .update(`${timestamp}\n${secret}`, 'utf8')
        .digest('base64');
    const url = new URL(buildDingTalkWebhook(endpoint, '', secret, timestamp));

    assert.equal(createDingTalkSign(secret, timestamp), expectedSign);
    assert.equal(url.searchParams.get('timestamp'), String(timestamp));
    assert.equal(url.searchParams.get('sign'), expectedSign);
});

test('buildDingTalkWebhook rejects non-DingTalk endpoints', () => {
    assert.throws(
        () => buildDingTalkWebhook('https://example.com/robot/send?access_token=test', ''),
        /钉钉 Webhook 地址格式无效/,
    );
});

test('notification result rejects failure status and accepts Bark success', async () => {
    for (const [response, expected] of [
        [{ status: 500 }, false],
        [{ status: 'FAILED', code: 200 }, false],
        [{ code: 200 }, true],
        [{ code: 200, error: { message: 'failed' } }, false],
    ]) {
        pushResponse = response;
        const result = await sendPushooMessage({ channel: 'bark', token: 'test', title: 'test', content: 'test' });
        assert.equal(result.ok, expected);
    }
});

test('Qmsg 使用 v3 表单并以 success 为准', async t => {
    t.mock.method(require('axios').default, 'post', async (url, body) => {
        assert.equal(url, 'https://qmsg.zendee.cn/v3/send/key');
        assert.equal(body.get('msg'), '标题\n正文');
        return { data: { code: 0, success: false } };
    });
    assert.equal((await sendPushooMessage({ channel: 'qmsg', token: 'key', title: '标题', content: '正文' })).ok, false);
});
