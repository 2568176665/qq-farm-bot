import type { AccountConfig, AutomationConfig, BagSeedFallbackStrategy, FertilizerLandType, IntervalConfig, PlantingStrategy, QuietHoursConfig } from '../../types/config';
export {};

const sharedState = require('./shared-state');
const { assertEmailClaimHour } = require('../../utils/hour-of-day');
const { normalizeRanchSetting, migrateRanchMarketAutomation } = require('../../config/ranch-automation');
const { readKnownFriendGidsCache, writeKnownFriendGidsCache } = require('./gid-cache');

const {
    globalConfig,
    normalizeAccountConfig,
    cloneAccountConfig,
    normalizeFertilizerMode,
    normalizeFertilizerLandTypes,
    normalizeKnownFriendGids,
    normalizeKnownFriendGidSyncCooldownSec,
    normalizeFriendsListCacheTtlSec,
    normalizeEmailClaimHour,
    normalizeBagSeedPriority,
    normalizeBagSeedLandTypes,
    normalizeBagSeedDefaultLandTypes,
    normalizeBagSeedFallbackStrategy,
    normalizePlantingLandOverrides,
    normalizeTwoByTwoRegion,
    normalizeKickoutRelogin,
    normalizeKickoutDelayMinutes,
    normalizeIntervals,
    normalizeTimeString,
    normalizeAutoAcceptFriendMinLevel,
    normalizeAutoAcceptHarvestStealHarvest,
    normalizeAutoAcceptHarvestStealSteal,
    ALLOWED_PLANTING_STRATEGIES,
} = sharedState;

function cloneBagSeedLandTypes(input: Record<string, FertilizerLandType[]> | undefined): Record<string, FertilizerLandType[]> {
    const cloned: Record<string, FertilizerLandType[]> = {};
    for (const [seedId, types] of Object.entries(input || {})) {
        cloned[seedId] = [...(types || [])];
    }
    return cloned;
}

function getAccountConfigSnapshot(accountId?: unknown): AccountConfig {
    const id = sharedState.resolveAccountId(accountId);
    if (!id) return cloneAccountConfig(sharedState.accountFallbackConfig);
    return normalizeAccountConfig(globalConfig.accountConfigs[id], sharedState.accountFallbackConfig);
}

function setAccountConfigSnapshot(accountId: unknown, nextConfig: Partial<AccountConfig>, persist: boolean = true): AccountConfig {
    if (Object.hasOwn(nextConfig, 'emailClaimHour')) assertEmailClaimHour(nextConfig.emailClaimHour);
    // Initialization must happen before changing memory; a first direct call can
    // otherwise reload old data over the configuration it is about to save.
    const persistence = persist ? require('./global-config') : null;
    const id = sharedState.resolveAccountId(accountId);
    const next = normalizeAccountConfig(nextConfig, sharedState.accountFallbackConfig);
    if (!id) {
        if (persist) persistence.saveGlobalConfig({ defaultAccountConfig: next });
        else {
            sharedState.accountFallbackConfig = next;
            globalConfig.defaultAccountConfig = cloneAccountConfig(next);
        }
        return cloneAccountConfig(sharedState.accountFallbackConfig);
    }
    if (persist) sharedState.configStorage.saveAccount(id, next);
    globalConfig.accountConfigs[id] = next;
    return cloneAccountConfig(globalConfig.accountConfigs[id]);
}

function removeAccountConfig(accountId: unknown): void {
    require('./global-config');
    const id = sharedState.resolveAccountId(accountId);
    if (!id) return;
    if (globalConfig.accountConfigs[id]) {
        sharedState.configStorage.removeAccount(id);
        delete globalConfig.accountConfigs[id];
    }
}

function ensureAccountConfig(accountId: unknown, options: { persist?: boolean } = {}): AccountConfig | null {
    if (options.persist !== false) require('./global-config');
    const id = sharedState.resolveAccountId(accountId);
    if (!id) return null;
    if (globalConfig.accountConfigs[id]) {
        return cloneAccountConfig(globalConfig.accountConfigs[id]);
    }
    const next = cloneAccountConfig(sharedState.DEFAULT_ACCOUNT_CONFIG);
    if (options.persist !== false) sharedState.configStorage.saveAccount(id, next);
    globalConfig.accountConfigs[id] = next;
    return cloneAccountConfig(globalConfig.accountConfigs[id]);
}

function getAutomation(accountId?: unknown): AutomationConfig {
    const automation = { ...getAccountConfigSnapshot(accountId).automation };
    automation.fertilizer_land_types = normalizeFertilizerLandTypes(automation.fertilizer_land_types);
    return automation;
}

