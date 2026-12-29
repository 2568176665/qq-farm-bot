export {};

const crypto = require('node:crypto');
const { getDataFile } = require('../config/runtime-paths');
const { readJsonFileStrict, writeJsonFileAtomic } = require('./json-db');
const { sleep } = require('../utils/utils');

function rewardLedgerPath(accountId: string): string {
    const digest = crypto.createHash('sha256').update(accountId).digest('hex');
    return getDataFile(`close-friend-rewards-${digest}.json`);
}

function openRewardLedger(options: any = {}) {
    const accountId = String(options.accountId || process.env.FARM_ACCOUNT_ID || '');
    if (!accountId) throw new Error('账号标识缺失，无法记录密友领奖状态');
    const path = options.ledgerPath || rewardLedgerPath(accountId);
    const ledger = readJsonFileStrict(path, () => ({}));
    if (!ledger || typeof ledger !== 'object' || Array.isArray(ledger)) throw new Error('密友领奖记录格式无效');
    return {
        has: (key: string) => Object.hasOwn(ledger, key),
        record(key: string) {
            ledger[key] = Date.now();
            writeJsonFileAtomic(path, ledger);
        },
    };
}

async function claimCloseFriendRewards(options: any = {}): Promise<number> {
    const ledger = openRewardLedger(options);
    const service = options.service || require('./close-friend');
    const interactions = (await service.fetchInteractions())?.interactions;
    if (!Array.isArray(interactions)) throw new Error('密友互动记录格式无效');
    let attempted = 0;
    for (const item of interactions) {
        if (attempted >= 12 || (options.canContinue && !options.canContinue())) break;
        const gid = String(item?.gid || '');
        const time = Number(item?.createdAt);
        if (!/^[1-9]\d*$/.test(gid) || Number(item?.eventType) !== 1 || !Number.isSafeInteger(time) || time <= 0) continue;
        const key = `${gid}:1:${time}`;
        if (ledger.has(key)) continue;
        // Record before sending: an uncertain response must not cause a duplicate request after restart.
        ledger.record(key);
        attempted++;
        try {
            await service.claimCloseFriendReward(gid, 1);
        } catch (error) {
            options.onError?.(error, gid);
            break;
        }
        if (attempted < 12) await (options.sleep || sleep)(800);
    }
    return attempted;
}

module.exports = { claimCloseFriendRewards, openRewardLedger };
