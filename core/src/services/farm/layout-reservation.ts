export {};

const { toNum } = require('../../utils/utils');
const { buildPlantingLayouts } = require('./land-analysis');

interface PlantingLayout {
    anchorLandId: number;
    landIds: number[];
}

interface FutureLayoutReservation {
    layout: PlantingLayout;
    reservedLandIds: number[];
}

interface SelectFutureLayoutOptions {
    /** 上一轮为该种子登记的目标布局；在“预留格数不吃亏”的前提下优先沿用。 */
    registered?: PlantingLayout | null;
    /** 本轮已被其他种子占用的整组目标布局土地；与之重叠的候选布局不可选。 */
    excludeLandIds?: Iterable<number>;
    /** 限定多格作物可预留的地块集合；null/undefined 表示不限制。 */
    regionLandIds?: Iterable<number> | null;
}

// seedId -> 已登记的目标布局与首次预留时间戳。每个账号运行在独立 worker 进程内，模块级状态天然按账号隔离。
interface RegisteredEntry {
    layout: PlantingLayout;
    reservedAt: number;
}
const registeredLayouts = new Map<number, RegisteredEntry>();
// seedId -> 已超时释放的「布局 + 空地快照」签名，避免无 1x1 种子兜底时下一轮立刻重新预留同一批空地。
const expiredReservations = new Map<number, string>();

const DEFAULT_RESERVE_MAX_WAIT_MIN = 30;

function getReserveMaxWaitMin(): number {
    const raw = process.env.FARM_2X2_RESERVE_MAX_WAIT_MIN;
    if (raw === undefined || raw === null || String(raw).trim() === '') return DEFAULT_RESERVE_MAX_WAIT_MIN;
    const parsed = Number.parseInt(String(raw).trim(), 10);
    return Number.isNaN(parsed) ? DEFAULT_RESERVE_MAX_WAIT_MIN : Math.max(0, parsed);
}

function layoutKey(layout: PlantingLayout | null | undefined): string {
    if (!layout || !Array.isArray(layout.landIds)) return '';
    return layout.landIds.map((id: any) => toNum(id)).sort((a: number, b: number) => a - b).join(',');
}

/**
 * 为暂时凑不齐的多格作物选择一组未来布局，并只预留其中当前已经空出的土地。
 *
 * 选择规则（#89）：
 * 1. 已预留格数最多的候选布局优先，避免“后空出的地被别的作物种掉”；
 * 2. 格数相同时优先沿用已登记的目标布局，使轮次之间不来回切换（只会向更满的布局收敛）；
 * 3. 仍相同时取锚点最小者，保证结果稳定。
 */
function selectFutureLayoutReservation(
    currentEmptyLandIds: any[],
    allEligibleLandIds: any[],
    plantSize: number,
    options: SelectFutureLayoutOptions = {},
): FutureLayoutReservation | null {
    const size = Math.max(1, toNum(plantSize) || 1);
    if (size <= 1) return null;

    const emptyIds = new Set<number>((Array.isArray(currentEmptyLandIds) ? currentEmptyLandIds : [])
        .map((id: any) => toNum(id))
        .filter((id: number) => id > 0));
    if (emptyIds.size === 0) return null;

    const excluded = new Set<number>([...(options.excludeLandIds || [])]
        .map((id: any) => toNum(id))
        .filter((id: number) => id > 0));
    const layoutOptions = {
        excludedLandIds: excluded,
        regionLandIds: options.regionLandIds,
    };
    if (buildPlantingLayouts([...emptyIds], size, layoutOptions).length > 0) return null;
    const registeredKey = layoutKey(options.registered);

    const candidates = buildPlantingLayouts(allEligibleLandIds, size, layoutOptions)
        .map((layout: PlantingLayout) => ({
            layout,
            reservedLandIds: layout.landIds.filter((id: number) => emptyIds.has(id)),
        }))
        .filter((candidate: FutureLayoutReservation) => (
            candidate.reservedLandIds.length > 0
            && candidate.reservedLandIds.length < candidate.layout.landIds.length
            && !candidate.layout.landIds.some((id: number) => excluded.has(id))
        ))
        .sort((a: FutureLayoutReservation, b: FutureLayoutReservation) => {
            const byReserved = b.reservedLandIds.length - a.reservedLandIds.length;
            if (byReserved !== 0) return byReserved;
            if (registeredKey) {
                const aReg = layoutKey(a.layout) === registeredKey ? 0 : 1;
                const bReg = layoutKey(b.layout) === registeredKey ? 0 : 1;
                if (aReg !== bReg) return aReg - bReg;
            }
            return a.layout.anchorLandId - b.layout.anchorLandId;
        });

    return candidates[0] || null;
}

