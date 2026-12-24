/**
 * 以薯换福（活动组 2026111707 / 主活动 2026111708）store。
 *
 * 接口来自 core/src/services/activity-center/yishuhuanfu.ts：
 * - GET  /api/activity-center/yishuhuanfu                 活动快照（只读）
 * - GET  /api/activity-center/yishuhuanfu/catalog         兑换目录（cmd 97）
 * - GET  /api/activity-center/yishuhuanfu/records         收购记录（cmd 95）
 * - GET  /api/activity-center/yishuhuanfu/shop            本人铺子行情（cmd 92，只读）
 * - GET  /api/activity-center/yishuhuanfu/friends         好友铺子比价（cmd 92 批量）
 * - POST /api/activity-center/yishuhuanfu/{seed/claim,sell,exchange,quote/refresh,commission/claim,share}
 *
 * 与本项目其它活动 store 一致：用账号 + 代际双校验防陈旧响应；写操作失败后
 * 置 needsRefresh，必须重新读取才能继续提交。所有 int64 一律按字符串处理，
 * 只在渲染时转数字，避免 Long 精度丢失。
 */
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import api from '@/api'
import { useAccountStore } from '@/stores/account'

export interface YshfAction {
  enabled: boolean
  available: boolean
  availabilityKnown: boolean
  reason?: string
}

export interface YshfCatalogEntry {
  index: number
  itemId: string | null
  name: string
  nameKnown: boolean
  price: string
  status: number
  /** 该档限购总数，对应界面「限购 x/y」的分母。 */
  limit: string
  /** 该档累计已兑换次数（cmd 97 的 6 号位）。 */
  exchanged: string
  /** 剩余可兑 = limit − exchanged，界面上要显示这一项而不是 limit。 */
  remaining: string
  /** 兼容旧字段名：等价于 exchanged。 */
  exchangedToday: string
  image: string
  exchangeable: boolean
}

export interface YshfFriendShop {
  gid: string
  name: string
  avatar: string
  level: string
  own: boolean
  price: string
  bonus: string
  totalPrice: string
  quota: string
  quotaCap: string
  quotaUsed: string
  canSell: boolean | null
  unlimited: boolean
  /** 铺子来源：own=本人 / share-key=有当天分享标识的账号。 */
  via?: string
  /** 来源账号名（历史字段，候选池改由标识决定后一般不再下发）。 */
  panelAccount?: string
  /** 这家铺子当天的分享标识（卖进去必须回传它）。 */
  shareKey?: string
  /** 标识来源：share=账号自己分享落盘 / manual=用户手填。 */
  shareKeySource?: string
  /** 是否已有当天标识。false 时只能看价、不能卖。 */
  shareKeyKnown?: boolean
}

export interface YshfRecord {
  timestamp: string
  gid: string
  count: string
  total: string
  name: string
  avatar: string
  level: string
  commission: string
}

export interface YshfActivity {
  groupId: string
  activityId: string
  name: string
  startTime: number | null
  endTime: number | null
  rules: string[]
  active: boolean
  serverTime: string
  shop: {
    gid: string
    price: string
    priceKnown: boolean
    quoteTime: string
    selfPrice: string
    bonus: string
    estimatedPrice: string | null
    quota: string | null
    quotaCap: string
    quotaUsed: string | null
  }
  seed: { id: string, name: string, image: string, balance: string | null, balanceKnown: boolean }
  sweetPotato: { id: string, name: string, image: string, balance: string | null, balanceKnown: boolean }
  luckCoin: { id: string, name: string, image: string, balance: string | null, balanceKnown: boolean }
  catalog: YshfCatalogEntry[]
  catalogLoaded: boolean
  commission: { pending: string, claimable: boolean, flag: string }
  balanceError: string
  balanceStale: boolean
  daily: {
    dateKey: string
    seedClaimed: boolean
    shared: boolean
    sharedToday: boolean
    /** 今天的分享标识是否已落盘：false 时「分享」仍可点，用来把标识补回来。 */
    shareKeySaved: boolean
  }
  actions: {
    claimSeed: YshfAction
    sell: YshfAction
    share: YshfAction
    exchange: YshfAction
  }
}

