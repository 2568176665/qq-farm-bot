const assert = require('node:assert/strict');
const test = require('node:test');

const {
    GOLD_ITEM_ID,
    COUPON_ITEM_ID,
    DIAMOND_ITEM_ID,
    GOLD_BEAN_ITEM_ID,
    isMysteryShopWatchEnabled,
    mysteryShopConfigChanged,
    isCurrencyAllowed,
    canAffordOffer,
    mysteryShopVisitKey,
    decideMysteryShopTick,
    resolveMysteryShopPushFlags,
    commitMysteryShopNotify,
    buildMysteryShopPush,
    checkMysteryShopTick,
    createMysteryShopAutoState,
} = require('../dist/services/mystery-shop-auto');

function automation(overrides = {}) {
    return {
        mystery_shop_auto_buy: false,
        mystery_shop_allow_gold: true,
        mystery_shop_allow_coupon: false,
        mystery_shop_allow_gold_bean: false,
        mystery_shop_allow_diamond: false,
        mystery_shop_arrival_notify: false,
        mystery_shop_purchase_notify: false,
        ...overrides,
    };
}

function shop(overrides = {}) {
    const npcOverrides = overrides.npc || {};
    const { price: priceOverrides, reward: rewardOverrides, ...npcRest } = npcOverrides;
    const { npc: _ignored, ...shopRest } = overrides;
    return {
        active: true,
        activeTime: 1_700_000_000_000,
        expireTime: Date.now() + (2 * 3600000) + (5 * 60000),
        npc: {
            id: 7,
            reward: { id: 20001, name: '艾草种子', count: 8, ...(rewardOverrides || {}) },
            price: {
                id: GOLD_ITEM_ID,
                name: '金币',
                count: 48000,
                balance: 100000,
                ...(priceOverrides || {}),
            },
            ...npcRest,
        },
        ...shopRest,
    };
}

const PRICE_TEXT = (48000).toLocaleString();

test('watch is enabled by auto-buy or arrival notify', () => {
    assert.equal(isMysteryShopWatchEnabled(automation()), false);
    assert.equal(isMysteryShopWatchEnabled(automation({ mystery_shop_auto_buy: true })), true);
    assert.equal(isMysteryShopWatchEnabled(automation({ mystery_shop_arrival_notify: true })), true);
    assert.equal(isMysteryShopWatchEnabled(automation({ mystery_shop_purchase_notify: true })), false);
});

test('currency allow list defaults to gold only', () => {
    const auto = automation();
    assert.equal(isCurrencyAllowed(GOLD_ITEM_ID, auto), true);
    assert.equal(isCurrencyAllowed(COUPON_ITEM_ID, auto), false);
    assert.equal(isCurrencyAllowed(GOLD_BEAN_ITEM_ID, auto), false);
    // 钻石自动购买已下线：即使旧配置里开关为 true 也不放行。
    assert.equal(isCurrencyAllowed(DIAMOND_ITEM_ID, auto), false);
    assert.equal(isCurrencyAllowed(DIAMOND_ITEM_ID, automation({ mystery_shop_allow_diamond: true })), false);
});

test('unknown or insufficient balance cannot be spent', () => {
    assert.deepEqual(canAffordOffer({ count: 10, balance: null }), { ok: false, reason: 'balance_unknown' });
    assert.deepEqual(canAffordOffer({ count: 10, balance: undefined }), { ok: false, reason: 'balance_unknown' });
    assert.deepEqual(canAffordOffer({ count: 10, balance: 9 }), { ok: false, reason: 'insufficient' });
    assert.deepEqual(canAffordOffer({ count: 10, balance: 10 }), { ok: true });
});

test('inactive shop is skipped', () => {
    const decision = decideMysteryShopTick({ active: false, npc: null }, automation({ mystery_shop_auto_buy: true }));
    assert.equal(decision.skipReason, 'inactive');
    assert.equal(decision.shouldBuy, false);
    assert.equal(decision.notifyArrival, false);
});

test('auto-buy skips disallowed currency and unknown balance', () => {
    // 先指定种子命中政策第一段，后段的币种/余额拦截才轮得到断言。
    const auto = automation({ mystery_shop_auto_buy: true, mystery_shop_arrival_notify: true, mystery_shop_seed_ids: [20001] });
    const coupon = decideMysteryShopTick(shop({ npc: { price: { id: COUPON_ITEM_ID, name: '点券', count: 25, balance: 100 } } }), auto);
    assert.equal(coupon.shouldBuy, false);
    assert.equal(coupon.skipBuyReason, 'currency_not_allowed');
    assert.equal(coupon.notifyArrival, true);

    const unknown = decideMysteryShopTick(shop({ npc: { price: { balance: null } } }), auto);
    assert.equal(unknown.shouldBuy, false);
    assert.equal(unknown.skipBuyReason, 'balance_unknown');
});

// 种子 id 指定命中：夹具种子 20001 是 1 星普通种子，不在默认星级 2/3/4 内，必须显式指定才自动购买。
test('auto-buy proceeds when currency is allowed and balance is enough', () => {
    const decision = decideMysteryShopTick(
        shop(),
        automation({ mystery_shop_auto_buy: true, mystery_shop_seed_ids: [20001] }),
    );
    assert.equal(decision.shouldBuy, true);
    assert.equal(decision.visitKey, mysteryShopVisitKey(shop()));
});

