const rootKeys = [
  'plantingStrategy',
  'preferredSeedId',
  'plantOrderRandom',
  'plantDelaySeconds',
  'stealDelaySeconds',
  'stealMatureDelayMinutes',
  'stealBlacklist',
  'fertilizerBuyOrganicCount',
  'fertilizerBuyOrganicThresholdHours',
  'fertilizerBuyNormalCount',
  'fertilizerBuyNormalThresholdHours',
  'fertilizerBuyCheckIntervalMinutes',
  'bagSeedPriority',
  'bagSeedMultiLandReservationEnabled',
  'bagSeedLandTypes',
  'bagSeedDefaultLandTypes',
  'bagSeedFallbackStrategy',
  'plantingLandOverrides',
  'twoByTwoRegion',
  'kickoutRelogin',
  'kickoutDelayMinutes',
  'friendQuietHours',
  'friendStealQuietHours',
  'emailClaimHour',
  'autoAcceptFriendMinLevel',
  'autoAcceptRequireOwnLevel',
  'autoAcceptHarvestStealEnabled',
  'autoAcceptHarvestStealHarvest',
  'autoAcceptHarvestStealSteal',
  'friendItemAutoPlaceGids',
  'friendItemAutoPlaceItemIds',
  'friendItemAutoPlaceIntervalMinutes',
  'goldenBugKeepCount',
  'goldenBugRoundLimit',
]

const intervalKeys = ['farmMin', 'farmMax', 'friendMin', 'friendMax']

const ROOT_FIELD_LABELS = {
  plantingStrategy: '种植策略',
  preferredSeedId: '优先种植种子',
  plantOrderRandom: '种植顺序随机',
  plantDelaySeconds: '种植延迟',
  stealDelaySeconds: '偷菜延迟',
  stealMatureDelayMinutes: '偷菜成熟后延迟',
  stealBlacklist: '偷菜黑名单',
  fertilizerBuyOrganicCount: '有机化肥购买数量',
  fertilizerBuyOrganicThresholdHours: '有机化肥触发阈值',
  fertilizerBuyNormalCount: '无机化肥购买数量',
  fertilizerBuyNormalThresholdHours: '无机化肥触发阈值',
  fertilizerBuyCheckIntervalMinutes: '化肥检测间隔',
  bagSeedPriority: '背包种子优先顺序',
  bagSeedMultiLandReservationEnabled: '多格种子预留土地',
  bagSeedLandTypes: '背包种子土地限制',
  bagSeedDefaultLandTypes: '默认种植土地',
  bagSeedFallbackStrategy: '第二优先策略',
  plantingLandOverrides: '土地类型种子覆盖',
  twoByTwoRegion: '二乘二区域设置',
  kickoutRelogin: '被顶号后自动顶回',
  kickoutDelayMinutes: '顶回延迟',
  friendQuietHours: '好友静默时段',
  friendStealQuietHours: '偷菜独立静默时段',
  emailClaimHour: '自动邮箱领取时间',
  autoAcceptFriendMinLevel: '自动通过好友最低等级',
  autoAcceptRequireOwnLevel: '好友申请不低于自己等级',
  autoAcceptHarvestStealEnabled: '好友申请收偷比过滤',
  autoAcceptHarvestStealHarvest: '收偷比收获值',
  autoAcceptHarvestStealSteal: '收偷比偷菜值',
  friendItemAutoPlaceGids: '自动投放道具好友名单',
  friendItemAutoPlaceItemIds: '自动投放道具清单',
  friendItemAutoPlaceIntervalMinutes: '自动投放扫描间隔',
  goldenBugKeepCount: '黄金虫保留数量',
  goldenBugRoundLimit: '黄金虫轮次上限',
  'intervals.farmMin': '农场巡查最小间隔',
  'intervals.farmMax': '农场巡查最大间隔',
  'intervals.friendMin': '好友任务最小间隔',
  'intervals.friendMax': '好友任务最大间隔',
}

