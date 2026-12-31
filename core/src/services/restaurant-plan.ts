/**
 * 餐厅经营自动化纯决策函数（无网络/IO 依赖，便于独立测试）。
 * 参数输入均为 camelCase DTO（由 restaurant-wire.ts / restaurant.ts 转换产生）。
 */

export const TABLE_FURNITURE_ITEM_ID = 18010001;

export function isRestaurantTaskId(id: number): boolean {
    return /^[56]\d{5}$/.test(String(id));
}
// 抓包内服务端时钟比本地抓包机快约 8 秒；结算到期订单额外给 2 秒容差（服务端按到期硬判定）。
export const DEFAULT_SERVER_CLOCK_SKEW_MS = 10000;

export interface DishSlotDto {
    slotId: number;
    groupId?: number;
    kind: number;       // 1=主菜槽(1~3)，2=配餐槽(4~6)
    recipeId: number;
    stock: number;
    maxStock: number;
}

export interface ActiveOrderDto {
    orderId: number;
    tableInstanceId: number;
    mainRecipeId: number;
    sideRecipeId: number;
    startMs: number;
    endMs: number;
    countParam: number;
}

export interface FurnitureDto {
    instanceId: number;
    itemId: number;
    pos?: { areaType: number; gridX: number; gridY: number; rotation: number } | null;
}

/** 挑选已到期（或服务端时钟下即将到期容差内）的进行中订单，返回去重后的 order_id。 */
export function selectDueOrderIds(
    orders: ActiveOrderDto[] = [],
    localNowMs: number = Date.now(),
    clockSkewMs: number = DEFAULT_SERVER_CLOCK_SKEW_MS,
    limit = 12,
): number[] {
    const due: number[] = [];
    const seen = new Set<number>();
    for (const order of orders || []) {
        const id = Number(order?.orderId);
        const endMs = Number(order?.endMs || 0);
        if (!Number.isSafeInteger(id) || id <= 0 || seen.has(id)) continue;
        if (endMs <= 0) continue;
        if (endMs <= localNowMs + Math.max(0, clockSkewMs)) {
            seen.add(id);
            due.push(id);
            if (due.length >= Math.max(1, limit)) break;
        }
    }
    return due;
}

/**
 * 从已摆放布局中找出空闲餐桌实例 ID。
 * 抓包证实：ProcessOrders 模式 A 的 table_instance_id 必须是餐桌 item_id=18010001 的实例 ID，
 * 每张餐桌同一时刻最多承接一单（ActiveOrder.table_instance_id 与之对应）。
 * 若布局数据缺失或没有空闲餐桌则返回空数组（绝不盲发实例 ID 建单）。
 */
export function selectIdleTableInstanceIds(
    furnitures: FurnitureDto[] = [],
    activeOrders: ActiveOrderDto[] = [],
    tableItemId: number = TABLE_FURNITURE_ITEM_ID,
    limit = 4,
): number[] {
    const busy = new Set<number>();
    for (const order of activeOrders || []) {
        const tid = Number(order?.tableInstanceId);
        if (Number.isFinite(tid) && tid > 0) busy.add(tid);
    }
    const idle: number[] = [];
    const seen = new Set<number>();
    for (const f of furnitures || []) {
        if (Number(f?.itemId) !== tableItemId) continue;
        const id = Number(f?.instanceId);
        if (!Number.isSafeInteger(id) || id <= 0 || busy.has(id) || seen.has(id)) continue;
        seen.add(id);
        idle.push(id);
    }
    idle.sort((a, b) => a - b);
    return idle.slice(0, Math.max(0, limit));
}

/** 补货阈值百分比归一化：0–99 整数，缺省/非法按 20（默认保留本地低库存口径；0 = 不满就补）。 */
export function normalizeRestockThresholdPercent(value: unknown): number {
    const raw = Number(value);
    if (!Number.isFinite(raw)) return 20;
    return Math.max(0, Math.min(99, Math.floor(raw)));
}

/**
 * 找出上架了菜品且库存降到补货阈值的槽位（用于决定是否需要发起补货）。
 * 阈值 0 = 只要求不满就补；阈值 N = 库存百分比 <= N 才补；满仓永远不补。
 */