function getRegisteredLayout(seedId: any): PlantingLayout | null {
    const entry = registeredLayouts.get(toNum(seedId));
    return entry ? { anchorLandId: entry.layout.anchorLandId, landIds: [...entry.layout.landIds] } : null;
}

function registerLayout(seedId: any, layout: PlantingLayout, nowMs: number = Date.now()): void {
    const id = toNum(seedId);
    if (!id || !layout || !Array.isArray(layout.landIds) || layout.landIds.length === 0) return;
    const prev = registeredLayouts.get(id);
    const sameLayout = prev && layoutKey(prev.layout) === layoutKey(layout);
    registeredLayouts.set(id, {
        layout: { anchorLandId: layout.anchorLandId, landIds: [...layout.landIds] },
        reservedAt: sameLayout ? prev.reservedAt : nowMs,
    });
    expiredReservations.delete(id);
}

function clearRegisteredLayout(seedId: any): void {
    const id = toNum(seedId);
    registeredLayouts.delete(id);
    expiredReservations.delete(id);
}

function resetRegisteredLayouts(): void {
    registeredLayouts.clear();
    expiredReservations.clear();
}

/**
 * 结合最长等待上限（FARM_2X2_RESERVE_MAX_WAIT_MIN，默认 30 分钟，0 表示不限制）计算布局预留。
 * 同一布局在未完全清空前等待超过上限则释放预留，让空地交回后续 1x1 种植流程。
 */
function reserveFutureLayoutWithTimeout(
    seedId: any,
    currentEmptyLandIds: any[],
    allEligibleLandIds: any[],
    plantSize: number,
    options: SelectFutureLayoutOptions & { nowMs?: number } = {},
): { reservation: FutureLayoutReservation | null; expiredLayout: PlantingLayout | null; waitMinutes: number } {
    const id = toNum(seedId);
    const nowMs = options.nowMs ?? Date.now();
    const waitMinutes = getReserveMaxWaitMin();
    const maxWaitMs = waitMinutes * 60 * 1000;
    const prev = id ? registeredLayouts.get(id) : undefined;
    const reservation = selectFutureLayoutReservation(currentEmptyLandIds, allEligibleLandIds, plantSize, {
        ...options,
        registered: options.registered ?? (prev ? prev.layout : null),
    });
    if (!reservation) {
        clearRegisteredLayout(id);
        return { reservation: null, expiredLayout: null, waitMinutes };
    }
    const key = layoutKey(reservation.layout);
    const snapshot = `${key}|${reservation.reservedLandIds.join(',')}`;
    if (id && expiredReservations.get(id) === snapshot) {
        return { reservation: null, expiredLayout: null, waitMinutes };
    }
    if (id && maxWaitMs > 0 && prev && layoutKey(prev.layout) === key && nowMs - prev.reservedAt > maxWaitMs) {
        registeredLayouts.delete(id);
        expiredReservations.set(id, snapshot);
        return {
            reservation: null,
            expiredLayout: { anchorLandId: prev.layout.anchorLandId, landIds: [...prev.layout.landIds] },
            waitMinutes,
        };
    }
    if (id) registerLayout(id, reservation.layout, nowMs);
    return { reservation, expiredLayout: null, waitMinutes };
}

module.exports = {
    selectFutureLayoutReservation,
    reserveFutureLayoutWithTimeout,
    getReserveMaxWaitMin,
    getRegisteredLayout,
    registerLayout,
    clearRegisteredLayout,
    resetRegisteredLayouts,
};
