export {};

const { createHash } = require('node:crypto');
const { getDataFile } = require('../config/runtime-paths');
const { readJsonFile, writeJsonFileAtomic } = require('./json-db');
const { getSystemDateKey, logWarn } = require('../utils/utils');

function dailyClaimState(reward: 'share' | 'travel-initial') {
    const account = process.env.FARM_ACCOUNT_ID;
    const path = account && getDataFile(`claimed-${reward}-${createHash('sha256').update(account).digest('hex')}.json`);
    let date = path ? readJsonFile(path)?.date : '';
    return {
        get done() { return date === getSystemDateKey(); },
        set done(value: boolean) {
            if (!value || date === getSystemDateKey()) return;
            date = getSystemDateKey();
            if (!path) return;
            try {
                writeJsonFileAtomic(path, { date });
            } catch (error: any) {
                logWarn('领奖', `${reward} 领取状态保存失败: ${error.message}`);
            }
        },
    };
}

module.exports = { dailyClaimState };