function getConfigSnapshot(accountId?: unknown): AccountConfig & { ui: typeof globalConfig.ui } {
    const cfg = getAccountConfigSnapshot(accountId);
    return {
        automation: { ...cfg.automation },
        plantingStrategy: cfg.plantingStrategy,
        preferredSeedId: cfg.preferredSeedId,
        intervals: { ...cfg.intervals },
        friendQuietHours: { ...cfg.friendQuietHours },
        friendStealQuietHours: { ...cfg.friendStealQuietHours },
        knownFriendGids: [...(cfg.knownFriendGids || [])],
        knownFriendGidSyncCooldownSec: cfg.knownFriendGidSyncCooldownSec,
        friendsListCacheTtlSec: cfg.friendsListCacheTtlSec,
        friendBlacklist: [...(cfg.friendBlacklist || [])],
        friendItemAutoPlaceGids: [...(cfg.friendItemAutoPlaceGids || [])],
        friendItemAutoPlaceItemIds: [...(cfg.friendItemAutoPlaceItemIds || [])],
        friendItemAutoPlaceIntervalMinutes: cfg.friendItemAutoPlaceIntervalMinutes,
        ranchFriendBlacklist: [...(cfg.ranchFriendBlacklist || [])],
        plantBlacklist: [...(cfg.plantBlacklist || [])],
        stealDelaySeconds: Math.max(0, Math.min(300, Number(cfg.stealDelaySeconds) || 0)),
        stealBlacklist: [...(cfg.stealBlacklist || [])],
        stealMatureDelayMinutes: Math.max(0, Math.min(1440, Number(cfg.stealMatureDelayMinutes) || 0)),
        plantOrderRandom: !!cfg.plantOrderRandom,
        plantDelaySeconds: Math.max(0, Math.min(60, Number(cfg.plantDelaySeconds) || 0)),
        fertilizerBuyOrganicCount: Math.max(0, Math.min(10000, Number(cfg.fertilizerBuyOrganicCount) || 0)),
        fertilizerBuyOrganicThresholdHours: Math.max(0, Math.min(990, Number(cfg.fertilizerBuyOrganicThresholdHours) || 0)),
        fertilizerBuyNormalCount: Math.max(0, Math.min(10000, Number(cfg.fertilizerBuyNormalCount) || 0)),
        fertilizerBuyNormalThresholdHours: Math.max(0, Math.min(990, Number(cfg.fertilizerBuyNormalThresholdHours) || 0)),
        fertilizerBuyCheckIntervalMinutes: Math.max(1, Math.min(1440, Number(cfg.fertilizerBuyCheckIntervalMinutes) || 30)),
        emailClaimHour: normalizeEmailClaimHour(cfg.emailClaimHour, sharedState.DEFAULT_ACCOUNT_CONFIG.emailClaimHour),
        bagSeedPriority: [...(cfg.bagSeedPriority || [])],
        bagSeedMultiLandReservationEnabled: !!cfg.bagSeedMultiLandReservationEnabled,
        bagSeedLandTypes: cloneBagSeedLandTypes(cfg.bagSeedLandTypes),
        bagSeedDefaultLandTypes: [...(cfg.bagSeedDefaultLandTypes || [])],
        bagSeedFallbackStrategy: cfg.bagSeedFallbackStrategy,
        plantingLandOverrides: normalizePlantingLandOverrides(cfg.plantingLandOverrides),
        twoByTwoRegion: normalizeTwoByTwoRegion(cfg.twoByTwoRegion),
        autoAcceptFriendMinLevel: cfg.autoAcceptFriendMinLevel,
        autoAcceptRequireOwnLevel: !!cfg.autoAcceptRequireOwnLevel,
        autoAcceptHarvestStealEnabled: !!cfg.autoAcceptHarvestStealEnabled,
        autoAcceptHarvestStealHarvest: cfg.autoAcceptHarvestStealHarvest,
        autoAcceptHarvestStealSteal: cfg.autoAcceptHarvestStealSteal,
        kickoutRelogin: normalizeKickoutRelogin(cfg.kickoutRelogin),
        kickoutDelayMinutes: normalizeKickoutDelayMinutes(cfg.kickoutDelayMinutes),
        ui: { ...globalConfig.ui },
    } as any;
}

interface ApplyConfigSnapshotOptions {
    persist?: boolean;
    accountId?: unknown;
}

