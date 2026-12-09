export {};

const { rpc, inScene } = require('./transport');
const { quantity, itemDto, signature, error } = require('./model');
const reservations = require('./operation-state');
const GOODS_ID = '2001';
let cached: any = null;
const dateKey = () => require('./daily-share').getState().dateKey;

async function read(): Promise<any> {
    const reply = await rpc('canShop', { slot_type: 6, is_manual_open: true, global_scene_id: 2 });
    const goods = Array.isArray(reply.goods_list) ? reply.goods_list : [];
    const matches = goods.filter((entry: any) => entry?.is_free && entry.price && BigInt(quantity(entry.price.count)) === 0n
            && entry.purchase_limit?.limit_type === 1 && BigInt(quantity(entry.purchase_limit.limit_count)) > 0n
            && !entry.ad_only && !entry.share?.share_only
            && (entry.reward_items || []).some((item: any) => quantity(item.id) === '80021'));
    const good = goods.find((entry: any) => quantity(entry.goods_id) === GOODS_ID)
        || (matches.length === 1 ? matches[0] : null);
    const limit = good?.purchase_limit;
    const limitCount = BigInt(quantity(limit?.limit_count));
    const boughtCount = BigInt(quantity(limit?.bought_count));
    const claimed = !!limit && limit.limit_type === 1 && limitCount > 0n && boughtCount >= limitCount;
    const available = !!good && good.is_free && !!good.price && BigInt(quantity(good.price.count)) === 0n
        && limit?.limit_type === 1 && limitCount > 0n
        && good.is_available && !good.is_owned && !good.ad_only && !good.share?.share_only && good.reward_items.length > 0;
    cached = { dateKey: dateKey(), claimed, available: available && !claimed, hasGift: !!good, goodsId: good ? quantity(good.goods_id) : '', limitCount: String(limitCount), boughtCount: String(boughtCount), rewards: (good?.reward_items || []).map(itemDto) };
    return cached;
}

async function claim(): Promise<any> {
    return inScene(() => reservations.forCurrentAccount().withLock(async () => {
        const state = await read();
        if (state.claimed || !state.available) return { skipped: true, claimed: state.claimed, rewards: [] };
        return reservations.forCurrentAccount().spend({ target: `ranch:dailyBenefit:${state.dateKey}`, label: '领取牧场每日福利', costs: [], balances: [] }, async () => {
            const reply = await rpc('buyCan', { goods_id: state.goodsId, count: 1 }, true);
            const boughtCount = BigInt(quantity(reply.purchase_limit?.bought_count));
            if (!reply.success || quantity(reply.goods_id) !== state.goodsId || signature(reply.reward_items) !== signature(state.rewards)
                || reply.purchase_limit?.limit_type !== 1 || boughtCount !== BigInt(state.boughtCount) + 1n || boughtCount > BigInt(state.limitCount)) {
                throw error('RANCH_RESULT_UNKNOWN', '每日福利领取回包未能确认，请刷新核对，勿重复提交');
            }
            const claimed = boughtCount >= BigInt(state.limitCount);
            cached = { ...state, claimed, available: false, boughtCount: String(boughtCount) };
            require('../operation-ledger').recordLedger('ranch', 'dailyBenefit', '领取每日福利', { count: 1, rewards: reply.reward_items.map(itemDto) });
            return { skipped: false, claimed, rewards: reply.reward_items.map(itemDto) };
        });
    }));
}

function getCachedState(): any {
    return cached?.dateKey === dateKey() ? cached : null;
}

module.exports = { read, claim, getCachedState };
