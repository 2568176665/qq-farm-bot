import type { Application, Request, Response } from 'express';
import type { AdminContext } from './context';
export {};

const { getAccId, handleApiError } = require('./middleware');
const ACTIONS = new Set(['post', 'reply', 'like', 'delete', 'pin']);

function mountMsgBoardRoutes(app: Application, ctx: AdminContext): void {
    app.get('/api/msgboard', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        try {
            const data = await ctx.provider.getMsgBoardSnapshot(id, {
                ownerGid: req.query.ownerGid || undefined,
                page: Number(req.query.page) || 1,
                pageSize: Number(req.query.pageSize) || 50,
            });
            return res.json({ ok: true, data });
        }
        catch (error: any) {
            return handleApiError(res, error);
        }
    });

    app.post('/api/msgboard/:action', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        const action = String(req.params.action || '');
        if (!ACTIONS.has(action)) return res.status(400).json({ ok: false, error: '未知的留言板操作' });
        try {
            const data = await ctx.provider.operateMsgBoard(id, action, req.body || {});
            return res.json({ ok: true, data });
        }
        catch (error: any) {
            return handleApiError(res, error);
        }
    });
}

module.exports = { mountMsgBoardRoutes };