function applyConfigSnapshot(snapshot: Record<string, any> | undefined, options: ApplyConfigSnapshotOptions = {}): ReturnType<typeof getConfigSnapshot> {
    const cfg: Record<string, any> = snapshot || {};
    if (Object.hasOwn(cfg, 'emailClaimHour')) assertEmailClaimHour(cfg.emailClaimHour);
    const persist = options.persist !== false;
    const accountId = options.accountId;
    if (persist) require('./global-config');

    const current = getAccountConfigSnapshot(accountId);
    const next = normalizeAccountConfig(current, sharedState.accountFallbackConfig);

    if (cfg.automation && typeof cfg.automation === 'object') {
        for (const [k, v] of Object.entries(migrateRanchMarketAutomation(cfg.automation))) {
            if ((next.automation as any)[k] === undefined) continue;
            if (k === 'fertilizer') {
                next.automation.fertilizer = normalizeFertilizerMode(v, next.automation.fertilizer);
            } else if (k === 'fertilizer_land_types') {
                (next.automation as any)[k] = normalizeFertilizerLandTypes(v, next.automation.fertilizer_land_types);
            } else if (k.startsWith('ranch_')) {
                (next.automation as any)[k] = normalizeRanchSetting(k, v);
            } else if (k === 'fertilizer_smart_seconds') {
                (next.automation as any)[k] = Math.max(30, Math.min(3600, Number(v) || 300));
            } else if (k === 'rare_shop_execute_time' || k === 'rare_shop_stagger_minutes') {
                // setAccountConfigSnapshot normalizes these values before saving.
                (next.automation as any)[k] = v;
            } else if (k === 'travel_auto_dog_strategy') {
                (next.automation as any)[k] = v === 'smart' || v === 'random' || v === 'fastest' ? v : 'fastest';
            } else if (k === 'travel_auto_invite_uids' || k === 'travel_auto_accept_uids') {
                // 同游白名单是数组项，不显式归一会被末尾的 `!!v` 折成 true。
                (next.automation as any)[k] = Array.isArray(v)
                    ? [...new Set(v.map(uid => String(uid ?? '').trim()).filter(uid => /^[1-9]\d{4,19}$/.test(uid)))]
                    : [];
            } else if (k === 'close_friend_auto_gids') {
                // 选定好友同上：必须是数字 GID 数组，不能被折成布尔。
                (next.automation as any)[k] = Array.isArray(v)
                    ? [...new Set(v.map(Number).filter((n: number) => Number.isFinite(n) && n > 0))]
                    : [];
            } else if (k === 'close_friend_auto_interval_minutes') {
                (next.automation as any)[k] = Math.max(5, Math.min(1440, Math.floor(Number(v) || 30)));
            } else {
                (next.automation as any)[k] = !!v;
            }
        }
    }

    if (cfg.plantingStrategy && ALLOWED_PLANTING_STRATEGIES.includes(cfg.plantingStrategy)) {
        next.plantingStrategy = cfg.plantingStrategy;
    }

    if (cfg.preferredSeedId !== undefined && cfg.preferredSeedId !== null) {
        next.preferredSeedId = Math.max(0, Number.parseInt(cfg.preferredSeedId, 10) || 0);
    }

    if (cfg.intervals && typeof cfg.intervals === 'object') {
        for (const [type, sec] of Object.entries(cfg.intervals)) {
            if ((next.intervals as any)[type] === undefined) continue;
            (next.intervals as any)[type] = Math.max(1, Number.parseInt(sec as string, 10) || (next.intervals as any)[type] || 1);
        }
        next.intervals = normalizeIntervals(next.intervals);
    }

    if (cfg.friendQuietHours && typeof cfg.friendQuietHours === 'object') {
        const old = next.friendQuietHours || {};
        next.friendQuietHours = {
            enabled: cfg.friendQuietHours.enabled !== undefined ? !!cfg.friendQuietHours.enabled : !!old.enabled,
            start: normalizeTimeString(cfg.friendQuietHours.start, old.start || '23:00'),
            end: normalizeTimeString(cfg.friendQuietHours.end, old.end || '07:00'),
            continueFarm: cfg.friendQuietHours.continueFarm !== undefined
                ? !!cfg.friendQuietHours.continueFarm
                : (old.continueFarm !== undefined ? !!old.continueFarm : true),
        };
    }

    if (cfg.friendStealQuietHours && typeof cfg.friendStealQuietHours === 'object') {
        const oldSteal = next.friendStealQuietHours || {};
        next.friendStealQuietHours = {
            enabled: cfg.friendStealQuietHours.enabled !== undefined ? !!cfg.friendStealQuietHours.enabled : !!oldSteal.enabled,
            start: normalizeTimeString(cfg.friendStealQuietHours.start, oldSteal.start || '23:00'),
            end: normalizeTimeString(cfg.friendStealQuietHours.end, oldSteal.end || '07:00'),
            continueFarm: cfg.friendStealQuietHours.continueFarm !== undefined
                ? !!cfg.friendStealQuietHours.continueFarm
                : (oldSteal.continueFarm !== undefined ? !!oldSteal.continueFarm : true),
        };
    }

    if (Array.isArray(cfg.friendBlacklist)) {
        next.friendBlacklist = cfg.friendBlacklist.map(Number).filter((n: number) => Number.isFinite(n) && n > 0);
    }

    if (Array.isArray(cfg.stealBlacklist)) {
        // 去重：同一个 gid 重复写进去会让面板列表出现重复行。
        next.stealBlacklist = [...new Set(cfg.stealBlacklist.map(Number).filter((n: number) => Number.isFinite(n) && n > 0))];
    }

    if (cfg.stealMatureDelayMinutes !== undefined && cfg.stealMatureDelayMinutes !== null) {
        next.stealMatureDelayMinutes = Math.max(0, Math.min(1440, Number(cfg.stealMatureDelayMinutes) || 0));
    }

    if (Array.isArray(cfg.ranchFriendBlacklist)) {
        next.ranchFriendBlacklist = cfg.ranchFriendBlacklist.map(Number).filter((n: number) => Number.isFinite(n) && n > 0);
    }

    if (Array.isArray(cfg.friendItemAutoPlaceGids)) {
        next.friendItemAutoPlaceGids = cfg.friendItemAutoPlaceGids.map(Number).filter((n: number) => Number.isFinite(n) && n > 0);
    }

    if (Array.isArray(cfg.friendItemAutoPlaceItemIds)) {
        next.friendItemAutoPlaceItemIds = cfg.friendItemAutoPlaceItemIds.map(Number).filter((n: number) => Number.isFinite(n) && n > 0);
    }

    if (cfg.friendItemAutoPlaceIntervalMinutes !== undefined) {
        next.friendItemAutoPlaceIntervalMinutes = Math.max(1, Math.min(1440, Number(cfg.friendItemAutoPlaceIntervalMinutes) || 30));
    }

    if (cfg.knownFriendGids !== undefined) {
        next.knownFriendGids = normalizeKnownFriendGids(cfg.knownFriendGids, next.knownFriendGids);
    }

    if (cfg.knownFriendGidSyncCooldownSec !== undefined) {
        next.knownFriendGidSyncCooldownSec = normalizeKnownFriendGidSyncCooldownSec(
            cfg.knownFriendGidSyncCooldownSec,
            next.knownFriendGidSyncCooldownSec,
        );
    }

    if (cfg.friendsListCacheTtlSec !== undefined) {
        next.friendsListCacheTtlSec = normalizeFriendsListCacheTtlSec(
            cfg.friendsListCacheTtlSec,
            next.friendsListCacheTtlSec,
        );
    }

    if (Array.isArray(cfg.plantBlacklist)) {
        next.plantBlacklist = cfg.plantBlacklist.map(Number).filter((n: number) => Number.isFinite(n) && n > 0);
    }

    if (cfg.stealDelaySeconds !== undefined && cfg.stealDelaySeconds !== null) {
        next.stealDelaySeconds = Math.max(0, Math.min(300, Number(cfg.stealDelaySeconds) || 0));
    }

    if (cfg.plantOrderRandom !== undefined && cfg.plantOrderRandom !== null) {
        next.plantOrderRandom = !!cfg.plantOrderRandom;
    }

    if (cfg.plantDelaySeconds !== undefined && cfg.plantDelaySeconds !== null) {
        next.plantDelaySeconds = Math.max(0, Math.min(60, Number(cfg.plantDelaySeconds) || 0));
    }

    if (cfg.fertilizerBuyOrganicCount !== undefined && cfg.fertilizerBuyOrganicCount !== null) {
        next.fertilizerBuyOrganicCount = Math.max(0, Math.min(10000, Number(cfg.fertilizerBuyOrganicCount) || 0));
    }

    if (cfg.fertilizerBuyOrganicThresholdHours !== undefined && cfg.fertilizerBuyOrganicThresholdHours !== null) {
        next.fertilizerBuyOrganicThresholdHours = Math.max(0, Math.min(990, Number(cfg.fertilizerBuyOrganicThresholdHours) || 0));
    }

    if (cfg.fertilizerBuyNormalCount !== undefined && cfg.fertilizerBuyNormalCount !== null) {
        next.fertilizerBuyNormalCount = Math.max(0, Math.min(10000, Number(cfg.fertilizerBuyNormalCount) || 0));
    }

    if (cfg.fertilizerBuyNormalThresholdHours !== undefined && cfg.fertilizerBuyNormalThresholdHours !== null) {
        next.fertilizerBuyNormalThresholdHours = Math.max(0, Math.min(990, Number(cfg.fertilizerBuyNormalThresholdHours) || 0));
    }

    if (cfg.fertilizerBuyCheckIntervalMinutes !== undefined && cfg.fertilizerBuyCheckIntervalMinutes !== null) {
        next.fertilizerBuyCheckIntervalMinutes = Math.max(1, Math.min(1440, Number(cfg.fertilizerBuyCheckIntervalMinutes) || 30));
    }

    if (cfg.emailClaimHour !== undefined) {
        next.emailClaimHour = normalizeEmailClaimHour(cfg.emailClaimHour, next.emailClaimHour);
    }

    if (cfg.bagSeedPriority !== undefined && cfg.bagSeedPriority !== null) {
        next.bagSeedPriority = normalizeBagSeedPriority(cfg.bagSeedPriority);
    }

    if (cfg.bagSeedMultiLandReservationEnabled !== undefined && cfg.bagSeedMultiLandReservationEnabled !== null) {
        next.bagSeedMultiLandReservationEnabled = !!cfg.bagSeedMultiLandReservationEnabled;
    }

    if (cfg.bagSeedLandTypes !== undefined && cfg.bagSeedLandTypes !== null) {
        next.bagSeedLandTypes = normalizeBagSeedLandTypes(cfg.bagSeedLandTypes);
    }

    if (cfg.bagSeedDefaultLandTypes !== undefined && cfg.bagSeedDefaultLandTypes !== null) {
        next.bagSeedDefaultLandTypes = normalizeBagSeedDefaultLandTypes(cfg.bagSeedDefaultLandTypes);
    }

    if (cfg.bagSeedFallbackStrategy !== undefined && cfg.bagSeedFallbackStrategy !== null) {
        next.bagSeedFallbackStrategy = normalizeBagSeedFallbackStrategy(cfg.bagSeedFallbackStrategy, next.bagSeedFallbackStrategy);
    }

    if (cfg.plantingLandOverrides !== undefined && cfg.plantingLandOverrides !== null) {
        next.plantingLandOverrides = normalizePlantingLandOverrides(cfg.plantingLandOverrides);
    }

    if (cfg.twoByTwoRegion !== undefined && cfg.twoByTwoRegion !== null) {
        next.twoByTwoRegion = normalizeTwoByTwoRegion(cfg.twoByTwoRegion);
    }

    if (cfg.kickoutRelogin !== undefined && cfg.kickoutRelogin !== null) {
        next.kickoutRelogin = normalizeKickoutRelogin(cfg.kickoutRelogin);
    }

    if (Object.hasOwn(cfg, 'kickoutDelayMinutes') && cfg.kickoutDelayMinutes !== undefined) {
        next.kickoutDelayMinutes = normalizeKickoutDelayMinutes(cfg.kickoutDelayMinutes);
    }

    if (cfg.autoAcceptFriendMinLevel !== undefined && cfg.autoAcceptFriendMinLevel !== null) {
        next.autoAcceptFriendMinLevel = normalizeAutoAcceptFriendMinLevel(cfg.autoAcceptFriendMinLevel, next.autoAcceptFriendMinLevel);
    }

    if (cfg.autoAcceptRequireOwnLevel !== undefined && cfg.autoAcceptRequireOwnLevel !== null) {
        next.autoAcceptRequireOwnLevel = !!cfg.autoAcceptRequireOwnLevel;
    }

    if (cfg.autoAcceptHarvestStealEnabled !== undefined && cfg.autoAcceptHarvestStealEnabled !== null) {
        next.autoAcceptHarvestStealEnabled = !!cfg.autoAcceptHarvestStealEnabled;
    }

    if (cfg.autoAcceptHarvestStealHarvest !== undefined && cfg.autoAcceptHarvestStealHarvest !== null) {
        next.autoAcceptHarvestStealHarvest = normalizeAutoAcceptHarvestStealHarvest(
            cfg.autoAcceptHarvestStealHarvest,
            next.autoAcceptHarvestStealHarvest,
        );
    }

    if (cfg.autoAcceptHarvestStealSteal !== undefined && cfg.autoAcceptHarvestStealSteal !== null) {
        next.autoAcceptHarvestStealSteal = normalizeAutoAcceptHarvestStealSteal(
            cfg.autoAcceptHarvestStealSteal,
            next.autoAcceptHarvestStealSteal,
        );
    }

    setAccountConfigSnapshot(accountId, next, persist);
    const theme = String(cfg.ui?.theme || '').toLowerCase();
    if ((theme === 'dark' || theme === 'light') && globalConfig.ui.theme !== theme) {
        if (persist) require('./global-config').setUITheme(theme);
        else globalConfig.ui.theme = theme;
    }
    if (cfg.knownFriendGids !== undefined && accountId) writeKnownFriendGidsCache(accountId, next.knownFriendGids);
    return getConfigSnapshot(accountId);
}

