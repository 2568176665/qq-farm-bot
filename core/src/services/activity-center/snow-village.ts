import { activityRules } from './rules';

/**
 * 雪乡围炉（新限时活动，暂无官方协议字段/操作码）。
 * 本服务只做只读适配：
 * 1. 从 ActivityList 原始回包按名称/活动 ID 定位该活动（含子活动）；
 * 2. 输出活动头、说明与子活动时间表；
 * 3. 用通用 protobuf 线格式扫描 ActivityData，列出当前 proto 尚未定义的字段号，便于后续抓包补充。
 * 不发送任何 Operate 写请求，也不推断操作码。
 */
const SERVICE = 'gamepb.activitypb.ActivityService';
const NAME_PATTERN = /雪乡|围炉/;
// ActivityData 已定义字段（含 activity=1、children=2 与现有各活动 body）。
const KNOWN_ACTIVITY_DATA_FIELDS = new Set([
    1, 2, 102, 103, 105, 108, 109, 110, 112, 113, 114, 115, 116, 117, 118,
    119, 120, 121, 122, 130, 131, 132,
]);

interface WireField {
    field: number;
    wire: number;
    data?: Buffer;
    size: number;
}

function parseWireFields(bytes: Buffer): WireField[] {
    const fields: WireField[] = [];
    let pos = 0;
    const readVarint = () => {
        let result = 0;
        let mult = 1;
        for (let i = 0; i < 10; i++) {
            if (pos >= bytes.length) throw new Error('truncated varint');
            const b = bytes[pos++];
            result += (b & 0x7F) * mult;
            if (!(b & 0x80)) return result;
            mult *= 128;
        }
        throw new Error('varint too long');
    };
    while (pos < bytes.length) {
        const tag = readVarint();
        const field = Math.floor(tag / 8);
        const wire = tag & 7;
        if (!field) throw new Error('invalid field 0');
        if (wire === 0) {
            const start = pos;
            readVarint();
            fields.push({ field, wire, size: pos - start });
        } else if (wire === 1) {
            pos += 8;
            fields.push({ field, wire, size: 8 });
        } else if (wire === 2) {
            const len = readVarint();
            if (len > bytes.length - pos) throw new Error('truncated length-delimited field');
            const data = bytes.subarray(pos, pos + len);
            pos += len;
            fields.push({ field, wire, data, size: len });
        } else if (wire === 5) {
            pos += 4;
            fields.push({ field, wire, size: 4 });
        } else {
            throw new Error(`unsupported wire type ${wire}`);
        }
        if (pos > bytes.length) throw new Error('truncated message');
    }
    return fields;
}

