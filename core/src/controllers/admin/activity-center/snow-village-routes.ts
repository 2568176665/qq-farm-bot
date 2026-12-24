import type { Request } from 'express';
import type { ActivityRouteContext } from './types';

/**
 * 雪乡围炉（只读）：读取活动头、说明、子活动时间表与尚未定义的服务端字段摘要。
 * 操作协议尚未抓包确认，不提供写接口。
 */
export function mountSnowVillageRoutes({ app, ctx, withAccount }: ActivityRouteContext): void {
    app.get('/api/activity-center/snow-village', withAccount((accountId: string, req: Request) => (
        ctx.provider.getSnowVillageActivity(accountId, req.query?.activityId)
    )));
}