function setAutomation(key: string, value: unknown, accountId?: unknown): ReturnType<typeof applyConfigSnapshot> {
    return applyConfigSnapshot({ automation: { [key]: value } }, { accountId });
}

function isAutomationOn(key: string, accountId?: unknown): boolean {
    return !!(getAccountConfigSnapshot(accountId).automation as any)[key];
}

function getPreferredSeed(accountId?: unknown): number {
    return getAccountConfigSnapshot(accountId).preferredSeedId;
}

function getPlantingStrategy(accountId?: unknown): PlantingStrategy {
    return getAccountConfigSnapshot(accountId).plantingStrategy;
}

function getBagSeedPriority(accountId?: unknown): number[] {
    return [...(getAccountConfigSnapshot(accountId).bagSeedPriority || [])];
}

function getBagSeedMultiLandReservationEnabled(accountId?: unknown): boolean {
    return !!getAccountConfigSnapshot(accountId).bagSeedMultiLandReservationEnabled;
}

function getBagSeedLandTypes(accountId?: unknown): Record<string, FertilizerLandType[]> {
    return cloneBagSeedLandTypes(getAccountConfigSnapshot(accountId).bagSeedLandTypes);
}

function getBagSeedDefaultLandTypes(accountId?: unknown): FertilizerLandType[] {
    return [...(getAccountConfigSnapshot(accountId).bagSeedDefaultLandTypes || [])];
}