const AUTOMATION_FIELD_LABELS = {
  farm: '自动种植收获',
  farm_harvest_tiangong: '自动收获天工作物',
  farm_push: '推送触发巡田',
  task: '自动做任务',
  sell: '自动卖果实',
  friend: '自动好友互动',
  friend_auto_accept: '自动通过好友申请',
  land_upgrade: '自动升级土地',
  friend_steal: '自动偷菜',
  friend_help: '自动帮忙',
  friend_bad: '自动捣乱',
  friend_help_exp_limit: '经验满不帮忙',
  friend_help_protect_dog_ignore_exp_limit: '护主犬经验满仍帮忙',
  pet_food_auto_buy: '狗粮不足时自动购买',
  pet_food_auto_feed: '自动投喂狗粮',
  friend_item_auto_place: '自动投放道具',
  close_friend_auto_reward: '自动领取密友升级奖励',
  close_friend_auto_enabled: '好友互动自动化（密友玩法）',
  close_friend_auto_interval_minutes: '密友互动执行间隔',
  close_friend_auto_place_item: '对选定好友放互动道具',
  close_friend_auto_claim_reward: '领取互动/等级提升奖励',
  close_friend_auto_gids: '密友互动好友名单',
  fertilizer_gift: '自动填充化肥',
  fertilizer_buy_organic: '自动购买有机化肥',
  fertilizer_buy_normal: '自动购买无机化肥',
  fertilizer: '施肥策略',
  fertilizer_multi_season: '多季补肥',
  fertilizer_land_types: '施肥土地范围',
  fertilizer_smart_seconds: '快成熟判定秒数',
  skip_own_weed_bug: '巡田时跳过一键务农',
  skip_auto_social_cleanup: '巡田时保留农场放置道具',
  show_manual_fertilizer: '显示手动施肥按钮',
  mystery_shop_auto_buy: '神秘商人自动购买',
  mystery_shop_allow_gold: '神秘商人允许金币',
  mystery_shop_allow_coupon: '神秘商人允许点券',
  mystery_shop_allow_gold_bean: '神秘商人允许金豆豆',
  mystery_shop_allow_diamond: '神秘商人允许钻石',
  mystery_shop_arrival_notify: '神秘商人到货提醒',
  mystery_shop_purchase_notify: '神秘商人购买提醒',
}

export class BulkSaveCancelledError extends Error {
  constructor(message = '批量保存已取消') {
    super(message)
    this.name = 'BulkSaveCancelledError'
  }
}

function createVerificationError(message, fields, code) {
  const error = new Error(message)
  error.code = code
  error.savedToServer = true
  error.mismatchFields = [...fields]
  return error
}

function isBulkCancelled(options) {
  return typeof options?.shouldCancel === 'function' && Boolean(options.shouldCancel())
}

function throwIfCancelled(options) {
  if (isBulkCancelled(options))
    throw new BulkSaveCancelledError()
}

export function formatBulkMismatchField(field) {
  const key = String(field || '')
  if (key.startsWith('automation.')) {
    const subKey = key.slice('automation.'.length)
    const label = AUTOMATION_FIELD_LABELS[subKey]
    return label ? `自动化（${label}）` : '自动化相关设置'
  }
  if (ROOT_FIELD_LABELS[key])
    return ROOT_FIELD_LABELS[key]
  if (key.startsWith('intervals.'))
    return '巡查/好友间隔设置'
  return '账号相关设置'
}

function formatMismatchList(fields) {
  const labels = [...new Set(fields.map(formatBulkMismatchField))]
  return labels.join('、')
}

function cloneValue(value) {
  if (Array.isArray(value))
    return value.map(cloneValue)
  if (value && typeof value === 'object') {
    const copy = {}
    for (const [key, nested] of Object.entries(value))
      copy[key] = cloneValue(nested)
    return copy
  }
  return value
}

function pick(source, keys) {
  const result = {}
  for (const key of keys) {
    if (Object.hasOwn(source || {}, key) && source[key] !== undefined)
      result[key] = cloneValue(source[key])
  }
  return result
}

function matchesExpected(expected, actual) {
  if (Array.isArray(expected)) {
    return Array.isArray(actual)
      && expected.length === actual.length
      && expected.every((value, index) => matchesExpected(value, actual[index]))
  }
  if (expected && typeof expected === 'object') {
    if (!actual || typeof actual !== 'object' || Array.isArray(actual))
      return false
    return Object.entries(expected).every(([key, value]) => (
      Object.hasOwn(actual, key) && matchesExpected(value, actual[key])
    ))
  }
  return Object.is(expected, actual)
}

function normalizeSettingsSnapshot(snapshot) {
  return {
    ...snapshot,
    plantingStrategy: snapshot?.plantingStrategy ?? snapshot?.strategy,
    preferredSeedId: snapshot?.preferredSeedId ?? snapshot?.preferredSeed,
  }
}

function collectMismatches(expected, actualSnapshot, requireComplete = true) {
  const actual = normalizeSettingsSnapshot(actualSnapshot)
  const mismatches = []
  for (const key of Object.keys(expected)) {
    if (key === 'automation')
      continue
    if (!Object.hasOwn(actual, key)) {
      if (requireComplete)
        mismatches.push(key)
      continue
    }
    if (!matchesExpected(expected[key], actual[key])) {
      if (key === 'intervals' && expected.intervals && actual.intervals && typeof actual.intervals === 'object') {
        for (const subKey of Object.keys(expected.intervals)) {
          if (!Object.hasOwn(actual.intervals, subKey) || !matchesExpected(expected.intervals[subKey], actual.intervals[subKey]))
            mismatches.push(`intervals.${subKey}`)
        }
      }
      else {
        mismatches.push(key)
      }
      continue
    }
  }
  for (const [key, value] of Object.entries(expected.automation || {})) {
    if (!actual.automation || typeof actual.automation !== 'object' || !Object.hasOwn(actual.automation, key)) {
      if (requireComplete || Object.hasOwn(actual, 'automation'))
        mismatches.push(`automation.${key}`)
      continue
    }
    if (!matchesExpected(value, actual.automation[key]))
      mismatches.push(`automation.${key}`)
  }
  return mismatches
}

