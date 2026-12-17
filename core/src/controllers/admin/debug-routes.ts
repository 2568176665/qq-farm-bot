import type { Application, Request, Response } from 'express';
import type { AdminContext } from './context';
export {};

const { getAccId, handleApiError } = require('./middleware');
const { sendRawProto, isDebugProtoEnabled, getSwitchFile } = require('../../services/debug-proto');

function mountDebugRoutes(app: Application, ctx: AdminContext): void {
    app.get('/api/debug/proto', (_req: Request, res: Response) => {
        return res.json({
            ok: true,
            data: {
                enabled: isDebugProtoEnabled(),
                switchFile: getSwitchFile(),
                hint: '创建该文件开启；用完请立即删除。账号需已登录在线。',
            },
        });
    });

    app.post('/api/debug/proto', async (req: Request, res: Response) => {
        const accId = getAccId(ctx, req);
        if (!accId) {
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        }
        if (!isDebugProtoEnabled()) {
            return res.status(403).json({
                ok: false,
                error: '调试协议接口未开启（需在数据目录创建 debug_proto.on）',
                errorCode: 'DEBUG_PROTO_DISABLED',
            });
        }
        try {
            const { service, method, payloadHex, timeoutMs } = req.body || {};
            // 多账号架构下游戏连接挂在 worker 线程；优先经 worker rawProto 转发，不可用再回退。
            let data: any;
            try {
                data = await (ctx.provider as any).rawProto(
                    accId, service, method, payloadHex || '', timeoutMs || 25000,
                );
            } catch {
                data = await sendRawProto({ service, method, payloadHex, timeoutMs });
            }
            return res.json({ ok: true, data });
        } catch (e: any) {
            return handleApiError(res, e);
        }
    });
}

module.exports = { mountDebugRoutes };