function getBagSeedFallbackStrategy(accountId?: unknown): BagSeedFallbackStrategy {
    return normalizeBagSeedFallbackStrategy(getAccountConfigSnapshot(accountId).bagSeedFallbackStrategy);
}

function getPlantingLandOverrides(accountId?: unknown) {
    return normalizePlantingLandOverrides(getAccountConfigSnapshot(accountId).plantingLandOverrides);
}

function getTwoByTwoRegion(accountId?: unknown) {
    return normalizeTwoByTwoRegion(getAccountConfigSnapshot(accountId).twoByTwoRegion);
}

function getKickoutRelogin(accountId?: unknown): boolean {
    return normalizeKickoutRelogin(getAccountConfigSnapshot(accountId).kickoutRelogin);
}

function getKickoutDelayMinutes(accountId?: unknown): number | null {
    return normalizeKickoutDelayMinutes(getAccountConfigSnapshot(accountId).kickoutDelayMinutes);
}

function getIntervals(accountId?: unknown): IntervalConfig {
    return { ...getAccountConfigSnapshot(accountId).intervals };
}

function getFriendQuietHours(accountId?: unknown): QuietHoursConfig {
    return { ...getAccountConfigSnapshot(accountId).friendQuietHours };
}

function getFriendStealQuietHours(accountId?: unknown): QuietHoursConfig {
    return { ...getAccountConfigSnapshot(accountId).friendStealQuietHours };
}

