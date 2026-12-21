import type { ScanChannel } from './types';
import { APPSTORE2_OAUTH_APP_ID, createAppstore2LoginStrategy, refreshAppstore2Credential, refreshAppstore2TokensOnly } from '../appstore2/qr-flow';

export const appstore2Channel: ScanChannel = {
    id: 'appstore2',
    label: '应用宝2',
    description: '扫码期间保持连接，支持独立续期',
    hostAppId: APPSTORE2_OAUTH_APP_ID,
    canRefresh: true,
    login: createAppstore2LoginStrategy(),
    buildOAuth() { throw new Error('应用宝2需要独立扫码会话'); },
    exchange() { throw new Error('应用宝2需要独立授权会话'); },
    refresh: (credential, ctx) => ctx.tokenOnly
        ? refreshAppstore2TokensOnly(credential, { timeoutMs: ctx.timeoutMs })
        : refreshAppstore2Credential(credential, ctx),
};