const ACTIVITY_API = '/api/activity-center/yishuhuanfu'

function isRecord(value: unknown): value is Record<string, any> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
function record(value: unknown): Record<string, any> {
  return isRecord(value) ? value : {}
}
function records(value: unknown): Record<string, any>[] {
  return Array.isArray(value) ? value.filter(isRecord) : []
}
function text(...values: unknown[]): string {
  for (const value of values) {
    if (value === null || value === undefined)
      continue
    const s = String(value).trim()
    if (s)
      return s
  }
  return ''
}
function bool(...values: unknown[]): boolean {
  for (const value of values) {
    if (value === true || value === 1 || value === '1' || value === 'true')
      return true
    if (value === false || value === 0 || value === '0' || value === 'false')
      return false
  }
  return false
}
function finiteNumber(value: unknown): number {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}
function toMs(value: unknown): number | null {
  if (value === null || value === undefined || value === '')
    return null
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0)
    return null
  return n < 1e12 ? n * 1000 : n
}
function normalizeAction(container: Record<string, any>, key: string): YshfAction {
  const value = record(container[key])
  return {
    enabled: bool(value.enabled),
    available: bool(value.available),
    availabilityKnown: bool(value.availabilityKnown, value.availability_known),
    reason: text(value.reason),
  }
}
function normalizeItem(value: unknown): { id: string, name: string, image: string } {
  const item = record(value)
  return { id: text(item.id, item.item_id), name: text(item.name), image: text(item.image) }
}
function normalizeCatalogEntry(entry: Record<string, any>): YshfCatalogEntry {
  const limit = text(entry.limit, '0')
  // 后端 2026-11-28 起把 6 号位解成 exchanged 并直接给出 remaining；
  // 老缓存没有 remaining 时按 limit − exchanged 兜一次，避免界面显示满额。
  const exchanged = text(entry.exchanged, entry.exchangedToday, entry.exchanged_today, '0')
  // 兜底计算不能信任服务端一定是数字串，BigInt('') / BigInt('x') 会直接抛。
  const toBig = (value: string) => (/^\d+$/.test(value) ? BigInt(value) : 0n)
  const remaining = text(entry.remaining) || (
    toBig(limit) > toBig(exchanged) ? (toBig(limit) - toBig(exchanged)).toString() : '0'
  )
  return {
    index: finiteNumber(entry.index),
    itemId: entry.itemId === null || entry.itemId === undefined ? null : text(entry.itemId),
    name: text(entry.name),
    nameKnown: bool(entry.nameKnown, entry.name_known),
    price: text(entry.price),
    status: finiteNumber(entry.status),
    limit,
    exchanged,
    remaining,
    exchangedToday: exchanged,
    image: text(entry.image),
    // 后端没带 exchangeable 时按可兑处理，价格够不够由渲染层再判一次。
    exchangeable: entry.exchangeable === null || entry.exchangeable === undefined
      ? true
      : bool(entry.exchangeable),
  }
}
function normalizeActivity(value: unknown): YshfActivity | null {
  if (!isRecord(value))
    return null
  const raw = value
  const shop = record(raw.shop)
  const daily = record(raw.daily)
  const commission = record(raw.commission)
  const seed = record(raw.seed)
  const potato = record(raw.sweetPotato)
  const coin = record(raw.luckCoin)
  const actions = record(raw.actions)
  const ruleContent: unknown = isRecord(raw.rules) ? raw.rules.paragraphs : raw.rules
  const ruleParagraphs = typeof ruleContent === 'string' ? ruleContent.split(/\n+/) : ruleContent
  const balanceOf = (item: Record<string, any>) => item.balance === null || item.balance === undefined
    ? null
    : text(item.balance)
  const knownOf = (item: Record<string, any>) => bool(item.balanceKnown, item.balance_known)
  return {
    groupId: text(raw.groupId, raw.group_id),
    activityId: text(raw.activityId, raw.activity_id),
    name: text(raw.name, '以薯换福'),
    startTime: toMs(raw.startTime ?? raw.start_time),
    endTime: toMs(raw.endTime ?? raw.end_time),
    rules: Array.isArray(ruleParagraphs)
      ? ruleParagraphs.filter((rule): rule is string => typeof rule === 'string').map(rule => rule.trim()).filter(Boolean)
      : [],
    active: bool(raw.active),
    serverTime: text(raw.serverTime, raw.server_time),
    shop: {
      gid: text(shop.gid),
      price: text(shop.price),
      priceKnown: bool(shop.priceKnown, shop.price_known),
      quoteTime: text(shop.quoteTime, shop.quote_time),
      selfPrice: text(shop.selfPrice, shop.self_price),
      bonus: text(shop.bonus),
      estimatedPrice: shop.estimatedPrice === null || shop.estimatedPrice === undefined
        ? null
        : text(shop.estimatedPrice),
      quota: shop.quota === null || shop.quota === undefined ? null : text(shop.quota),
      quotaCap: text(shop.quotaCap, shop.quota_cap),
      quotaUsed: shop.quotaUsed === null || shop.quotaUsed === undefined ? null : text(shop.quotaUsed),
    },
    seed: { ...normalizeItem(seed), balance: balanceOf(seed), balanceKnown: knownOf(seed) },
    sweetPotato: { ...normalizeItem(potato), balance: balanceOf(potato), balanceKnown: knownOf(potato) },
    luckCoin: { ...normalizeItem(coin), balance: balanceOf(coin), balanceKnown: knownOf(coin) },
    catalog: records(raw.catalog).map(normalizeCatalogEntry),
    catalogLoaded: bool(raw.catalogLoaded, raw.catalog_loaded),
    commission: {
      pending: text(commission.pending),
      claimable: bool(commission.claimable),
      flag: text(commission.flag),
    },
    balanceError: text(raw.balanceError, raw.balance_error),
    balanceStale: bool(raw.balanceStale, raw.balance_stale),
    daily: {
      dateKey: text(daily.dateKey, daily.date_key),
      seedClaimed: bool(daily.seedClaimed, daily.seed_claimed),
      shared: bool(daily.shared),
      sharedToday: bool(daily.sharedToday, daily.shared_today, daily.quoteGeneratedToday, daily.quote_generated_today),
      shareKeySaved: bool(daily.shareKeySaved, daily.share_key_saved),
    },
    actions: {
      claimSeed: normalizeAction(actions, 'claimSeed'),
      sell: normalizeAction(actions, 'sell'),
      share: normalizeAction(actions, 'share'),
      exchange: normalizeAction(actions, 'exchange'),
    },
  }
}
function responsePayload(data: unknown): unknown {
  const value = record(data)
  return 'data' in value ? value.data : value
}
function errorMessage(error: any, fallback: string): string {
  return text(error?.response?.data?.error, error?.message) || fallback
}