function getKnownFriendGids(accountId?: unknown): number[] {
    const config = getAccountConfigSnapshot(accountId);
    const configGids = config.knownFriendGids || [];

    if (configGids.length > 0) {
        return [...configGids];
    }

    const cachedGids = readKnownFriendGidsCache(accountId);
    if (cachedGids && cachedGids.length > 0) {
        return [...cachedGids];
    }

    return [];
}

function setKnownFriendGids(accountId: unknown, list: unknown[]): number[] {
    const current = getAccountConfigSnapshot(accountId);
    const next = normalizeAccountConfig(current, sharedState.accountFallbackConfig);
    const normalizedGids = normalizeKnownFriendGids(list, next.knownFriendGids);
    next.knownFriendGids = normalizedGids;
    setAccountConfigSnapshot(accountId, next);

    writeKnownFriendGidsCache(accountId, normalizedGids);

    return [...normalizedGids];
}

function getKnownFriendGidSyncCooldownSec(accountId?: unknown): number {
    return normalizeKnownFriendGidSyncCooldownSec(getAccountConfigSnapshot(accountId).knownFriendGidSyncCooldownSec);
}

function setKnownFriendGidSyncCooldownSec(accountId: unknown, sec: unknown): number {
    const current = getAccountConfigSnapshot(accountId);
    const normalized = normalizeKnownFriendGidSyncCooldownSec(sec, current.knownFriendGidSyncCooldownSec);
    const next = normalizeAccountConfig({
        ...current,
        knownFriendGidSyncCooldownSec: normalized,
    }, sharedState.accountFallbackConfig);
    setAccountConfigSnapshot(accountId, next, true);
    return next.knownFriendGidSyncCooldownSec;
}

function getFriendsListCacheTtlSec(accountId?: unknown): number {
    return normalizeFriendsListCacheTtlSec(getAccountConfigSnapshot(accountId).friendsListCacheTtlSec);
}

