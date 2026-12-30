export {};
/**
 * 每日分享礼包
 */

const { sendMsgAsync, getDailyShareInfo } = require('../utils/network');
const { types } = require('../utils/proto');
const { log, getSystemDateKey } = require('../utils/utils');

const DAILY_KEY: string = 'daily_share';
const CHECK_COOLDOWN_MS: number = 10 * 60 * 1000;
// 1.19 抓包实测每日分享链路：CheckCanShare(空请求) → ReportShare{field_1:204, field_4:3007}
// → ClaimShareReward{share_id:204}。旧值 1/42 与抓包不符（且旧 proto 把 share_id 错定义为 bool）。
const DAILY_SHARE_ID: number = 204;
const DAILY_SHARE_SCENE: number = 3007;

type ShareCheckStatus = 'unchecked' | 'entry_available' | 'entry_unavailable' | 'already_claimed' | 'check_failed';

let checkedDateKey: string = '';
const { dailyClaimState } = require('./daily-claim-state');
let claimed: { done: boolean } | undefined;
let lastCheckAt: number = 0;
let lastClaimAt: number = 0;
let checkStatus: ShareCheckStatus = 'unchecked';
let canShare: boolean | null = null;

function isCheckedToday(): boolean {
    return checkedDateKey === getSystemDateKey();
}

function isAlreadyClaimedError(error: any): boolean {
    return Number(error?.code) === 1009001 || /\bcode=1009001\b/.test(String(error?.message || error || ''));
}

async function checkCanShare(): Promise<any> {
    const body: Uint8Array = types.CheckCanShareRequest.encode(types.CheckCanShareRequest.create({})).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.sharepb.ShareService', 'CheckCanShare', body);
    return types.CheckCanShareReply.decode(replyBody);
}

async function getInviteInfo(): Promise<any> {
    const body: Uint8Array = types.GetInviteInfoRequest.encode(types.GetInviteInfoRequest.create({})).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.sharepb.ShareService', 'GetInviteInfo', body);
    return types.GetInviteInfoReply.decode(replyBody);
}

async function reportShare(): Promise<any> {
    const body: Uint8Array = types.ReportShareRequest.encode(types.ReportShareRequest.create({
        field_1: DAILY_SHARE_ID,
        field_4: DAILY_SHARE_SCENE,
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.sharepb.ShareService', 'ReportShare', body);
    return types.ReportShareReply.decode(replyBody);
}

async function claimShareReward(shareId: number = DAILY_SHARE_ID): Promise<any> {
    const body: Uint8Array = types.ClaimShareRewardRequest.encode(types.ClaimShareRewardRequest.create({
        share_id: Number(shareId) || DAILY_SHARE_ID,
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.sharepb.ShareService', 'ClaimShareReward', body);
    return types.ClaimShareRewardReply.decode(replyBody);
}

async function reportActivityShare(source: number, scene: number): Promise<any> {
    const body: Uint8Array = types.ReportShareRequest.encode(types.ReportShareRequest.create({
        field_1: source,
        field_4: scene,
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.sharepb.ShareService', 'ReportShare', body);
    return types.ReportShareReply.decode(replyBody);
}

async function checkDailyShareStatus(force: boolean = false): Promise<boolean> {
    const now: number = Date.now();
    claimed ??= dailyClaimState('share');
    if (!claimed.done && getDailyShareInfo(DAILY_SHARE_ID).claimed) claimed.done = true;
    if (claimed.done) {
        checkedDateKey = getSystemDateKey();
        checkStatus = 'already_claimed';
        return false;
    }
    if (!force && now - lastCheckAt < CHECK_COOLDOWN_MS) return false;
    lastCheckAt = now;
    try {
        const reply: any = await checkCanShare();
        canShare = !!(reply && reply.can_share);
        checkStatus = canShare ? 'entry_available' : 'entry_unavailable';
        checkedDateKey = getSystemDateKey();
        if (!canShare) {
            log('分享', '分享入口暂不可用', {
                module: 'task',
                event: DAILY_KEY,
                result: 'checked',
                canShare,
            });
            return true;
        }

        await reportShare();
        const claimReply: any = await claimShareReward();
        const items: any[] = Array.isArray(claimReply?.items) ? claimReply.items : [];
        claimed.done = true;
        lastClaimAt = Date.now();
        log('分享', `分享礼包领取成功${items.length > 0 ? `，获得 ${items.length} 种物品` : ''}`, {
            module: 'task',
            event: DAILY_KEY,
            result: 'ok',
            canShare,
            items,
        });
        return true;
    } catch (e: any) {
        if (isAlreadyClaimedError(e)) {
            claimed.done = true;
            checkedDateKey = getSystemDateKey();
            lastClaimAt = Date.now();
            checkStatus = 'already_claimed';
            log('分享', '分享礼包今日已领取', {
                module: 'task',
                event: DAILY_KEY,
                result: 'already_claimed',
            });
            return true;
        }
        canShare = null;
        checkStatus = 'check_failed';
        log('分享', `状态检查失败: ${e.message}`, {
            module: 'task',
            event: DAILY_KEY,
            result: 'error',
        });
        return false;
    }
}

module.exports = {
    isAlreadyClaimedError,
    checkCanShare,
    checkDailyShareStatus,
    reportActivityShare,
    getInviteInfo,
    getShareDailyState: () => ({
        key: DAILY_KEY,
        mode: 'auto_claim',
        checkedToday: isCheckedToday(),
        checkStatus,
        canShare,
        doneToday: claimed?.done === true,
        lastCheckAt,
        lastClaimAt,
    }),
};
