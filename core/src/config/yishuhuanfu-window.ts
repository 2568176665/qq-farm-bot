// 以薯换福活动窗口（活动组 2026111707 / 主活动 2026111708）。
// 活动已于 2026-12-10 结束，自动化（领种子 / 比价卖薯 / 提成）按上游做法下线，
// 只保留手工活动页与路由；这里仅提供目录与快照判定用的窗口常量。
export const YISHU_START_MS = 1795564800000;
export const YISHU_END_MS = 1796860800000;
export const YISHU_UPDATED_AT_SEC = Date.parse('2026-11-26T00:00:00+08:00') / 1000;

export function isYishuWindowOpen(nowMs = Date.now()): boolean {
    return nowMs >= YISHU_START_MS && nowMs < YISHU_END_MS;
}
