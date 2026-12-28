export {};

/**
 * 对齐官方客户端 KickoutReason 枚举（98 版 game.js）：
 * 0 None / 1 Elsewhere / 2 NotOnline / 3 ServerShutdown / 4 Stopping /
 * 5 InternalTestShutdown / 6 ServerFull / 7 RegisterLimit / 8 NotEarlyBird /
 * 9 Ban / 10 ClientVersionTooLow / 11 AccountApplyDelete
 */
const KICKOUT_REASON_LABELS: Record<number, string> = {
    0: '无',
    1: '账号已在其他地方登录',
    2: '账号已离线',
    3: '服务器已关闭',
    4: '服务器维护中，请稍后再试',
    5: '内部测试已结束',
    6: '当前人气爆棚，服务器已达人数上限，请稍后再试',
    7: '注册人数已达上限',
    8: '未达到抢先体验资格',
    9: '账号被封禁',
    10: '客户端版本过低，请升级',
    11: '账号已申请注销',
};

function kickoutReasonLabel(reasonCode: number): string {
    return KICKOUT_REASON_LABELS[Number(reasonCode)] || '未知';
}

function describeKickoutReason(reasonCode: number, reasonMessage?: string): string {
    const message = String(reasonMessage || '').trim();
    if (message && message !== '未知') return message;
    return kickoutReasonLabel(reasonCode);
}

/** 3/4/5 属于服务器侧停服/维护，不是账号异常或异地登录 */
function isServerMaintenanceKick(reasonCode: number): boolean {
    return [3, 4, 5].includes(Number(reasonCode));
}

const MAINTENANCE_RECONNECT_DELAY_MS = 5 * 60_000;
const MAINTENANCE_RECONNECT_MAX_DELAY_MS = 15 * 60_000;
const MAINTENANCE_RECONNECT_MAX_ATTEMPTS = 12;

/** 维护窗口重连退避：第 1 次 5 分钟、第 2 次 10 分钟、第 3 次起 15 分钟封顶（attempt 为 1 起始）。 */
function maintenanceReconnectDelayMs(attempt: number): number {
    const index = Math.max(0, (Number(attempt) || 1) - 1);
    return Math.min(MAINTENANCE_RECONNECT_MAX_DELAY_MS, MAINTENANCE_RECONNECT_DELAY_MS * 2 ** index);
}

/**
 * 维护期 ManualAuth 常见 `code=0 message=`（无业务错误码、无文案）：属于临时拒绝，
 * 不能当成票据作废去滚 OAuth token 或清登录缓冲。
 */
function isMaintenanceManualAuthReject(message: unknown): boolean {
    const text = String(message || '');
    return /ManualAuth rejected/i.test(text) && /code=0\b/i.test(text) && /message=\s*(?:;|$)/i.test(text);
}

module.exports = {
    KICKOUT_REASON_LABELS,
    kickoutReasonLabel,
    describeKickoutReason,
    isServerMaintenanceKick,
    MAINTENANCE_RECONNECT_DELAY_MS,
    MAINTENANCE_RECONNECT_MAX_DELAY_MS,
    MAINTENANCE_RECONNECT_MAX_ATTEMPTS,
    maintenanceReconnectDelayMs,
    isMaintenanceManualAuthReject,
};
