import { defineStore } from 'pinia'
import { ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'

/**
 * 密友（CloseFriendService）。
 *
 * 字段语义来自 2026-12-05 抓包并与游戏内「亲密详情」截图逐项对拍：
 * stats 的四个字段就是界面上的「密友天数 / 摘取作物 / 打理农场 / 道具互动」。
 * 关系类型与称谓选项由后端下发（服务端没有列表接口），页面不写死文案。
 */
export interface CloseFriendStatsDto {
  days: number
  stolenCrops: number
  farmTended: number
  itemInteractions: number
}

export interface CloseFriendDto {
  gid: string
  name: string
  avatarUrl: string
  level: number
  relationType: number
  relationTypeName: string
  relationLevel: number
  intimacy: number
  /** 抓包恒为「本级还差」，进度分母应为 intimacy + intimacyNext。 */
  intimacyNext: number
  remark: string
  stats: CloseFriendStatsDto
}

export interface CloseFriendApplicationDto {
  gid: string
  name: string
  avatarUrl: string
  level: number
  relationType: number
  relationTypeName: string
  status: number
  unread: boolean
  createdAt: number
}

export interface CloseFriendCandidateDto {
  gid: string
  name: string
  avatarUrl: string
  level: number
  intimacy: number
}

export interface CloseFriendInteractionDto {
  gid: string
  name: string
  avatarUrl: string
  level: number
  relationType: number
  relationTypeName: string
  relationLevel: number
  intimacy: number
  eventType: number
  eventLabel: string
  createdAt: number
}

export interface WeeklyIntimacyDto {
  gid: string
  /** 本周期剩余可获额度（抓包 490 / 480）。 */
  remaining: number
  limit: number
  /** 已获 = limit - remaining。 */
  gained: number
  periodStart: number
  periodEnd: number
}

export interface CloseFriendOverviewDto {
  weeklyLimit: number
  weeklies: WeeklyIntimacyDto[]
  weeklyError: string | null
  friends: { count: number, friends: CloseFriendDto[] } | null
  friendsError: string | null
  applications: { count: number, applications: CloseFriendApplicationDto[], unreadCount: number } | null
  applicationsError: string | null
  candidates: { count: number, candidates: CloseFriendCandidateDto[] } | null
  candidatesError: string | null
  interactions: { count: number, interactions: CloseFriendInteractionDto[], unread: number, page: number } | null
  interactionsError: string | null
  fetchedAt: number
  cached: boolean
}

export interface CloseFriendRelationOptionDto {
  type: number
  name: string
  /** 已由抓包或客户端配置表确证。 */
  verified: boolean
  /** 该关系最多可建立的人数（配置表 FriendIntimacyRelation.max_count）。 */
  maxCount?: number
  /** 建立该关系所需的最低亲密度（配置表 min_intimacy）。 */
  minIntimacy?: number
}

export interface CloseFriendOptionsDto {
  relations: CloseFriendRelationOptionDto[]
  remarks: Array<{ relationType: number, relationName: string, options: string[] }>
  /** 等级阈值来自 FriendIntimacyLevel：100 / 400 / 700 / 1000。 */
  levels?: Array<{ level: number, intimacyNeed: number, unlockDesc: string }>
}

export const useCloseFriendStore = defineStore('close-friend', () => {
  const overview = ref<CloseFriendOverviewDto | null>(null)
  const options = ref<CloseFriendOptionsDto | null>(null)
  const loading = ref(false)
  const error = ref('')
  const accountId = ref('')
  let requestVersion = 0
  let overviewForAccount = ''
  const overviewSequences = new Map<string, number>()
  let optionsInFlight: Promise<void> | null = null

  function isCurrent(version: number, id: string) {
    return overviewSequences.get(id) === version && accountId.value === id
  }

  /** 面板显式切换查看目标账号时才改当前展示账号；写操作后的后台重读不调用这里。 */
  function setActiveAccount(id: string) {
    const acc = String(id || '').trim()
    if (accountId.value === acc)
      return
    accountId.value = acc
    overview.value = null
    overviewForAccount = ''
    error.value = ''
    loading.value = false
    requestVersion += 1
  }

  function reset() {
    overview.value = null
    overviewForAccount = ''
    error.value = ''
    loading.value = false
    accountId.value = ''
    overviewSequences.clear()
    requestVersion += 1
  }

  /** 选项是全局静态配置，取到一次就够；失败静默，页面用兜底文案。 */
  async function fetchOptions(): Promise<void> {
    if (options.value)
      return
    if (optionsInFlight)
      return optionsInFlight
    optionsInFlight = (async () => {
      try {
        const { data } = await api.get('/api/close-friend/options')
        if (data?.ok)
          options.value = data.data as CloseFriendOptionsDto
      }
      catch {
        // 静默失败：页面仍有兜底选项可用。
      }
      finally {
        optionsInFlight = null
      }
    })()
    return optionsInFlight
  }

  /**
   * 读取指定账号概览。仅首次未设账号或显式 setActiveAccount 时改变当前展示账号；
   * 若读取期间用户已切到其它账号，迟到响应只结束本次请求，不覆盖当前账号的 overview/loading/error。
   */
  async function fetchOverview(id: string, force = false) {
    const acc = String(id || '').trim()
    if (!acc) {
      reset()
      return
    }
    if (!accountId.value)
      accountId.value = acc
    const version = (overviewSequences.get(acc) || 0) + 1
    overviewSequences.set(acc, version)
    if (accountId.value === acc) {
      if (overviewForAccount !== acc) {
        overview.value = null
        overviewForAccount = acc
      }
      loading.value = true
      error.value = ''
    }
    try {
      const { data } = await api.get('/api/close-friend', {
        headers: { 'x-account-id': acc },
        params: force ? { refresh: 'true' } : {},
        skipErrorToast: true,
      } as any)
      if (!isCurrent(version, acc))
        return
      if (!data?.ok)
        throw new Error(String(data?.error || '密友数据加载失败'))
      overview.value = data.data as CloseFriendOverviewDto
      overviewForAccount = acc
      error.value = ''
    }
    catch (cause: unknown) {
      if (!isCurrent(version, acc))
        return
      error.value = getApiErrorMessage(cause, '密友数据加载失败')
    }
    finally {
      if (isCurrent(version, acc))
        loading.value = false
    }
  }

  /** 写操作统一走这里：捕获发起时账号快照，成功后只重读该账号，失败抛给调用方提示。 */
  async function mutate(url: string, body: Record<string, unknown>): Promise<void> {
    const acc = String(accountId.value || '').trim()
    if (!acc)
      throw new Error('当前没有选中的账号')
    const { data } = await api.post(url, body, { headers: { 'x-account-id': acc }, skipErrorToast: true } as any)
    if (!data?.ok) {
      const failure: any = new Error(String(data?.error || data?.errorMessage || '密友操作失败'))
      failure.code = data?.code ?? data?.errorCode
      failure.errorCode = data?.errorCode
      throw failure
    }
    await fetchOverview(acc, true)
  }

  function apply(gid: string, relationType: number) {
    return mutate('/api/close-friend/apply', { gid, relationType })
  }

  function accept(gid: string) {
    return mutate('/api/close-friend/accept', { gid })
  }

  function reject(gid: string) {
    return mutate('/api/close-friend/reject', { gid })
  }

  function dissolve(gid: string) {
    return mutate('/api/close-friend/dissolve', { gid })
  }

  function setRemark(gid: string, remark: string) {
    return mutate('/api/close-friend/remark', { gid, remark })
  }

  /** 领取互动记录里的密友奖励（事件类型 1 = 亲密度等级提升）。 */
  function claimReward(gid: string, eventType = 1) {
    return mutate('/api/close-friend/claim-reward', { gid, eventType })
  }

  /** 把互动记录标记已读（按页，默认第 1 页；由用户查看未读或点击标为已读后调用）。 */
  async function markInteractionsViewed(page = 1): Promise<boolean> {
    const acc = String(accountId.value || '').trim()
    if (!acc)
      return false
    try {
      const { data } = await api.post('/api/close-friend/interactions/viewed', { page }, { headers: { 'x-account-id': acc }, skipErrorToast: true } as any)
      if (data?.ok) {
        await fetchOverview(acc, true)
        return true
      }
      return false
    }
    catch {
      return false
    }
  }

  /** 把密友申请标记已读（按 GID 列表，由用户查看未读或点击标为已读后调用）。 */
  async function markApplicationsViewed(gids: string[]): Promise<boolean> {
    const acc = String(accountId.value || '').trim()
    const list = (gids || []).map(gid => String(gid || '').trim()).filter(Boolean)
    if (!acc || list.length === 0)
      return false
    try {
      const { data } = await api.post('/api/close-friend/applications/viewed', { gids: list }, { headers: { 'x-account-id': acc }, skipErrorToast: true } as any)
      if (data?.ok) {
        await fetchOverview(acc, true)
        return true
      }
      return false
    }
    catch {
      return false
    }
  }

  return {
    overview,
    options,
    loading,
    error,
    accountId,
    reset,
    setActiveAccount,
    fetchOverview,
    fetchOptions,
    apply,
    accept,
    reject,
    dissolve,
    setRemark,
    claimReward,
    markInteractionsViewed,
    markApplicationsViewed,
  }
})