export function createSnowVillageService(deps: any) {
    const { types, sendMsgAsync, getServerTimeSec, businessError, toTimeSec, toNum } = deps;

    function decodeHeader(bytes: Buffer): any {
        try {
            return types.ActivityContent.decode(bytes);
        } catch {
            return null;
        }
    }

    interface EntryNode {
        header: any;
        children: EntryNode[];
        bodyFields: Array<{ field: number; wireType: number; bytes: number }>;
    }

    function scanActivityData(bytes: Buffer): EntryNode | null {
        let fields: WireField[];
        try { fields = parseWireFields(bytes); } catch { return null; }
        const headerBytes = fields.find(item => item.field === 1 && item.wire === 2)?.data;
        const header = headerBytes ? decodeHeader(headerBytes) : null;
        if (!header) return null;
        const children = fields
            .filter(item => item.field === 2 && item.wire === 2 && item.data)
            .map(item => scanActivityData(item.data!))
            .filter((item): item is EntryNode => !!item);
        const bodyFields = fields
            .filter(item => item.field !== 1 && item.field !== 2 && !KNOWN_ACTIVITY_DATA_FIELDS.has(item.field))
            .map(item => ({ field: item.field, wireType: item.wire, bytes: item.data ? item.data.length : item.size }));
        return { header, children, bodyFields };
    }

    function scanReply(bytes: Buffer): EntryNode[] {
        let fields: WireField[];
        try { fields = parseWireFields(bytes); } catch { return []; }
        return fields
            .filter(item => item.field === 1 && item.wire === 2 && item.data)
            .map(item => scanActivityData(item.data!))
            .filter((item): item is EntryNode => !!item);
    }

    function headerInfo(header: any) {
        const id = String(toNum(header?.activity_id) || '');
        const name = String(header?.name || '').trim();
        const start = toTimeSec(header?.begin_time);
        const end = toTimeSec(header?.end_time);
        return {
            activityId: id,
            title: name || `活动 ${id}`,
            startTime: start,
            endTime: end,
            type: String(toNum(header?.type) || ''),
            rules: activityRules(header?.extra) || null,
        };
    }

    async function getSnowVillageActivity(activityId?: string) {
        const requestedId = String(activityId || '').trim();
        const body = types.ActivityListRequest.encode({ game_scene_id: 1 }).finish();
        const { body: replyBody } = await sendMsgAsync(SERVICE, 'List', body);
        const groups = scanReply(Buffer.from(replyBody));
        const matches: Array<{ group: EntryNode; node: EntryNode }> = [];
        for (const group of groups) {
            const nodes = [group, ...group.children];
            for (const node of nodes) {
                const info = headerInfo(node.header);
                if (!info.activityId) continue;
                if (requestedId ? info.activityId === requestedId : NAME_PATTERN.test(info.title)) {
                    matches.push({ group, node });
                }
            }
        }
        if (matches.length === 0) {
            throw businessError('SNOW_VILLAGE_UNAVAILABLE', '当前账号没有开放的雪乡围炉活动');
        }
        // 优先活动期内/最新开始的条目。
        const now = getServerTimeSec();
        const scored = matches.map(match => {
            const info = headerInfo(match.node.header);
            const active = (!info.startTime || info.startTime <= now) && (!info.endTime || now < info.endTime);
            return { ...match, info, active };
        }).sort((a, b) => Number(b.active) - Number(a.active) || b.info.startTime - a.info.startTime);
        const chosen = scored[0];
        const header = chosen.group.header;
        const groupInfo = headerInfo(header);
        const groupStart = groupInfo.startTime;
        const groupEnd = groupInfo.endTime;
        const children = chosen.group.children.map(child => {
            const info = headerInfo(child.header);
            const active = (!info.startTime || info.startTime <= now) && (!info.endTime || now < info.endTime);
            return {
                activityId: info.activityId,
                title: info.title,
                startTime: info.startTime || groupStart,
                endTime: info.endTime || groupEnd,
                active,
                rules: info.rules || null,
                bodyFields: child.bodyFields,
            };
        });
        // 若匹配到子活动，父条目本身的说明作为兜底；未知字段合并去重。
        const mergeFields = (lists: Array<Array<{ field: number; wireType: number; bytes: number }>>) => {
            const seen = new Set<string>();
            const out: Array<{ field: number; wireType: number; bytes: number }> = [];
            for (const list of lists) {
                for (const item of list) {
                    const key = `${item.field}:${item.wireType}`;
                    if (seen.has(key)) continue;
                    seen.add(key);
                    out.push(item);
                }
            }
            return out.sort((a, b) => a.field - b.field);
        };
        const rules = chosen.info.rules || groupInfo.rules || null;
        const active = (!groupStart || groupStart <= now) && (!groupEnd || now < groupEnd);
        return {
            activityId: chosen.info.activityId,
            groupId: String(toNum(header?.activity_id) || ''),
            title: groupInfo.title !== `活动 ${groupInfo.activityId}` && groupInfo.title ? groupInfo.title : chosen.info.title,
            serverTime: now,
            startTime: groupStart || chosen.info.startTime,
            endTime: groupEnd || chosen.info.endTime,
            active: chosen.active || active,
            rules: rules || { title: '', paragraphs: [] },
            children,
            bodyFields: mergeFields([chosen.group.bodyFields, chosen.node.bodyFields, ...chosen.group.children.map(child => child.bodyFields)]),
            readOnly: true,
            note: '雪乡围炉尚未取得操作协议抓包，当前只展示活动信息与服务端下发字段摘要，不执行自动操作。',
            started: groupStart,
        };
    }

    return { getSnowVillageActivity };
}
