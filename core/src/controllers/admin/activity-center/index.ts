import type { Application } from 'express';
import type { AdminContext } from '../context';
import { mountCharityActivityRoutes } from './charity-routes';
import { createActivityRouteContext } from './context';
import { mountActivityOverviewRoutes } from './overview-routes';
import { mountQingMeiActivityRoutes } from './qingmei-routes';
import { mountQixiActivityRoutes } from './qixi-routes';
import { mountStellarActivityRoutes } from './stellar-routes';
import { mountWeatherActivityRoutes } from './weather-routes';
import { mountPetDiaryRoutes } from './pet-diary-routes';
import { mountTravelActivityRoutes } from './travel-routes';
import { mountYishuHuanfuActivityRoutes } from './yishuhuanfu-routes';
import { mountFriendRecallRoutes } from './friend-recall-routes';
import { mountSnowVillageRoutes } from './snow-village-routes';

function mountActivityCenterRoutes(app: Application, ctx: AdminContext): void {
    const routes = createActivityRouteContext(app, ctx);
    mountActivityOverviewRoutes(routes);
    mountStellarActivityRoutes(routes);
    mountQingMeiActivityRoutes(routes);
    routes.mountGet('/api/activity-center/invite-gifts', 'getInviteGifts');
    app.post('/api/activity-center/invite-gifts/exchange', routes.withAccount((accountId, req) =>
        ctx.provider.exchangeInviteGift(accountId, req.body?.kind, req.body?.goodsId, req.body?.expected)));
    mountQixiActivityRoutes(routes);
    mountCharityActivityRoutes(routes);
    mountWeatherActivityRoutes(routes);
    mountPetDiaryRoutes(routes);
    mountTravelActivityRoutes(routes);
    mountYishuHuanfuActivityRoutes(routes);
    mountFriendRecallRoutes(routes);
    mountSnowVillageRoutes(routes);
}

module.exports = { mountActivityCenterRoutes };