function setFriendsListCacheTtlSec(accountId: unknown, sec: unknown): number {
    const current = getAccountConfigSnapshot(accountId);
    const normalized = normalizeFriendsListCacheTtlSec(sec, current.friendsListCacheTtlSec);
    const next = normalizeAccountConfig({
        ...current,
        friendsListCacheTtlSec: normalized,
    }, sharedState.accountFallbackConfig);
    setAccountConfigSnapshot(accountId, next, true);
    return next.friendsListCacheTtlSec;
}

function getFriendBlacklist(accountId?: unknown): number[] {
    return [...(getAccountConfigSnapshot(accountId).friendBlacklist || [])];
}

function setFriendBlacklist(accountId: unknown, list: unknown[]): number[] {
    const current = getAccountConfigSnapshot(accountId);
    const next = normalizeAccountConfig(current, sharedState.accountFallbackConfig);
    next.friendBlacklist = Array.isArray(list) ? list.map(Number).filter(n => Number.isFinite(n) && n > 0) : [];
    setAccountConfigSnapshot(accountId, next);
    return [...next.friendBlacklist];
}

function addFriendToBlacklist(accountId: unknown, gid: unknown): boolean {
    const gidNum = Number(gid);
    if (!gidNum || gidNum <= 0) return false;
    const current = getFriendBlacklist(accountId);
    if (current.includes(gidNum)) return false;
    const newList = [...current, gidNum];
    setFriendBlacklist(accountId, newList);
    return true;
}

function getFriendItemAutoPlaceConfig(accountId?: unknown): {
    gids: number[];
    itemIds: number[];
    intervalMinutes: number;
} {
    const cfg = getAccountConfigSnapshot(accountId);
    return {
        gids: [...(cfg.friendItemAutoPlaceGids || [])],
        itemIds: [...(cfg.friendItemAutoPlaceItemIds || [])],
        intervalMinutes: Math.max(1, Math.min(1440, Number(cfg.friendItemAutoPlaceIntervalMinutes) || 30)),
    };
}

function getRanchFriendBlacklist(accountId?: unknown): number[] {
    return [...(getAccountConfigSnapshot(accountId).ranchFriendBlacklist || [])];
}

function setRanchFriendBlacklist(accountId: unknown, list: unknown[]): number[] {
    const current = getAccountConfigSnapshot(accountId);
    const next = normalizeAccountConfig(current, sharedState.accountFallbackConfig);
    next.ranchFriendBlacklist = Array.isArray(list) ? list.map(Number).filter(n => Number.isFinite(n) && n > 0) : [];
    setAccountConfigSnapshot(accountId, next);
    return [...next.ranchFriendBlacklist];
}

function addRanchFriendToBlacklist(accountId: unknown, gid: unknown): boolean {
    const gidNum = Number(gid);
    if (!gidNum || gidNum <= 0) return false;
    const current = getRanchFriendBlacklist(accountId);
    if (current.includes(gidNum)) return false;
    setRanchFriendBlacklist(accountId, [...current, gidNum]);
    return true;
}

function getStealDelaySeconds(accountId?: unknown): number {
    return Math.max(0, Math.min(300, Number(getAccountConfigSnapshot(accountId).stealDelaySeconds) || 0));
}

function getStealBlacklist(accountId?: unknown): number[] {
    return [...(getAccountConfigSnapshot(accountId).stealBlacklist || [])];
}

function setStealBlacklist(accountId: unknown, list: unknown[]): number[] {
    const current = getAccountConfigSnapshot(accountId);
    const next = normalizeAccountConfig(current, sharedState.accountFallbackConfig);
    next.stealBlacklist = Array.isArray(list)
        ? [...new Set(list.map(Number).filter((n: number) => Number.isFinite(n) && n > 0))]
        : [];
    setAccountConfigSnapshot(accountId, next);
    return [...next.stealBlacklist];
}

function getStealMatureDelayMinutes(accountId?: unknown): number {
    return Math.max(0, Math.min(1440, Number(getAccountConfigSnapshot(accountId).stealMatureDelayMinutes) || 0));
}

function getPlantOrderRandom(accountId?: unknown): boolean {
    return !!getAccountConfigSnapshot(accountId).plantOrderRandom;
}

function getPlantDelaySeconds(accountId?: unknown): number {
    return Math.max(0, Math.min(60, Number(getAccountConfigSnapshot(accountId).plantDelaySeconds) || 0));
}

function getFertilizerBuyOrganicCount(accountId?: unknown): number {
    return Math.max(0, Math.min(10000, Number(getAccountConfigSnapshot(accountId).fertilizerBuyOrganicCount) || 0));
}

