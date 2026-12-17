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
    if (!matchesExpected(expected[key], actual[key]))
      mismatches.push(key)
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
export async function saveBulkAccountSettings(api, accountId, sourceConfig) {
  const requestConfig = { headers: { 'x-account-id': accountId } }
  assertApiSettingsResponse(
    await api.get('/api/settings', requestConfig),
    '读取目标账号配置',
  )
  const payload = pick(sourceConfig, rootKeys)
  const intervals = pick(sourceConfig.intervals, ['farmMin', 'farmMax'])
  if (Object.keys(intervals).length)
    payload.intervals = intervals
  payload.automation = cloneValue(sourceConfig.automation || {})

  const saveResponse = await api.post('/api/settings/save', payload, requestConfig)
  const saveData = saveResponse?.data
  if (saveData?.saved !== true || !saveData.data)
    throw new Error(saveData?.error || '服务端未确认保存配置')

  const saveMismatches = collectMismatches(payload, saveData.data)
  if (saveMismatches.length)
    throw new Error(`保存快照字段不一致：${saveMismatches.join('、')}`)

  const targetAfter = assertApiSettingsResponse(
    await api.get('/api/settings', requestConfig),
    '回读目标账号配置',
  )
  const readbackMismatches = collectMismatches(payload, targetAfter, false)
  if (readbackMismatches.length)
    throw new Error(`保存后回读字段不一致：${readbackMismatches.join('、')}`)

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
