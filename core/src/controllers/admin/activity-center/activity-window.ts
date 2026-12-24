import type { Request, Response } from 'express';
import { YISHU_END_MS, YISHU_START_MS } from '../../../config/yishuhuanfu-window';
import { cacheActivityDirectory, getCachedActivityDirectory, isDirectoryActivityOpen } from '../../../services/activity-directory-cache';

const seasonRoutes = new Set(['season', 'stellar', 'shop', 'pass', 'constellation']);
const directoryRoutes = new Set(['activities', 'ranch-activities', 'snapshot', 'solar-terms']);
const timeLimitedRoutes: Record<string, string> = {
    qingmei: 'qingmei',
    qixi: 'qixi',
    'charity-red-flower': 'charity',
    weather: 'weather',
    'pet-diary': 'pet',
    travel: 'travel',
    'friend-recall': 'friend-recall',
    'snow-village': 'snow-village',
};

export async function allowActivityRequest(
    req: Request,
    res: Response,
    loadDirectory: (space: 'farm' | 'ranch') => Promise<any>,
): Promise<boolean> {
    const match = /^\/api\/(activity-center|activities)\/([^/]+)(?:\/([^/]+))?/.exec(req.path);
    if (!match) return true;
    const [, , route, id] = match;
    if (directoryRoutes.has(route)) return true;

    const space: 'farm' | 'ranch' = route === 'muge' ? 'ranch' : 'farm';
    const gameplay = seasonRoutes.has(route) ? 'stellar' : timeLimitedRoutes[route];
    if (!gameplay && route !== 'yishuhuanfu') return true;

    let directory = getCachedActivityDirectory(space);
    if (!directory && route !== 'yishuhuanfu') {
        const snapshot = await loadDirectory(space);
        cacheActivityDirectory(space, snapshot);
        directory = { activities: snapshot?.activities || [], scannedAt: Date.now(), serverTime: snapshot?.serverTime };
    }
    const serverTime = Number(directory?.serverTime) || 0;
    const now = serverTime && directory
        ? serverTime + Math.max(0, Date.now() - directory.scannedAt) / 1000
        : Date.now() / 1000;

    let active = false;
    if (route === 'yishuhuanfu') {
        // 已结束活动仅保留只读页面查看，写入操作严格受活动窗口约束。
        if (req.method === 'GET') return true;
        active = (YISHU_START_MS / 1000) <= now && now < (YISHU_END_MS / 1000);
    } else {
        active = (directory?.activities || []).some((entry: any) => {
            const matches = entry.gameplayKey === gameplay
                || (Array.isArray(entry.gameplayKeys) && entry.gameplayKeys.includes(gameplay))
                || (gameplay === 'travel' && entry.name === '川蜀纪行')
                || (gameplay === 'friend-recall' && (entry.name === '故友重逢' || entry.activityIds?.includes('2026111801')));
            return matches && isDirectoryActivityOpen(entry, now);
        });
    }
    if (active) return true;
    res.status(409).json({ ok: false, error: '活动未开放、已结束或开放时间未确认，请先刷新活动目录', errorCode: 'ACTIVITY_INACTIVE' });
    return false;
}