function getFertilizerBuyOrganicThresholdHours(accountId?: unknown): number {
    return Math.max(0, Math.min(990, Number(getAccountConfigSnapshot(accountId).fertilizerBuyOrganicThresholdHours) || 0));
}

function getFertilizerBuyNormalCount(accountId?: unknown): number {
    return Math.max(0, Math.min(10000, Number(getAccountConfigSnapshot(accountId).fertilizerBuyNormalCount) || 0));
}

function getFertilizerBuyNormalThresholdHours(accountId?: unknown): number {
    return Math.max(0, Math.min(990, Number(getAccountConfigSnapshot(accountId).fertilizerBuyNormalThresholdHours) || 0));
}

function getFertilizerBuyCheckIntervalMinutes(accountId?: unknown): number {
    return Math.max(1, Math.min(1440, Number(getAccountConfigSnapshot(accountId).fertilizerBuyCheckIntervalMinutes) || 30));
}

function getAutoAcceptFriendMinLevel(accountId?: unknown): number {
    return normalizeAutoAcceptFriendMinLevel(getAccountConfigSnapshot(accountId).autoAcceptFriendMinLevel);
}

function getAutoAcceptRequireOwnLevel(accountId?: unknown): boolean {
    return !!getAccountConfigSnapshot(accountId).autoAcceptRequireOwnLevel;
}

function getAutoAcceptHarvestStealEnabled(accountId?: unknown): boolean {
    return !!getAccountConfigSnapshot(accountId).autoAcceptHarvestStealEnabled;
}

function getAutoAcceptHarvestStealHarvest(accountId?: unknown): number {
    return normalizeAutoAcceptHarvestStealHarvest(getAccountConfigSnapshot(accountId).autoAcceptHarvestStealHarvest);
}

function getAutoAcceptHarvestStealSteal(accountId?: unknown): number {
    return normalizeAutoAcceptHarvestStealSteal(getAccountConfigSnapshot(accountId).autoAcceptHarvestStealSteal);
}

function getPlantBlacklist(accountId?: unknown): number[] {
    return [...(getAccountConfigSnapshot(accountId).plantBlacklist || [])];
}

function setPlantBlacklist(accountId: unknown, list: unknown[]): number[] {
    const current = getAccountConfigSnapshot(accountId);
    const next = normalizeAccountConfig(current, sharedState.accountFallbackConfig);
    next.plantBlacklist = Array.isArray(list) ? list.map(Number).filter(n => Number.isFinite(n) && n > 0) : [];
    setAccountConfigSnapshot(accountId, next);
    return [...next.plantBlacklist];
}

function getDefaultAccountConfig(): AccountConfig {
    return cloneAccountConfig(sharedState.DEFAULT_ACCOUNT_CONFIG);
}

module.exports = {
    getAccountConfigSnapshot,
    setAccountConfigSnapshot,
    removeAccountConfig,
    ensureAccountConfig,
    getConfigSnapshot,
    applyConfigSnapshot,
    getAutomation,
    setAutomation,
    isAutomationOn,
    getPreferredSeed,
    getPlantingStrategy,
    getBagSeedPriority,
    getBagSeedMultiLandReservationEnabled,
    getBagSeedLandTypes,
    getBagSeedDefaultLandTypes,
    getBagSeedFallbackStrategy,
    getPlantingLandOverrides,
    getTwoByTwoRegion,
    getKickoutRelogin,
    getKickoutDelayMinutes,
    getIntervals,
    getFriendQuietHours,
    getFriendStealQuietHours,
    getKnownFriendGids,
    setKnownFriendGids,
    getKnownFriendGidSyncCooldownSec,
    setKnownFriendGidSyncCooldownSec,
    getFriendsListCacheTtlSec,
    setFriendsListCacheTtlSec,
    getFriendBlacklist,
    setFriendBlacklist,
    getFriendItemAutoPlaceConfig,
    addFriendToBlacklist,
    getRanchFriendBlacklist,
    setRanchFriendBlacklist,
    addRanchFriendToBlacklist,
    getStealDelaySeconds,
    getStealBlacklist,
    setStealBlacklist,
    getStealMatureDelayMinutes,
    getPlantOrderRandom,
    getPlantDelaySeconds,
    getFertilizerBuyOrganicCount,
    getFertilizerBuyOrganicThresholdHours,
    getFertilizerBuyNormalCount,
    getFertilizerBuyNormalThresholdHours,
    getFertilizerBuyCheckIntervalMinutes,
    getAutoAcceptFriendMinLevel,
    getAutoAcceptRequireOwnLevel,
    getAutoAcceptHarvestStealEnabled,
    getAutoAcceptHarvestStealHarvest,
    getAutoAcceptHarvestStealSteal,
    getPlantBlacklist,
    setPlantBlacklist,
    getDefaultAccountConfig,
};