test('policy skips types/stars outside selection but keeps arrival notify', () => {
    const auto = automation({ mystery_shop_auto_buy: true, mystery_shop_arrival_notify: true });
    // 1 星种子且未指定 id：命中类型，但星级/指定均不匹配。
    const unselected = decideMysteryShopTick(shop(), auto);
    assert.equal(unselected.shouldBuy, false);
    assert.equal(unselected.skipBuyReason, 'seed_not_matched');
    assert.equal(unselected.notifyArrival, true);
    // 类型筛选里没有 seed：连指定 id 也不买。
    const noSeedType = decideMysteryShopTick(
        shop(),
        automation({ mystery_shop_auto_buy: true, mystery_shop_buy_types: ['fertilizer'], mystery_shop_seed_ids: [20001] }),
    );
    assert.equal(noSeedType.shouldBuy, false);
    assert.equal(noSeedType.skipBuyReason, 'type_not_allowed');
    // 未知类型（查不到物品表）永不自动购买。
    const unknown = decideMysteryShopTick(
        shop({ npc: { reward: { id: 999999, name: '未知物', count: 1 } } }),
        automation({ mystery_shop_auto_buy: true }),
    );
    assert.equal(unknown.shouldBuy, false);
    assert.equal(unknown.skipBuyReason, 'type_not_allowed');
});

test('insufficient balance pushes once per visit via arrival channel', async () => {
    const state = createMysteryShopAutoState();
    const auto = automation({ mystery_shop_auto_buy: true, mystery_shop_seed_ids: [20001] });
    let bought = 0;
    const offer = shop({ npc: { price: { balance: 100 } } });
    const first = await checkMysteryShopTick({
        getAutomation: () => auto,
        getShop: async () => offer,
        buy: async () => { bought += 1; },
        state,
    });
    assert.equal(bought, 0);
    assert.equal(first.notifications.length, 1);
    assert.equal(first.notifications[0].type, 'mysteryArrival');
    assert.match(first.notifications[0].title, /余额不足/);
    const second = await checkMysteryShopTick({
        getAutomation: () => auto,
        getShop: async () => offer,
        buy: async () => { bought += 1; },
        state,
    });
    assert.equal(bought, 0);
    assert.equal(second.notifications, undefined);
});

test('arrival notify is once per visit and purchase can merge on the same tick', () => {
    const auto = automation({
        mystery_shop_auto_buy: true,
        mystery_shop_arrival_notify: true,
        mystery_shop_purchase_notify: true,
    });
    const state = createMysteryShopAutoState();
    const offer = shop();
    const first = decideMysteryShopTick(offer, auto, state);
    const flags = resolveMysteryShopPushFlags(first, true, auto, state);
    assert.deepEqual(flags, { arrival: true, purchase: true, insufficient: false });
    const merged = buildMysteryShopPush(offer, flags);
    assert.equal(merged.title, '神秘商人已自动购买');
    assert.match(merged.content, /到货 艾草种子 x8/);
    assert.match(merged.content, new RegExp(`花费 ${PRICE_TEXT} 金币`));

    commitMysteryShopNotify(state, first.visitKey, flags);
    const second = decideMysteryShopTick(offer, auto, state);
    assert.equal(second.notifyArrival, false);
    const later = resolveMysteryShopPushFlags(second, true, auto, state);
    assert.deepEqual(later, { arrival: false, purchase: false, insufficient: false });
});

test('purchase-only and arrival-only messages stay separate', () => {
    const offer = shop();
    const purchase = buildMysteryShopPush(offer, { arrival: false, purchase: true });
    assert.equal(purchase.title, '神秘商人已自动购买');
    assert.match(purchase.content, /购买 艾草种子 x8/);

    const arrival = buildMysteryShopPush(offer, { arrival: true, purchase: false });
    assert.equal(arrival.title, '神秘商人到货');
    assert.match(arrival.content, /艾草种子 x8/);
    assert.match(arrival.content, new RegExp(`价格 ${PRICE_TEXT} 金币`));
});

test('config change detection covers mystery shop keys', () => {
    assert.equal(
        mysteryShopConfigChanged(automation(), automation({ mystery_shop_auto_buy: true })),
        true,
    );
    assert.equal(mysteryShopConfigChanged(automation(), automation()), false);
});

test('checkMysteryShopTick buys once and returns a merged push', async () => {
    const state = createMysteryShopAutoState();
    const offer = shop();
    const auto = automation({
        mystery_shop_auto_buy: true,
        mystery_shop_arrival_notify: true,
        mystery_shop_purchase_notify: true,
        mystery_shop_seed_ids: [20001],
    });
    let bought = 0;
    const first = await checkMysteryShopTick({
        getAutomation: () => auto,
        getShop: async () => offer,
        buy: async () => {
            bought += 1;
            return { ok: true };
        },
        state,
    });
    assert.equal(bought, 1);
    assert.equal(first.bought, true);
    assert.equal(first.push.title, '神秘商人已自动购买');

    const second = await checkMysteryShopTick({
        getAutomation: () => auto,
        getShop: async () => offer,
        buy: async () => {
            bought += 1;
            return { ok: true };
        },
        state,
    });
    assert.equal(bought, 2);
    assert.equal(second.bought, true);
    assert.equal(second.push, undefined);
});
