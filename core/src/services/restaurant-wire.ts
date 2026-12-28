/**
 * 餐厅/新活动底层 wire 子字段提取与 camelCase DTO 转换。
 * 独立纯函数模块：不访问网络，仅依赖 protobufjs Type 解码器（通过参数注入或 utils/proto.types）。
 *
 * 为什么直接从原始字节提取 field 122 / 124 / 131 子块：
 *   - ActivityData.122 已映射为川蜀纪行的 growth_fund，爆单计划 field 122 布局不同，不能改类型；
 *   - ActivityData.124 开业大吉任务体、131 餐厅相聚完整 tiers/group_gifts 在 protobufjs 默认 decode
 *     时若未声明会被丢弃（List 与 Operate 回包原始字节里其实都带！）。
 * 直接从 wire 字节提取子块再 decode 独立 message，零字段号冲突且零数据丢失。
 */
const { toNum } = require('../utils/utils');

/** 提取 wire type = 2（length-delimited）指定字段号的全部子字节块。 */
export function getLengthDelimitedFields(buf: Buffer | Uint8Array, fieldNumber: number): Buffer[] {
    const source = Buffer.isBuffer(buf) ? buf : Buffer.from(buf || []);
    const out: Buffer[] = [];
    let pos = 0;

    function readVarint(): number {
        let value = 0;
        let shift = 0;
        let byte = 0;
        while (pos < source.length && shift <= 49) {
            byte = source[pos++];
            value += (byte & 0x7f) * Math.pow(2, shift);
            if ((byte & 0x80) === 0) return value;
            shift += 7;
        }
        throw new Error('wire varint overflow');
    }

    try {
        while (pos < source.length) {
            const tag = readVarint();
            const fn = Math.floor(tag / 8);
            const wt = tag & 7;
            if (fn <= 0) break;
            if (wt === 0) {
                readVarint();
            } else if (wt === 2) {
                const len = readVarint();
                if (len < 0 || pos + len > source.length) break;
                if (fn === fieldNumber) out.push(Buffer.from(source.subarray(pos, pos + len)));
                pos += len;
            } else if (wt === 5) {
                pos += 4;
            } else if (wt === 1) {
                pos += 8;
            } else {
                break;
            }
        }
    } catch {
        // 非预期截断字节：已提取部分有效返回
    }
    return out;
}

export function getFirstFieldData(buf: Buffer | Uint8Array, fieldNumber: number): Buffer | null {
    const list = getLengthDelimitedFields(buf, fieldNumber);
    return list.length ? Buffer.concat(list) : null;
}

/**
 * 遍历 ActivityService.List 原始回包中的 ActivityData 树（顶层 group field 1、children field 2、头 field 1）。
 * 返回所有节点（含 group 与 children），每项含解码后的 ActivityContent 与原始 ActivityData 字节。
 */
export function walkActivityListRaw(listReplyBody: Buffer, activityContentType: any, maxDepth = 4): Array<{ activity: any; raw: Buffer }> {
    const result: Array<{ activity: any; raw: Buffer }> = [];
    function visitDataBlob(dataBuf: Buffer, depth: number): void {
        if (depth > maxDepth) return;
        const headBuf = getFirstFieldData(dataBuf, 1);
        if (!headBuf) return;
        try {
            const head = activityContentType.toObject(activityContentType.decode(headBuf), { longs: String, defaults: false });
            result.push({ activity: head, raw: dataBuf });
        } catch {
            return;
        }
        for (const childBuf of getLengthDelimitedFields(dataBuf, 2)) {
            visitDataBlob(childBuf, depth + 1);
        }
    }
    for (const groupBuf of getLengthDelimitedFields(listReplyBody, 1)) {
        visitDataBlob(groupBuf, 0);
    }
    return result;
}

// ---------- 基础 DTO 转换（显式转 number/string，避免 Long 对象泄漏到 JSON） ----------

export function toItemDto(item: any): { id: number; count: number; uid?: number; isNew?: boolean } | null {
    if (!item) return null;
    const id = toNum(item.id);
    if (!id) return null;
    return {
        id,
        count: item.count !== undefined && item.count !== null ? toNum(item.count) : 0,
        ...(item.uid !== undefined && item.uid !== null && toNum(item.uid) > 0 ? { uid: toNum(item.uid) } : {}),
        ...(item.is_new !== undefined ? { isNew: Boolean(item.is_new) } : {}),
    };
}

export function toItemList(list: any): Array<{ id: number; count: number }> {
    if (!Array.isArray(list)) return [];
    return list.map(item => toItemDto(item)).filter(Boolean).map(item => ({ id: item!.id, count: item!.count }));
}

export function flattenDishSlots(dishSlots: any): any[] {
    const slots: any[] = [];
    const pushSlot = (s: any) => {
        if (!s) return;
        slots.push({
            slotId: toNum(s.slot_id),
            groupId: toNum(s.group_id),
            kind: toNum(s.kind),
            recipeId: toNum(s.recipe_id),
            stock: toNum(s.stock),
            maxStock: toNum(s.max_stock),
        });
    };
    for (const s of dishSlots?.main_slots || []) pushSlot(s);
    for (const s of dishSlots?.side_slots || []) pushSlot(s);
    slots.sort((a, b) => a.slotId - b.slotId);
    return slots;
}

