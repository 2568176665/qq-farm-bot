export {};
/**
 * 低级农场 API - protobuf 请求、商店、铲除
 */

const protobuf = require('protobufjs');
const { sendMsgAsync, getUserState, networkEvents } = require('../../utils/network');
const { types } = require('../../utils/proto');
const { toLong, toNum, sleep, randomDelay, log, logWarn } = require('../../utils/utils');
const { buildLedgerAttribution } = require('../../utils/ledger-attribution');

// 操作限制更新回调 (由 friend.js 设置)
let onOperationLimitsUpdate: ((limits: any) => void) | null = null;
function setOperationLimitsCallback(callback: (limits: any) => void): void {
    onOperationLimitsUpdate = callback;
}

/**
 * 通用植物操作请求
 */
async function sendPlantRequest(
    RequestType: any,
    ReplyType: any,
    method: string,
    landIds: number[],
    hostGid: number | string,
): Promise<any> {
    const body = RequestType.encode(RequestType.create({
        land_ids: landIds,
        host_gid: toLong(hostGid),
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.plantpb.PlantService', method, body);
    return ReplyType.decode(replyBody);
}

function decodeChangedLands(replyType: any, body: Uint8Array): any {
    const reply = replyType.decode(body);
    if (reply.land?.length) networkEvents.emit('ownFarmLandsUpdated', reply.land);
    return reply;
}

async function getAllLands(): Promise<any> {
    const forecast = require('../level-forecast');
    const revision = forecast.getLandForecastRevision();
    const body = types.AllLandsRequest.encode(types.AllLandsRequest.create({})).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.plantpb.PlantService', 'AllLands', body);
    const reply = types.AllLandsReply.decode(replyBody);
    forecast.rememberLandForecast(reply.lands, getUserState(), revision);
    networkEvents.emit('ownFarmLandsUpdated', reply.lands, true);
    // 更新操作限制
    if (reply.operation_limits && onOperationLimitsUpdate) {
        onOperationLimitsUpdate(reply.operation_limits);
    }
    return reply;
}

/**
 * 只刷新指定地块，不强求全量 AllLands。
 * 抓包请求为 host_gid + packed land_ids，两个场景字段固定显式编码为 0；
 * 回包仅包含本次刷新的土地。
 */
async function refreshLands(
    landIds: number[],
    hostGid?: number | string,
): Promise<any> {
    const targetIds: number[] = [...new Set<number>((Array.isArray(landIds) ? landIds : [])
        .map((id: any) => toNum(id))
        .filter((id: number) => id > 0))];
    if (targetIds.length === 0) throw new Error('需要至少一个有效的土地 ID');

    const state = getUserState();
    const targetHostGid: number | string = hostGid === undefined || hostGid === null || hostGid === ''
        ? state.gid
        : hostGid;
    const body = types.RefreshLandsRequest.encode(types.RefreshLandsRequest.create({
        host_gid: toLong(targetHostGid),
        land_ids: targetIds.map((id: number) => toLong(id)),
        field_3: 0,
        field_4: 0,
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.plantpb.PlantService', 'RefreshLands', body);
    const reply = types.RefreshLandsReply.decode(replyBody);
    const lands: any[] = Array.isArray(reply.lands) ? reply.lands : [];
    if (lands.length > 0 && toNum(targetHostGid) === toNum(state.gid)) {
        networkEvents.emit('ownFarmLandsUpdated', lands);
    }
    return reply;
}

function collectHarvestFruitGains(items: any[]): Array<{ id: number; name: string; count: number }> {
    const { getItemById, getFruitName, getPlantByFruitId } = require('../../config/gameConfig');
    const merged = new Map<number, { id: number; name: string; count: number }>();
    for (const item of Array.isArray(items) ? items : []) {
        const id = toNum(item?.id);
        const count = toNum(item?.count);
        if (!(id > 0) || !(count > 0)) continue;
        const info = getItemById(id);
        const type = Number(info?.type) || 0;
        if (type !== 6 && type !== 17 && !getPlantByFruitId(id)) continue;
        const row = merged.get(id) || { id, name: String(info?.name || '') || getFruitName(id), count: 0 };
        row.count += count;
        merged.set(id, row);
    }
    return Array.from(merged.values());
}

async function harvest(landIds: number[], isAll = true, harvestInfo?: any[]): Promise<any> {
    const state = getUserState();
    const body = types.HarvestRequest.encode(types.HarvestRequest.create({
        land_ids: landIds,
        host_gid: toLong(state.gid),
        is_all: isAll,
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.plantpb.PlantService', 'Harvest', body, {
        ledgerAttribution: buildLedgerAttribution({
            domain: 'farm',
            defaultSource: '自家农场',
            action: 'harvest',
            detail: `收获 ${landIds.length} 块土地`,
            summaryAction: '收获作物',
            method: 'PlantService.Harvest',
            direction: 'none',
        }),
    });
    const reply = decodeChangedLands(types.HarvestReply, replyBody);
    if (reply.land?.length) {
        try {
            require('../operation-ledger').recordHarvest({
                harvestCount: reply.land.length,
                harvestInfo: (Array.isArray(harvestInfo) ? harvestInfo : []).map((info: any) => ({
                    landId: toNum(info.landId),
                    plantId: toNum(info.plantId),
                    name: info.name,
                    exp: toNum(info.exp),
                    ...(toNum(info.fruitNum) > 0 ? { fruitNum: toNum(info.fruitNum) } : {}),
                })),
                fruitGains: collectHarvestFruitGains(reply.items),
            });
        } catch {}
    }
    return reply;
}

async function waterLand(landIds: number[]): Promise<any> {
    const state = getUserState();
    return sendPlantRequest(types.WaterLandRequest, types.WaterLandReply, 'WaterLand', landIds, state.gid);
}

async function farming(landIds: number[], socialEventItemIds: Array<number | string> = []): Promise<any> {
    const state = getUserState();
    const body = encodeOwnFarmingRequest(landIds, state.gid, socialEventItemIds);
    const { body: replyBody } = await sendMsgAsync('gamepb.plantpb.PlantService', 'Farming', body);
    return decodeChangedLands(types.FarmingReply, replyBody);
}

/**
 * 自家单点/一键务农。官方抓包会显式编码两个值为 0 的场景字段；不能依赖 proto3 默认省略。
 * 青蛙使坏瓶属于农场级社交事件，存在时还会以 packed int64 写入 field 5。
 * 好友帮助务农使用 field_4=2，由 friend/api.ts 单独编码。
 */
function encodeOwnFarmingRequest(
    landIds: number[],
    hostGid: number | string,
    socialEventItemIds: Array<number | string> = [],
): Uint8Array {
    const normalizedSocialEventItemIds = [...new Set(
        (Array.isArray(socialEventItemIds) ? socialEventItemIds : [])
            .map((value: number | string) => toNum(value))
            .filter((value: number) => value > 0),
    )];
    return types.FarmingRequest.encode(types.FarmingRequest.create({
        land_ids: landIds,
        host_gid: toLong(hostGid),
        field_3: 0,
        field_4: 0,
        social_event_item_ids: normalizedSocialEventItemIds.map((value: number) => toLong(value)),
    })).finish();
}

// 普通肥料 ID
const NORMAL_FERTILIZER_ID: number = 1011;
// 有机肥料 ID
const ORGANIC_FERTILIZER_ID: number = 1012;
const MAX_ORGANIC_FERTILIZE_OPERATIONS: number = 240;
const MAX_ORGANIC_FERTILIZE_ROUNDS: number = 20;

async function fertilizeOne(landId: number, fertilizerId: number = NORMAL_FERTILIZER_ID): Promise<any> {
    return fertilizeBatch([landId], fertilizerId);
}

let normalEmptyUntil = 0;

async function hasNormalFertilizer(): Promise<boolean> {
    if (Date.now() < normalEmptyUntil) return false;
    const warehouse = require('../warehouse');
    const items = warehouse.getBagItems(await warehouse.getBag());
    if (warehouse.getContainerHoursFromBagItems(items).normal > 0) return true;
    normalEmptyUntil = Date.now() + 300000;
    return false;
}

// 农作物流水：只记服务端确认成功的施肥；旁路记录出错不影响施肥。
function recordFertilizeLedger(fertilizerId: number, appliedLandIds: number[]): void {
    if (!appliedLandIds.length) return;
    try {
        require('../operation-ledger').recordFertilize({ fertilizerId, landIds: appliedLandIds });
    } catch {}
}

// 官方一键施肥：一条请求提交多个地块，每个地块只施一次。
async function fertilizeBatch(landIds: number[], fertilizerId: number, automatic = false): Promise<any> {
    if (automatic && fertilizerId === NORMAL_FERTILIZER_ID && !await hasNormalFertilizer()) return { land: [] };
    const body = types.FertilizeRequest.encode(types.FertilizeRequest.create({
        land_ids: landIds.map((landId: number) => toLong(landId)),
        fertilizer_id: toLong(fertilizerId),
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.plantpb.PlantService', 'Fertilize', body);
    const reply = decodeChangedLands(types.FertilizeReply, replyBody);
    if (reply.operation_limits && onOperationLimitsUpdate) {
        onOperationLimitsUpdate(reply.operation_limits);
    }
    const requested = new Set<number>(landIds.map(landId => toNum(landId)));
    const applied = (Array.isArray(reply.land) ? reply.land : [])
        .map((land: any) => toNum(land?.id))
        .filter((landId: number) => requested.has(landId));
    recordFertilizeLedger(fertilizerId, applied);
    return reply;
}

function getGatewayErrorCode(error: any): number {
    const fromField = toNum(error?.code ?? error?.errorCode ?? error?.error_code);
    if (fromField > 0) return fromField;
    const match = String(error?.message || '').match(/\bcode=(\d+)\b/i);
    return match ? toNum(match[1]) : 0;
}

function isSkippableFertilizeLandError(error: any): boolean {
    const code = getGatewayErrorCode(error);
    return code === 1001024 || code === 1001025;
}

/**
 * 自动施肥保留逐块执行方式；手动一键施肥使用 fertilizeBatch。
 * 游戏中拖动施肥间隔很短，这里用 50ms
 */
async function fertilize(landIds: number[], fertilizerId: number = NORMAL_FERTILIZER_ID, propagateErrors: boolean = false): Promise<number> {
    if (landIds.length && fertilizerId === NORMAL_FERTILIZER_ID && !await hasNormalFertilizer()) return 0;
    let successCount: number = 0;
    const appliedLandIds: number[] = [];
    try {
    for (const landId of landIds) {
        try {
            const body = types.FertilizeRequest.encode(types.FertilizeRequest.create({
                land_ids: [toLong(landId)],
                fertilizer_id: toLong(fertilizerId),
            })).finish();
            const { body: replyBody } = await sendMsgAsync('gamepb.plantpb.PlantService', 'Fertilize', body);
            decodeChangedLands(types.FertilizeReply, replyBody);
            successCount++;
            appliedLandIds.push(landId);
        } catch (error) {
            if (isSkippableFertilizeLandError(error)) {
                log('施肥', `第 ${landId} 块地当前不能施肥，已跳过`, {
                    module: 'farm',
                    event: '施肥',
                    result: 'skip',
                    landId,
                    code: getGatewayErrorCode(error),
                });
            } else if (propagateErrors) {
                throw error;
            } else {
                break;
            }
        }
        if (landIds.length > 1) await sleep(50);  // 50ms 间隔
    }
    } finally {
        recordFertilizeLedger(fertilizerId, appliedLandIds);
    }
    return successCount;
}

/**
 * 自动施肥批量模式：一次请求提交全部地块，返回实际生效地块数。
 * 智能施肥的普通肥与临熟催熟共用此入口，跳过不可施肥地块错误；其余错误按 propagateErrors 处理。
 */
async function fertilizeBatchAuto(
    landIds: number[],
    fertilizerId: number = NORMAL_FERTILIZER_ID,
    propagateErrors: boolean = false,
): Promise<number> {
    if (!Array.isArray(landIds) || landIds.length === 0) return 0;
    try {
        const reply = await fertilizeBatch(landIds, fertilizerId, true);
        const updated = new Set<number>((Array.isArray(reply?.land) ? reply.land : []).map(land => toNum(land?.id)));
        return landIds.filter(landId => updated.has(landId)).length;
    } catch (error) {
        if (isSkippableFertilizeLandError(error)) {
            log('施肥', '批量施肥：地块当前不能施肥，已跳过', {
                module: 'farm', event: '施肥', result: 'skip', code: getGatewayErrorCode(error),
            });
        } else if (propagateErrors) {
            throw error;
        }
        return 0;
    }
}

/**
 * 有机肥循环施肥:
 * 按地块顺序循环施肥，失败或达到单次操作上限时停止。
 */
async function fertilizeOrganicLoop(landIds: number[] | any[], propagateErrors: boolean = false): Promise<number> {
    const ids: number[] = (Array.isArray(landIds) ? landIds : []).filter(Boolean);
    if (ids.length === 0) return 0;

    let successCount: number = 0;
    let idx: number = 0;
    const appliedLandIds: number[] = [];
    const operationLimit = Math.min(
        MAX_ORGANIC_FERTILIZE_OPERATIONS,
        ids.length * MAX_ORGANIC_FERTILIZE_ROUNDS,
    );

    try {
    while (successCount < operationLimit) {
        const landId = ids[idx];
        try {
            const body = types.FertilizeRequest.encode(types.FertilizeRequest.create({
                land_ids: [toLong(landId)],
                fertilizer_id: toLong(ORGANIC_FERTILIZER_ID),
            })).finish();
            const { body: replyBody } = await sendMsgAsync('gamepb.plantpb.PlantService', 'Fertilize', body);
            decodeChangedLands(types.FertilizeReply, replyBody);
            successCount++;
            appliedLandIds.push(landId);
        } catch (error) {
            // 常见是有机肥耗尽，按需求直接停止
            if (propagateErrors) throw error;
            break;
        }

        idx = (idx + 1) % ids.length;
        await randomDelay(1000, 1500);
    }
    } finally {
        recordFertilizeLedger(ORGANIC_FERTILIZER_ID, appliedLandIds);
    }

    if (successCount >= operationLimit) {
        logWarn('施肥', `有机肥循环达到单次上限 ${operationLimit}，已停止继续请求`);
    }

    return successCount;
}

async function removePlant(landIds: number[]): Promise<any> {
    const body = types.RemovePlantRequest.encode(types.RemovePlantRequest.create({
        land_ids: landIds.map(id => toLong(id)),
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.plantpb.PlantService', 'RemovePlant', body);
    return decodeChangedLands(types.RemovePlantReply, replyBody);
}

async function upgradeLand(landId: number, ledger?: { fromLevel?: number }): Promise<any> {
    const body = types.UpgradeLandRequest.encode(types.UpgradeLandRequest.create({
        land_id: toLong(landId),
    })).finish();
    const detail = ledger?.fromLevel
        ? `土地#${landId} 升级（Lv${ledger.fromLevel} → Lv${ledger.fromLevel + 1}）`
        : `土地#${landId} 升级`;
    const { body: replyBody } = await sendMsgAsync('gamepb.plantpb.PlantService', 'UpgradeLand', body, {
        ledgerAttribution: buildLedgerAttribution({
            domain: 'farm',
            defaultSource: '自家农场',
            action: 'upgrade_land',
            detail,
            summaryAction: `土地#${landId} 升级`,
            goodsId: landId,
            method: 'PlantService.UpgradeLand',
            direction: 'out',
        }),
    });
    return types.UpgradeLandReply.decode(replyBody);
}

async function unlockLand(landId: number, doShared: boolean = false): Promise<any> {
    const body = types.UnlockLandRequest.encode(types.UnlockLandRequest.create({
        land_id: toLong(landId),
        do_shared: !!doShared,
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.plantpb.PlantService', 'UnlockLand', body, {
        ledgerAttribution: buildLedgerAttribution({
            domain: 'farm',
            defaultSource: '自家农场',
            action: 'unlock_land',
            detail: `解锁土地#${landId}`,
            summaryAction: `土地#${landId} 解锁`,
            goodsId: landId,
            method: 'PlantService.UnlockLand',
            direction: 'out',
        }),
    });
    return types.UnlockLandReply.decode(replyBody);
}

// ============ 商店 API ============

async function getShopInfo(shopId: number): Promise<any> {
    const body = types.ShopInfoRequest.encode(types.ShopInfoRequest.create({
        shop_id: toLong(shopId),
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.shoppb.ShopService', 'ShopInfo', body);
    return types.ShopInfoReply.decode(replyBody);
}

async function buyGoods(goodsId: number, num: number, price: number, ledgerAttribution?: any): Promise<any> {
    const body = types.BuyGoodsRequest.encode(types.BuyGoodsRequest.create({
        goods_id: toLong(goodsId),
        num: toLong(num),
        price: toLong(price),
    })).finish();
    const { body: replyBody } = await sendMsgAsync(
        'gamepb.shoppb.ShopService',
        'BuyGoods',
        body,
        ledgerAttribution ? { ledgerAttribution } : undefined,
    );
    return types.BuyGoodsReply.decode(replyBody);
}

// ============ 变异图鉴 ============

async function readMutantBook(): Promise<void> {
    const body: Uint8Array = types.ReadMutantBookRequest.encode(types.ReadMutantBookRequest.create({})).finish();
    await sendMsgAsync('gamepb.mutantpb.MutantService', 'ReadMutantBook', body);
}

// ============ 种植编码 ============

function encodePlantRequest(seedId: number | string, landIds: number[]): Uint8Array {
    const writer = protobuf.Writer.create();
    const itemWriter = writer.uint32(18).fork();
    itemWriter.uint32(8).int64(seedId);
    const idsWriter = itemWriter.uint32(18).fork();
    for (const id of landIds) {
        idsWriter.int64(id);
    }
    idsWriter.ldelim();
    itemWriter.ldelim();
    return writer.finish();
}

module.exports = {
    decodeChangedLands,
    setOperationLimitsCallback,
    sendPlantRequest,
    getAllLands,
    refreshLands,
    harvest,
    waterLand,
    farming,
    encodeOwnFarmingRequest,
    fertilizeOne,
    fertilizeBatch,
    fertilize,
    fertilizeBatchAuto,
    isSkippableFertilizeLandError,
    fertilizeOrganicLoop,
    removePlant,
    upgradeLand,
    unlockLand,
    getShopInfo,
    buyGoods,
    encodePlantRequest,
    readMutantBook,
};