export function findSlotsNeedingRestock(
    slots: DishSlotDto[] = [],
    thresholdPercent = 20,
): DishSlotDto[] {
    const threshold = normalizeRestockThresholdPercent(thresholdPercent);
    return (slots || []).filter(slot => {
        if (!slot || Number(slot.recipeId) <= 0) return false;
        const maxStock = Math.max(0, Number(slot.maxStock) || 0);
        if (maxStock <= 0) return false;
        const stock = Math.max(0, Number(slot.stock) || 0);
        if (stock >= maxStock) return false;
        if (threshold === 0) return true;
        return (stock / maxStock) * 100 <= threshold;
    });
}

/**
 * 统计爆单计划「免费轨」当前可领取档位数量。
 * 注意：抓包实测未解锁的进阶轨（track_id=2, unlocked=false）档位也会显示 state=2，
 * 但 ot=76 只发免费轨奖励。因此只看 track_id===1 的免费轨，避免被进阶轨误导空刷。
 */
export function countClaimableFreeBoomTiers(boomData: any): number {
    const tracks = Array.isArray(boomData?.tracks) ? boomData.tracks : [];
    let count = 0;
    for (const track of tracks) {
        const trackId = Number(track?.trackId);
        if (trackId !== 1) continue;
        const tiers = Array.isArray(track?.tiers) ? track.tiers : [];
        for (const tier of tiers) {
            if (Number(tier?.state) === 2) count += 1;
        }
    }
    return count;
}

/** 为模式 A 建单生成单调递增的 count_param（与官方客户端单调递增行为一致，不放大收益）。 */
export function nextOrderCountParam(activeOrders: ActiveOrderDto[] = [], cursor = 3): number {
    let maxSeen = Number(cursor) > 0 ? Number(cursor) : 3;
    for (const order of activeOrders || []) {
        const v = Number(order?.countParam) || 0;
        if (v > maxSeen) maxSeen = v;
    }
    return Math.min(100000, maxSeen + 2);
}

/** 从候选人中筛选可雇佣的 NPC 候选人（好友候选人无 npc_candidate_id，未验证其 HireStaff 入参不自动雇）。 */
export function selectNpcHireCandidates(candidates: any[] = [], postType?: number): any[] {
    return (candidates || []).filter(candidate => {
        if (Number(candidate?.candidateType) !== 1) return false;
        const cid = Number(candidate?.npcCandidateId);
        if (!Number.isSafeInteger(cid) || cid <= 0) return false;
        if (!Array.isArray(candidate?.hireOptions) || candidate.hireOptions.length === 0) return false;
        if (postType !== undefined && postType > 0 && Number(candidate?.postType) !== postType) {
            // 候选人协议内未直接下发固定 post_type（岗位在雇佣时由 post_type 参数指定），此处不硬过滤
        }
        return true;
    });
}

export function staffPlan(furniture: any[], staff: any) {
    const stoves = furniture.filter(f => f.pos && String(f.itemId).startsWith('18020001')).length;
    const capacity = staff?.maxStaffCount;
    if (!stoves || !Number.isSafeInteger(capacity) || capacity < 1) return null;
    const limit = (role: number) => staff.postCounts.find((p: any) => p.postType === role)?.unlocked;
    const guard = capacity >= 2 && limit(3) > 0 ? 1 : 0;
    const cooks = Math.min(stoves, capacity - guard, limit(1) || 0);
    if (!cooks) return null;
    const targets = [0, cooks, Math.min(capacity - guard - cooks, limit(2) || 0), guard];
    const counts = targets.map((_, role) => staff.members.filter((m: any) => m.postType === role).length);
    const role = [1, 2, 3].find(r => counts[r] < targets[r]);
    const move = staff.members.find((m: any) => m.canChangeJob && counts[m.postType] > targets[m.postType]
        && /^[1-9]\d*$/.test(m.staffInstanceUid));
    return { stoves, targets, counts, role, move };
}

/** 从好友可选课程中选最高品质（course_tier）的课程，平级选 course_id 较小者保证确定性。 */
export function chooseStudyCourse(courses: any[] = []): any | null {
    let best: any | null = null;
    for (const course of courses || []) {
        if (!Number(course?.courseId)) continue;
        if (!best
            || Number(course.courseTier) > Number(best.courseTier)
            || (Number(course.courseTier) === Number(best.courseTier) && Number(course.courseId) < Number(best.courseId))) {
            best = course;
        }
    }
    return best;
}