export function toActiveOrderDto(order: any): any {
    return {
        orderId: toNum(order?.order_id),
        tableInstanceId: toNum(order?.table_instance_id),
        mainRecipeId: toNum(order?.main_recipe_id),
        sideRecipeId: toNum(order?.side_recipe_id),
        startMs: toNum(order?.start_ms),
        endMs: toNum(order?.end_ms),
        countParam: toNum(order?.count_param),
    };
}

export function toFurnitureDto(f: any): any {
    return {
        instanceId: toNum(f?.instance_id),
        itemId: toNum(f?.item_id),
        stateOrCount: toNum(f?.state_or_count),
        pos: f?.pos ? {
            areaType: toNum(f.pos.area_type),
            gridX: toNum(f.pos.grid_x),
            gridY: toNum(f.pos.grid_y),
            rotation: toNum(f.pos.rotation),
        } : null,
    };
}

export function toStaffDto(staff: any): any {
    return {
        slotIndex: toNum(staff?.slot_index),
        name: staff?.profile?.name || '',
        gid: staff?.profile?.gid !== undefined && staff?.profile?.gid !== null ? String(staff.profile.gid) : '',
        isNpc: Number(staff?.profile?.profile_type || (staff?.profile?.gid ? 2 : 1)) === 1,
        postType: toNum(staff?.post_type),
        expireTime: toNum(staff?.expire_time), // 秒级时间戳，0 表示常驻
        hireOptionId: toNum(staff?.hire_option_id),
        candidateId: toNum(staff?.candidate_id),
        staffInstanceUid: staff?.staff_instance_uid !== undefined && staff?.staff_instance_uid !== null
            ? String(staff.staff_instance_uid) : '',
    };
}

// ---------- 活动专属结构 DTO ----------

export function formatOpenTaskBody(body: any): any {
    const tasks = (body?.tasks || []).map((t: any) => ({
        taskId: toNum(t.task_id),
        currentValue: toNum(t.current_value),
        targetValue: toNum(t.target_value),
        state: toNum(t.state), // 1 进行中，2 可领，3 已领，4 未开放
        reward: t.reward ? { id: toNum(t.reward.id), count: toNum(t.reward.count) } : null,
        desc: String(t.desc || ''),
        dayGroup: toNum(t.day_group),
    })).sort((a: any, b: any) => a.taskId - b.taskId);
    const milestones = (body?.milestones || []).map((m: any) => ({
        id: toNum(m.id),
        pointsTarget: toNum(m.points_target),
        reward: m.reward ? { id: toNum(m.reward.id), count: toNum(m.reward.count) } : null,
        state: toNum(m.state),
    })).sort((a: any, b: any) => a.id - b.id);
    return { tasks, points: toNum(body?.points), milestones };
}

export function formatBoomOrderData(data: any): any {
    const tracks = (data?.tracks || []).map((track: any) => ({
        trackId: toNum(track?.track_id),
        unlocked: Boolean(track?.unlocked),
        level: toNum(track?.level),
        tiers: (track?.tiers || []).map((tier: any) => ({
            tierId: toNum(tier?.tier_id),
            state: toNum(tier?.state), // 1 未达成，2 可领，3 已领
            targetValue: toNum(tier?.condition?.target_value),
            currentValue: toNum(tier?.condition?.current_value),
            reached: Boolean(tier?.condition?.reached),
            rewards: toItemList(tier?.rewards),
            claimedFlag: Boolean(tier?.claimed_flag),
        })).sort((a: any, b: any) => a.tierId - b.tierId),
    })).sort((a: any, b: any) => a.trackId - b.trackId);
    return {
        points: toNum(data?.points),
        stateRef: data?.state_9 ? { field1: toNum(data.state_9.field_1), id: toNum(data.state_9.id) } : null,
        tracks,
    };
}

export function formatReunionData(data: any): any {
    const tiers = (data?.tiers || []).map((t: any) => ({
        tierId: toNum(t.tier_id),
        threshold: toNum(t.threshold),
        reward: t.reward ? { id: toNum(t.reward.id), count: toNum(t.reward.count) } : null,
        extra: t.extra ? { field1: toNum(t.extra.field_1), value: toNum(t.extra.value) } : null,
    })).sort((a: any, b: any) => a.tierId - b.tierId);
    const groupGifts = (data?.group_gifts || []).map((g: any) => ({
        groupId: toNum(g.group_id),
        reward: g.reward ? { id: toNum(g.reward.id), count: toNum(g.reward.count) } : null,
        durationSec: toNum(g.duration_sec),
    })).sort((a: any, b: any) => a.groupId - b.groupId);
    return { invited: toNum(data?.invited), tiers, groupGifts };
}
