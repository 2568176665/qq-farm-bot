const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { handleApiError } = require('../dist/controllers/admin/middleware');

function createRes() {
    const out = { statusCode: 200, body: null };
    return {
        out,
        status(code) { out.statusCode = code; return this; },
        json(payload) { out.body = payload; return this; },
    };
}

test('handleApiError 保留字符串 code 与 outcomeUnknown 标记', () => {
    const res = createRes();
    const err = Object.assign(new Error('操作结果未知'), { code: 'PENDING_CONFIRMATION', outcomeUnknown: true });
    handleApiError(res, err);
    assert.equal(res.out.body.ok, false);
    assert.equal(res.out.body.code, 'PENDING_CONFIRMATION');
    assert.equal(res.out.body.outcomeUnknown, true);
});

test('handleApiError 对数字协议错误码同时返回 code 与 errorCode', () => {
    const res = createRes();
    const err = Object.assign(new Error('网络繁忙'), { code: 1000032 });
    handleApiError(res, err);
    assert.equal(res.out.body.code, 1000032);
    assert.equal(res.out.body.errorCode, 1000032);
});

test('worker / worker-manager 透传 outcomeUnknown，acknowledge 不再走 inScene', () => {
    const workerSrc = fs.readFileSync(path.join(__dirname, '../src/core/worker.ts'), 'utf8');
    const managerSrc = fs.readFileSync(path.join(__dirname, '../src/runtime/worker-manager.ts'), 'utf8');
    const actionsSrc = fs.readFileSync(path.join(__dirname, '../src/services/ranch/actions.ts'), 'utf8');
    assert.match(workerSrc, /outcomeUnknown\s*\?\s*\{\s*outcomeUnknown:\s*true\s*\}/);
    assert.match(managerSrc, /if\s*\(payload\.outcomeUnknown\s*===\s*true\)\s*error\.outcomeUnknown\s*=\s*true/);
    assert.match(actionsSrc, /if\s*\(action\s*===\s*'acknowledge'\)\s*\{/);
    assert.doesNotMatch(actionsSrc, /if\s*\(action\s*===\s*'acknowledge'\)\s*return\s+inScene/);
});
