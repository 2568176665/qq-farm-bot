import type { Application, Request, Response } from 'express';
import type { AdminContext } from './context';
export {};

/**
 * 餐厅玩法（1.19 新玩法）路由。
 * 只读接口直接透传；写操作也走同一 provider（worker 内对写方法自动排进自动化互斥队列）。
 * 完整协议与风险说明见 docs/restaurant-protocols.md。
 */

const { getAccId, handleApiError } = require('./middleware');

function mountRestaurantRoutes(app: Application, ctx: AdminContext): void {
    const withGet = (path: string, handler: (provider: any, id: string, req: Request) => Promise<any>) => {
        app.get(path, async (req: Request, res: Response) => {
            const id = getAccId(ctx, req);
            if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
            try {
                const data = await handler(ctx.provider, id, req);
                return res.json({ ok: true, data });
            } catch (error: any) {
                return handleApiError(res, error);
            }
        });
    };

    const withPost = (path: string, handler: (provider: any, id: string, body: any, req: Request) => Promise<any>) => {
        app.post(path, async (req: Request, res: Response) => {
            const id = getAccId(ctx, req);
            if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
            try {
                const data = await handler(ctx.provider, id, req.body || {}, req);
                return res.json({ ok: true, data });
            } catch (error: any) {
                return handleApiError(res, error);
            }
        });
    };

    withGet('/api/restaurant/overview', (provider, id) => provider.getRestaurantOverview(id));
    withGet('/api/restaurant/dish-catalog', (provider, id) => provider.getRestaurantDishCatalog(id));
    withGet('/api/restaurant/activity', (provider, id) => provider.getRestaurantActivitySnapshot(id));
    withGet('/api/restaurant/recipes', (provider, id) => provider.getRestaurantRecipes(id));
    withGet('/api/restaurant/staff', (provider, id) => provider.getRestaurantEmployOverview(id));
    withGet('/api/restaurant/staff/candidates', (provider, id) => provider.getRestaurantStaffCandidates(id));
    withGet('/api/restaurant/study', (provider, id) => provider.getRestaurantStudy(id));
    withGet('/api/restaurant/study/courses', (provider, id, req) => provider.getRestaurantStudyCourses(id, req.query.gid));
    withGet('/api/restaurant/build', (provider, id) => provider.getRestaurantBuild(id));
    withGet('/api/restaurant/tasks', (provider, id) => provider.getRestaurantTasks(id));
    withGet('/api/restaurant/mall', (provider, id, req) => provider.getRestaurantMall(id, Number(req.query.slot)));
    withPost('/api/restaurant/tasks/claim', (provider, id, body) => provider.claimRestaurantTask(id, body.id));
    withPost('/api/restaurant/mall/buy', (provider, id, body) => provider.buyRestaurantGoods(id, body));
    withGet('/api/restaurant/visitor/:gid', (provider, id, req) => (
        provider.getRestaurantVisitorView(id, req.params.gid, Number(req.query.sourceFlag) || 0)
    ));

    withPost('/api/restaurant/create', (provider, id, body) => (
        provider.createRestaurant(id, body.name, body.cuisineId, body.templateId)
    ));
    withPost('/api/restaurant/cycle', (provider, id, body) => provider.runRestaurantCycle(id, body));
    withPost('/api/restaurant/restock', (provider, id, body) => provider.restockRestaurantDish(id, body));
    withPost('/api/restaurant/orders/settle', (provider, id, body) => (
        provider.settleRestaurantOrders(id, body.orderIds ?? body.orderId)
    ));
    withPost('/api/restaurant/orders/create', (provider, id, body) => (
        provider.createRestaurantOrder(id, body.tableInstanceId, body.countParam)
    ));
    withPost('/api/restaurant/recipe/replace', (provider, id, body) => (
        provider.replaceRestaurantDish(id, body.slotId, body.recipeId)
    ));
    withPost('/api/restaurant/recipe/research', (provider, id, body) => (
        provider.researchRestaurantRecipe(id, body.recipeId)
    ));
    withPost('/api/restaurant/recipe/trial', (provider, id, body) => (
        provider.trialRestaurantRecipe(id, body.recipeId, body.materialIds)
    ));
    withPost('/api/restaurant/activity/open-task/claim', (provider, id, body) => (
        provider.claimRestaurantOpenTasks(id, body.taskId || 0)
    ));
    withPost('/api/restaurant/activity/boom-tier/claim', (provider, id) => provider.claimRestaurantBoomTiers(id));
    withPost('/api/restaurant/activity/reunion/query', (provider, id) => provider.queryRestaurantReunion(id));
    withPost('/api/restaurant/trash/clean', (provider, id, body) => provider.cleanRestaurantTrash(id, body.hostGid || 0));
    withPost('/api/restaurant/visit-friend', (provider, id, body) => (
        provider.visitFriendRestaurant(id, body.hostGid, body.options || {})
    ));
    withPost('/api/restaurant/furniture/place', (provider, id, body) => provider.placeRestaurantFurniture(id, body));
    withPost('/api/restaurant/staff/hire', (provider, id, body) => provider.hireRestaurantStaff(id, body));
    withPost('/api/restaurant/study/dispatch', (provider, id, body) => provider.dispatchRestaurantStudy(id, body));
    withPost('/api/restaurant/item/use', (provider, id, body) => provider.useRestaurantItem(id, body));
    // 以下端点参考社区实现（yinyouzhu/7hgyk）补充
    withPost('/api/restaurant/activity/open-task/milestones', (provider, id, body) => provider.claimRestaurantOpenMilestones(id, body.tierId || 0));
    withPost('/api/restaurant/activity/reunion/invite-claim', (provider, id, body) => provider.claimRestaurantReunionInvite(id, body.tierIds || []));
    withPost('/api/restaurant/research/step', (provider, id, body) => provider.runRestaurantResearchStep(id, body));
    withPost('/api/restaurant/dish/auto-replace', (provider, id) => provider.autoReplaceRestaurantDishes(id));
    withPost('/api/restaurant/takeout/use', (provider, id, body) => provider.autoUseRestaurantTakeout(id, body.maxCount));
    withPost('/api/restaurant/study/maintain', (provider, id) => provider.runRestaurantStudyMaintenance(id));
    withPost('/api/restaurant/friend/mooch', (provider, id, body) => provider.moochFriendRestaurant(id, body.hostGid));
    withPost('/api/restaurant/staff/claim-wage', (provider, id, body) => provider.claimRestaurantStaffWage(id, body.employmentIds || []));
}

module.exports = { mountRestaurantRoutes };
