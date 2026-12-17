import type { Request } from 'express';
import type { ActivityRouteContext } from './types';

/**
 * 故友重逢（2026111801）：可邀请/已回归好友名单与召回奖励、回归礼包领取。
 */
export function mountFriendRecallRoutes({ app, ctx, withAccount }: ActivityRouteContext): void {
    app.get('/api/activity-center/friend-recall', withAccount((accountId: string, req: Request) => (
        ctx.provider.getFriendRecallActivity(accountId, req.query?.activityId)
    )));
    app.post('/api/activity-center/friend-recall/operate', withAccount((accountId: string, req: Request) => {
        const action = req.body?.action;
        if (action !== 'claimRecallReward' && action !== 'claimReturnGift') {
            throw Object.assign(new Error('请选择有效的故友重逢奖励'), { code: 'FR_INVALID_ACTION' });
        }
        return ctx.provider.operateFriendRecallActivity(accountId, action, req.body?.activityId);
    }));
}