export const useYishuHuanfuStore = defineStore('yishuhuanfu', () => {
  const accountStore = useAccountStore()
  const state = ref<YshfActivity | null>(null)
  const catalog = ref<YshfCatalogEntry[]>([])
  const recordsList = ref<YshfRecord[]>([])
  const friendShops = ref<YshfFriendShop[]>([])
  const friendScanAt = ref(0)
  const notes = ref({ catalog: '', records: '', friends: '' })
  const loading = ref(false)
  const pending = ref('')
  const error = ref('')
  const needsRefresh = ref(false)
  const loadingCatalog = ref(false)
  const loadingRecords = ref(false)
  const loadingFriends = ref(false)

  let accountId = ''
  let generation = 0
  let inflightLoad: Promise<boolean> | null = null
  let loadSeq = 0
  const catalogAccountId = ref('')
  const recordsAccountId = ref('')
  const friendsAccountId = ref('')

  const walletKnown = computed(() => {
    const value = state.value
    if (!value)
      return false
    return value.sweetPotato.balance !== null && value.luckCoin.balance !== null
  })
  const sweetPotatoCount = computed(() => Number(state.value?.sweetPotato.balance || '0'))
  const luckCoinBalance = computed(() => Number(state.value?.luckCoin.balance || '0'))

  function isCurrent(targetId: string, gen: number) {
    return targetId === accountId && gen === generation && targetId === String(accountStore.currentAccount?.id ?? '')
  }
  function headers(id: string) {
    return { 'x-account-id': id }
  }
  function clear() {
    generation++
    state.value = null
    catalog.value = []
    recordsList.value = []
    friendShops.value = []
    friendScanAt.value = 0
    notes.value = { catalog: '', records: '', friends: '' }
    loading.value = false
    pending.value = ''
    error.value = ''
    needsRefresh.value = false
    loadingCatalog.value = false
    loadingRecords.value = false
    loadingFriends.value = false
    catalogAccountId.value = ''
    recordsAccountId.value = ''
    friendsAccountId.value = ''
    inflightLoad = null
    accountId = ''
  }

  async function load(id: string, force = false): Promise<boolean> {
    const targetId = String(id || '').trim()
    if (!targetId)
      return false
    if (targetId !== accountId) {
      clear()
      accountId = targetId
    }
    const gen = generation
    // 普通轮询可复用非强制在途读取；force（手动刷新/写后回读）必须发起新请求，避免复用写前发出的旧 GET。
    if (!force && inflightLoad)
      return inflightLoad
    const seq = ++loadSeq
    const isLatestLoad = () => seq === loadSeq
    loading.value = true
    const run = (async () => {
      try {
        const { data } = await api.get(ACTIVITY_API, { headers: headers(targetId) })
        if (!isCurrent(targetId, gen) || !isLatestLoad() || !data?.ok) {
          if (isCurrent(targetId, gen) && isLatestLoad() && !data?.ok)
            error.value = text(data?.error) || '以薯换福数据加载失败'
          return false
        }
        const incoming = normalizeActivity(responsePayload(data.data))
        if (!incoming) {
          if (isCurrent(targetId, gen) && isLatestLoad())
            error.value = '以薯换福数据格式异常'
          return false
        }
        // 快照不携带 cmd 97 目录：保留上一次已加载的真实档位，避免轮询把目录闪回骨架。
        if (catalog.value.length && catalogAccountId.value === targetId) {
          incoming.catalog = catalog.value
          incoming.catalogLoaded = true
        }
        state.value = incoming
        needsRefresh.value = false
        error.value = ''
        // 快照里的目录只是骨架，进入页面后再单独拉一次真实档位与限购。
        if (force || (!catalog.value.length && catalogAccountId.value !== targetId))
          void loadCatalog(targetId)
        void loadShop(targetId)
        void loadRecords(targetId)
        return true
      }
      catch (err: any) {
        if (isCurrent(targetId, gen) && isLatestLoad())
          error.value = errorMessage(err, '以薯换福数据加载失败')
        return false
      }
      finally {
        if (isCurrent(targetId, gen) && isLatestLoad())
          loading.value = false
      }
    })()
    inflightLoad = run
    try {
      return await run
    }
    finally {
      if (inflightLoad === run)
        inflightLoad = null
    }
  }

  async function loadCatalog(id: string) {
    const targetId = String(id || '').trim()
    if (!targetId || loadingCatalog.value)
      return false
    if (catalogAccountId.value !== targetId) {
      catalog.value = []
      notes.value.catalog = ''
      catalogAccountId.value = ''
    }
    const gen = generation
    catalogAccountId.value = targetId
    loadingCatalog.value = true
    try {
      const { data } = await api.get(`${ACTIVITY_API}/catalog`, { headers: headers(targetId), skipErrorToast: true } as any)
      if (gen !== generation || catalogAccountId.value !== targetId)
        return false
      const payload = record(responsePayload(data?.data))
      catalog.value = records(payload.catalog).map(normalizeCatalogEntry)
      notes.value.catalog = text(payload.message)
      if (state.value && isCurrent(targetId, gen)) {
        state.value = {
          ...state.value,
          catalog: catalog.value,
          catalogLoaded: true,
          actions: { ...state.value.actions, exchange: state.value.actions.exchange },
        }
      }
      return true
    }
    catch (err: any) {
      if (gen === generation && catalogAccountId.value === targetId)
        notes.value.catalog = errorMessage(err, '兑换目录加载失败')
      return false
    }
    finally {
      if (gen === generation && catalogAccountId.value === targetId)
        loadingCatalog.value = false
    }
  }

  async function loadRecords(id: string, force = false) {
    const targetId = String(id || '').trim()
    if (!targetId || loadingRecords.value)
      return false
    if (recordsAccountId.value !== targetId) {
      recordsList.value = []
      notes.value.records = ''
      recordsAccountId.value = ''
    }
    if (!force && recordsAccountId.value === targetId && recordsList.value.length)
      return true
    const gen = generation
    recordsAccountId.value = targetId
    loadingRecords.value = true
    try {
      const { data } = await api.get(`${ACTIVITY_API}/records`, { headers: headers(targetId), skipErrorToast: true } as any)
      if (gen !== generation || recordsAccountId.value !== targetId)
        return false
      const payload = record(responsePayload(data?.data))
      recordsList.value = records(payload.records).map(entry => ({
        timestamp: text(entry.timestamp),
        gid: text(entry.gid),
        count: text(entry.count),
        total: text(entry.total),
        name: text(entry.name),
        avatar: text(entry.avatar),
        level: text(entry.level),
        commission: text(entry.commission),
      }))
      notes.value.records = text(payload.message)
      return true
    }
    catch (err: any) {
      if (gen === generation && recordsAccountId.value === targetId)
        notes.value.records = errorMessage(err, '收购记录加载失败')
      return false
    }
    finally {
      if (gen === generation && recordsAccountId.value === targetId)
        loadingRecords.value = false
    }
  }

  async function loadShop(id: string) {
    const targetId = String(id || '').trim()
    if (!targetId || !state.value)
      return false
    const gen = generation
    try {
      const { data } = await api.get(`${ACTIVITY_API}/shop`, { headers: headers(targetId), skipErrorToast: true } as any)
      if (gen !== generation || !isCurrent(targetId, gen) || !state.value)
        return false
      const payload = record(responsePayload(data?.data))
      if (payload.quota === null || payload.quota === undefined)
        return false
      state.value = {
        ...state.value,
        shop: {
          ...state.value.shop,
          quota: text(payload.quota),
          quotaCap: text(payload.quotaCap, payload.quota_cap, state.value.shop.quotaCap),
          quotaUsed: payload.quotaUsed === null || payload.quotaUsed === undefined
            ? null
            : text(payload.quotaUsed),
        },
      }
      return true
    }
    catch {
      return false
    }
  }

  /**
   * 查任意 GID 的铺子行情（cmd 92）：蜜薯可卖给陌生人，不必先加好友。
   * 返回结构与比价列表一致，复用同一套渲染；按 GID 记回执，改号后调用方自行丢弃旧提示。
   */
  async function queryShopQuote(id: string, gid: string): Promise<YshfFriendShop | null> {
    const targetId = String(id || '').trim()
    const targetGid = String(gid || '').trim()
    if (!targetId || !/^\d+$/.test(targetGid))
      return null
    try {
      const { data } = await api.get(`${ACTIVITY_API}/shop`, {
        headers: headers(targetId),
        params: { friendGid: targetGid },
        skipErrorToast: true,
      } as any)
      if (!isCurrent(targetId, generation) || !data?.ok)
        return null
      const payload = record(responsePayload(data?.data))
      const shop = record(payload.shop)
      const price = text(payload.price)
      const bonus = text(payload.bonus)
      return {
        gid: text(shop.gid, payload.targetGid, targetGid),
        name: text(shop.name),
        avatar: text(shop.avatar),
        level: text(shop.level),
        own: bool(payload.own),
        price,
        bonus,
        totalPrice: text(payload.totalPrice, payload.total_price, price),
        quota: text(payload.quota),
        quotaCap: text(payload.quotaCap, payload.quota_cap),
        quotaUsed: text(payload.quotaUsed, payload.quota_used),
        canSell: payload.canSell === null || payload.canSell === undefined ? null : bool(payload.canSell, payload.can_sell),
        unlimited: bool(payload.own),
        via: 'manual',
        // 2026-11-28 起查/卖好友铺子都要带对方当天的分享标识，没标识时后端直接报错。
        shareKey: text(payload.shareKey, payload.share_key),
        shareKeyKnown: payload.shareKeyKnown === undefined ? bool(payload.own) : bool(payload.shareKeyKnown, payload.share_key_known),
      }
    }
    catch { return null }
  }

  async function scanFriendShops(id: string, force = false) {
    const targetId = String(id || '').trim()
    if (!targetId || loadingFriends.value)
      return false
    if (friendsAccountId.value !== targetId) {
      friendShops.value = []
      friendScanAt.value = 0
      notes.value.friends = ''
      friendsAccountId.value = ''
    }
    const gen = generation
    friendsAccountId.value = targetId
    loadingFriends.value = true
    try {
      const { data } = await api.get(`${ACTIVITY_API}/friends`, {
        headers: headers(targetId),
        params: force ? { force: 1 } : {},
        skipErrorToast: true,
      } as any)
      if (gen !== generation || friendsAccountId.value !== targetId)
        return false
      const payload = record(responsePayload(data?.data))
      friendShops.value = records(payload.shops).map((entry) => {
        const price = text(entry.price)
        const bonus = text(entry.bonus)
        const totalPrice = text(entry.totalPrice, entry.total_price)
          || String(Number(price || '0') + Number(bonus || '0'))
        return {
          gid: text(entry.gid),
          name: text(entry.name),
          avatar: text(entry.avatar),
          level: text(entry.level),
          own: bool(entry.own),
          price,
          bonus,
          totalPrice,
          quota: text(entry.quota),
          quotaCap: text(entry.quotaCap, entry.quota_cap),
          quotaUsed: text(entry.quotaUsed, entry.quota_used),
          canSell: entry.canSell === undefined || entry.canSell === null ? null : bool(entry.canSell, entry.can_sell),
          unlimited: bool(entry.unlimited) || bool(entry.own),
          via: text(entry.via),
          panelAccount: text(entry.panelAccount, entry.panel_account),
          // 比价只会列「有当天标识、能查能卖」的铺子；这两项用于卡片上标出标识来源，
          // 以及万一后端降级下发时把「缺标识只能看价」这条说明显示出来。
          shareKey: text(entry.shareKey, entry.share_key),
          shareKeySource: text(entry.shareKeySource, entry.share_key_source),
          shareKeyKnown: entry.shareKeyKnown === undefined
            ? true
            : bool(entry.shareKeyKnown, entry.share_key_known),
        }
      })
      friendScanAt.value = finiteNumber(payload.scannedAt ?? payload.scanned_at) || Date.now()
      const scanned = finiteNumber(payload.scanned)
      const failed = finiteNumber(payload.failed)
      notes.value.friends = text(payload.friendListError, payload.friend_list_error)
        || text(payload.message)
        || (scanned === 0
          ? '没有可查询的铺子'
          : `已扫描 ${friendShops.value.length} 个铺子${failed ? `，${failed} 个查询失败` : ''}`)
      return true
    }
    catch (err: any) {
      if (gen === generation && friendsAccountId.value === targetId)
        notes.value.friends = errorMessage(err, '好友铺子比价失败')
      return false
    }
    finally {
      if (gen === generation && friendsAccountId.value === targetId)
        loadingFriends.value = false
    }
  }

  /**
   * 补录好友铺子的分享标识。
   *
   * 2026-11-28 起 cmd 92/93 都要回传对方当天的 {gid, share_key}，服务端只认分享卡片
   * 里那串 UUID，且没有按 gid 反查的接口：面板里的账号自己分享会自动落盘，面板外的
   * 真人好友只能把对方发的链接/标识贴进来一次（当天有效）。
   */
  async function importShareKey(id: string, gid: string, raw: string) {
    const targetId = String(id || '').trim()
    const targetGid = String(gid || '').trim()
    if (!targetId)
      return false
    if (!/^\d+$/.test(targetGid)) {
      error.value = '请填写铺子主人的 GID'
      return false
    }
    if (pending.value)
      return false
    pending.value = 'share-key/import'
    error.value = ''
    try {
      const { data } = await api.post(
        `${ACTIVITY_API}/share-key/import`,
        { gid: targetGid, text: raw },
        { headers: headers(targetId) },
      )
      if (!data?.ok)
        throw new Error(text(data?.error, '分享标识没能写入'))
      // 标识变了 = 可卖铺子清单变了，立刻重扫一次，用户不用自己再点「重新比价」。
      await scanFriendShops(targetId, true)
      return true
    }
    catch (err: any) {
      error.value = errorMessage(err, '导入分享标识失败')
      return false
    }
    finally {
      pending.value = ''
    }
  }

  /** 把一家铺子移出比价池（删掉它当天的标识存档，对方下次分享会自动回来）。 */
  async function forgetShareKey(id: string, gid: string) {
    const targetId = String(id || '').trim()
    const targetGid = String(gid || '').trim()
    if (!targetId || !/^\d+$/.test(targetGid) || pending.value)
      return false
    pending.value = 'share-key/forget'
    error.value = ''
    try {
      const { data } = await api.post(
        `${ACTIVITY_API}/share-key/forget`,
        { gid: targetGid },
        { headers: headers(targetId) },
      )
      if (!data?.ok)
        throw new Error(text(data?.error, '移除失败'))
      await scanFriendShops(targetId, true)
      return true
    }
    catch (err: any) {
      error.value = errorMessage(err, '移出比价失败')
      return false
    }
    finally {
      pending.value = ''
    }
  }

  async function operate(action: string, body: Record<string, unknown> = {}, id = accountId) {
    const targetId = String(id || '').trim()
    if (!targetId || pending.value)
      return false
    if (needsRefresh.value && (action === 'sell' || action === 'exchange')) {
      error.value = '请先刷新核对最新余额与额度，再执行出售或兑换'
      return false
    }
    const gen = generation
    pending.value = action
    error.value = ''
    try {
      const { data } = await api.post(`${ACTIVITY_API}/${action}`, body, { headers: headers(targetId) })
      if (!isCurrent(targetId, gen))
        return false
      if (!data?.ok) {
        const businessError: any = new Error(text(data?.error, '操作失败'))
        businessError.businessRejected = true
        throw businessError
      }
      // 写操作只发一次，绝不因超时重试猜结果；必须成功重读到权威快照才算确认成功。
      const loaded = await load(targetId, true)
      if (loaded === false || !isCurrent(targetId, gen)) {
        if (isCurrent(targetId, gen)) {
          error.value = '请求已提交，但余额/额度刷新失败，请先刷新核对'
          needsRefresh.value = true
        }
        return false
      }
      return true
    }
    catch (err: any) {
      if (isCurrent(targetId, gen)) {
        error.value = errorMessage(err, '操作失败')
        // 业务明确拒绝代表写请求未执行，不锁 needsRefresh；网络超时等不确定结果才需要刷新核对。
        needsRefresh.value = !err?.businessRejected
      }
      return false
    }
    finally {
      if (isCurrent(targetId, gen))
        pending.value = ''
    }
  }

  return {
    state,
    catalog,
    recordsList,
    friendShops,
    friendScanAt,
    notes,
    loading,
    pending,
    error,
    needsRefresh,
    loadingCatalog,
    loadingRecords,
    loadingFriends,
    walletKnown,
    sweetPotatoCount,
    luckCoinBalance,
    load,
    loadCatalog,
    loadRecords,
    loadShop,
    queryShopQuote,
    scanFriendShops,
    importShareKey,
    forgetShareKey,
    operate,
    clear,
  }
})