function assertApiSettingsResponse(response, stage) {
  if (response?.data?.ok !== true || !response.data.data)
    throw new Error(response?.data?.error || `${stage}失败`)
  return response.data.data
}

/** 只复制策略、自动化与本仓库已知的账号级设置，并核对目标账号保存结果。 */
export async function saveBulkAccountSettings(api, accountId, sourceConfig, options = {}) {
  // 只在写入开始前响应取消；一旦开始写入则完成保存与回读核对，避免把已写入账号误报为未处理。
  throwIfCancelled(options)
  const requestConfig = { headers: { 'x-account-id': accountId } }
  assertApiSettingsResponse(
    await api.get('/api/settings', requestConfig),
    '读取目标账号配置',
  )
  const payload = pick(sourceConfig, rootKeys)
  const intervals = pick(sourceConfig.intervals, intervalKeys)
  if (Object.keys(intervals).length)
    payload.intervals = intervals
  payload.automation = cloneValue(sourceConfig.automation || {})

  const saveResponse = await api.post('/api/settings/save', payload, requestConfig)
  const saveData = saveResponse?.data
  if (saveData?.saved !== true || !saveData.data)
    throw new Error(saveData?.error || '服务端未确认保存配置')

  const saveMismatches = collectMismatches(payload, saveData.data)
  if (saveMismatches.length) {
    throw createVerificationError(
      `保存快照字段不一致：${formatMismatchList(saveMismatches)}`,
      saveMismatches,
      'BULK_SAVE_SNAPSHOT_MISMATCH',
    )
  }

  const targetAfter = assertApiSettingsResponse(
    await api.get('/api/settings', requestConfig),
    '回读目标账号配置',
  )
  const readbackMismatches = collectMismatches(payload, targetAfter, false)
  if (readbackMismatches.length) {
    throw createVerificationError(
      `保存后回读字段不一致：${formatMismatchList(readbackMismatches)}`,
      readbackMismatches,
      'BULK_READBACK_MISMATCH',
    )
  }

  const unconfirmed = saveData.unconfirmed === true || saveData.status === 'unconfirmed'
  return {
    saved: true,
    workerConfirmed: saveData.confirmed === true,
    status: unconfirmed ? 'unconfirmed' : saveData.status === 'stopped' ? 'stopped' : 'confirmed',
    warning: unconfirmed
      ? saveData.error || '配置已保存，但运行中的账号尚未确认应用'
      : saveData.status === 'stopped' ? '配置已保存，账号停止时将在下次启动生效' : '',
  }
}

/** 按顺序把设置批量写入多个账号，支持进度回调、取消后续保存与失败分类汇总。 */
export async function saveBulkAccountSettingsBatch(api, accounts, sourceConfig, options = {}) {
  const list = Array.isArray(accounts) ? accounts : []
  const total = list.length
  const successes = []
  const failures = []
  const warnings = []
  let unconfirmedCount = 0
  let stoppedCount = 0
  let cancelled = false

  for (let index = 0; index < list.length; index++) {
    if (isBulkCancelled(options)) {
      cancelled = true
      break
    }
    const item = list[index]
    const accountId = String(item && typeof item === 'object' ? item.id ?? '' : item ?? '')
    const accountName = String(
      (item && typeof item === 'object' ? item.name || item.nick || item.id : '') || accountId || `第 ${index + 1} 个账号`,
    )
    if (typeof options.onProgress === 'function')
      options.onProgress(index + 1, total, accountName)

    try {
      const result = await saveBulkAccountSettings(api, accountId, sourceConfig, options)
      successes.push(accountName)
      if (result.status === 'unconfirmed')
        unconfirmedCount++
      else if (result.status === 'stopped')
        stoppedCount++
      if (result.warning)
        warnings.push(`${accountName}：${result.warning}`)
    }
    catch (error) {
      if (error?.name === 'BulkSaveCancelledError') {
        cancelled = true
        break
      }
      const kind = error?.code === 'BULK_READBACK_MISMATCH'
        ? 'readback_mismatch'
        : error?.code === 'BULK_SAVE_SNAPSHOT_MISMATCH'
          ? 'save_mismatch'
          : 'write'
      const kindLabel = kind === 'readback_mismatch'
        ? '已写入但回读校验不一致'
        : kind === 'save_mismatch'
          ? '已写入但保存校验不一致'
          : '写入失败'
      failures.push({
        name: accountName,
        reason: error?.message || '处理失败',
        kind,
        kindLabel,
      })
    }
  }

  const processed = successes.length + failures.length
  return {
    total,
    processed,
    cancelled,
    cancelledCount: Math.max(0, total - processed),
    succeededCount: successes.length,
    failedCount: failures.length,
    successes,
    failures,
    unconfirmedCount,
    stoppedCount,
    warnings,
  }
}
