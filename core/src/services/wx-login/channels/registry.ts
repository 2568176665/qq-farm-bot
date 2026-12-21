import { appstore2Channel } from './appstore2';
export {};

import { appstoreChannel } from './appstore';
import { gameassistChannel } from './gameassist';
import { ldplayerChannel } from './ldplayer';
import { pcmgrChannel } from './pcmgr';
import { qbbrowserChannel } from './qbbrowser';
import { channelHealth } from '../channel-health';
import type { ChannelId, ScanChannel } from './types';

/**
 * 渠道注册表 —— 接入新渠道的唯一改动点。
 *
 * 步骤：
 *   1. 在 channels/ 下新增实现 ScanChannel 的文件（见 types.ts 的契约）；
 *   2. 在 CHANNELS 里注册，并按想展示的顺序加进 CHANNEL_ORDER；
 *   3. 若渠道尚未开放或已失效，加进 UNAVAILABLE（下拉置灰 + 接口拒绝创建任务）。
 * service / 路由 / 前端列表都从这里读，不需要改动。
 */
const CHANNELS: Record<ChannelId, ScanChannel> = {
    gameassist: gameassistChannel,
    ldplayer: ldplayerChannel,
    appstore: appstoreChannel,
    appstore2: appstore2Channel,
    pcmgr: pcmgrChannel,
    qbbrowser: qbbrowserChannel,
};

/** 兜底默认渠道：全部渠道都被停用时才会用到，取优先级最高的电脑管家。 */
const DEFAULT_CHANNEL: ChannelId = 'pcmgr';

/**
 * 优先级与下拉顺序：电脑管家 → QQ 浏览器 → 雷电模拟器 → 应用宝 → 腾讯手游助手 → 应用宝2。
 * 微信扫码弹窗按这个顺序展示，默认渠道与出码/确认失败时的自动回退都取顺序里第一个健康渠道；
 * 应用宝与腾讯手游助手的授权入口不稳（易 403/-107），放到最后，仅在前三个都不可用时才用。
 */
const CHANNEL_ORDER: ChannelId[] = ['pcmgr', 'qbbrowser', 'ldplayer', 'appstore', 'gameassist', 'appstore2'];

/**
 * 临时停用的渠道。应用宝扫码链路（guid 注册 + UA/Referer/state 校验）已修复，
 * 实测通过后保持此列表为空；后续若某渠道再次失效，把 id 加回即可置灰。
 */
const UNAVAILABLE: ChannelId[] = [];

export interface ChannelSummary {
    id: ChannelId;
    label: string;
    description: string;
    can_refresh: boolean;
    host_app_id: string;
    available: boolean;
    /** 近期是否被微信授权网关拒绝（冷却期内的渠道会被默认选择与自动回退跳过）。 */
    healthy: boolean;
    unhealthy_reason: string;
    retry_at: number;
}

function isChannelId(value: unknown): value is ChannelId {
    return typeof value === 'string' && Object.prototype.hasOwnProperty.call(CHANNELS, value);
}

/** 静态可用（未停用）且未处于渠道拒绝冷却期的渠道。 */
function selectableHealthy(channelId: string, now = Date.now()): boolean {
    if (!isChannelId(channelId) || UNAVAILABLE.includes(channelId)) return false;
    return channelHealth(channelId, now).healthy;
}

/** 自动回退用：按展示顺序取第一个可用且健康的渠道，排除已尝试/已失败的渠道。 */
export function nextHealthyChannel(exclude: Array<ChannelId | string> = []): ChannelId | undefined {
    const excluded = new Set(exclude.map(item => String(item)));
    const now = Date.now();
    for (const id of CHANNEL_ORDER) {
        if (excluded.has(id)) continue;
        if (selectableHealthy(id, now)) return id;
    }
    return undefined;
}

/** 取渠道实现。显式传入优先，其次健康检查后的默认渠道。 */
export function getChannel(channelId?: unknown): ScanChannel {
    if (isChannelId(channelId)) return CHANNELS[channelId];
    return CHANNELS[defaultChannel()];
}

/** 按展示顺序列出渠道；available=false 为静态停用，healthy=false 为近期被微信拒绝。 */
export function listChannels(): ChannelSummary[] {
    const now = Date.now();
    return CHANNEL_ORDER.map((id) => {
        const channel = CHANNELS[id];
        const health = channelHealth(id, now);
        return {
            id,
            label: channel.label,
            description: channel.description,
            can_refresh: channel.canRefresh,
            host_app_id: channel.hostAppId,
            available: !UNAVAILABLE.includes(id),
            healthy: health.healthy,
            unhealthy_reason: health.reason,
            retry_at: health.retryAt,
        };
    });
}

/** 渠道是否仍可用于真实取码。路由与任务创建都以此为准，避免绕过前端直接调用失效渠道。 */
export function isChannelAvailable(channelId: unknown): boolean {
    return isChannelId(channelId) && !UNAVAILABLE.includes(channelId);
}

export function defaultChannel(): ChannelId {
    const configured = String(process.env.WX_SCAN_CHANNEL || '').trim().toLowerCase();
    const healthy = nextHealthyChannel();
    if (isChannelId(configured) && selectableHealthy(configured)) return configured;
    if (healthy) return healthy;
    // 全部渠道都在冷却期时仍然给一个静态可用的默认值，用户仍可手动尝试。
    if (isChannelId(configured) && !UNAVAILABLE.includes(configured)) return configured;
    return CHANNEL_ORDER.find(id => !UNAVAILABLE.includes(id)) || DEFAULT_CHANNEL;
}

export { CHANNELS };
