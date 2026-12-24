import { defineStore } from 'pinia'
import { ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'

export type RanchView = 'overview' | 'mall' | 'animals' | 'facilities' | 'lab' | 'decor' | 'shop' | 'market' | 'bag' | 'tasks' | 'illustrated' | 'friends' | 'activities' | 'cans'
export interface RanchItem { id: number, name: string, count: string, image: string }
export interface RanchQuote {
  action: string
  label: string
  costs: Array<{ resourceKey: string, amount: string }>
  costItems: RanchItem[]
  rewards: RanchItem[]
  expected: { signature: string }
  skipped: boolean
  count: number
  message?: string
}

export interface RanchOperationResult {
  status: 'confirmed' | 'skipped' | 'partial'
  snapshot?: any
  notice?: string
  completed?: number
  bucketRemainingSeconds?: string
  autoProduced?: number
  autoProductionNotice?: string
  refreshRequired?: boolean
  sceneRestored?: boolean
}

const QUOTE_LABELS: Record<string, string> = {
  buy: '购买商品',
  exchange: '集市兑换',
  buyMall: '购买礼包',
  feed: '喂养动物',
  produce: '动物生产',
  harvest: '收获产物',
  clean: '清理栏舍',
  addGrass: '补充牧草',
  upgrade: '升级设施',
  activateFacility: '解锁设施',
  activateShed: '解锁棚',
  release: '放生动物',
  sell: '出售产物',
  useCan: '添加罐头',
  useItem: '使用道具',
  place: '放养幼崽',
  research: '动物培育',
  claimIllustrated: '领取图鉴奖励',
  placeDecor: '放置装扮',
  recallDecor: '收回装扮',
  claimDecorReward: '领取装扮礼包',
  reportEntry: '牧场成长上报',
  acknowledge: '核对操作结果',
}

export const useRanchStore = defineStore('ranch', () => {
  const state = ref<any>(null)
  /** 当前 state 数据对应的视图名：跨页签切换时用来判断本视图数据是否已就绪。 */
  const stateView = ref<RanchView | ''>('')
  const loading = ref(false)
  const busy = ref(false)
  /** 正在报价的动作中文名/标识：非空且 busy 时页面展示常驻报价横幅。 */
  const quoting = ref('')
  const error = ref('')
  const notice = ref('')
  const noticeTone = ref<'success' | 'info' | 'warning'>('success')
  const lastResultStatus = ref<string>('')
  const receivedAt = ref(0)
  let pending: { key: string, request: Promise<void> } | null = null
  // 视图读取代际与写操作代际彻底分离：刷新视图绝不使进行中的 quote/submit 失效或跳过 busy 复位。
  let viewGeneration = 0
  let mutationSeq = 0
  let backgroundSeq = 0
  let quoteAbortController: AbortController | null = null
  let owner = ''
  // 记录最近一次读取的页面参数，操作确认后按原视图刷新。
  let lastQuery: { accountId: string, view: RanchView, shopId?: number, hostGid?: string } | null = null
  const accountMatches = (id: string) => id === owner && String(localStorage.getItem('current_account_id') || '') === id
  const currentView = (id: string, version: number) => accountMatches(id) && version === viewGeneration
  const currentWrite = (id: string, seq: number) => accountMatches(id) && seq === mutationSeq

  function reset(accountId = '') {
    pending = null
    quoteAbortController?.abort()
    quoteAbortController = null
    viewGeneration++
    mutationSeq++
    backgroundSeq++
    owner = accountId
    lastQuery = null
    state.value = null
    stateView.value = ''
    loading.value = false
    busy.value = false
    quoting.value = ''
    error.value = ''
    notice.value = ''
    noticeTone.value = 'success'
    lastResultStatus.value = ''
  }

  async function load(accountId: string, view: RanchView, shopId?: number, hostGid?: string) {
    if (owner !== accountId)
      reset(accountId)
    const key = JSON.stringify([accountId, view, shopId, hostGid])
    if (pending?.key === key)
      return pending.request
    const request = fetchView(accountId, view, shopId, hostGid)
    pending = { key, request }
    try {
      await request
    }
    finally {
      if (pending?.request === request)
        pending = null
    }
  }

  async function fetchView(accountId: string, view: RanchView, shopId?: number, hostGid?: string) {
    const version = ++viewGeneration
    lastQuery = { accountId, view, shopId, hostGid }
    loading.value = true
    error.value = ''
    try {
      const response = await api.get('/api/ranch', { params: { view, shopId, hostGid }, headers: { 'x-account-id': accountId }, timeout: 45000, skipErrorToast: true } as any)
      if (!response.data?.ok)
        throw new Error(response.data?.error || '牧场数据读取失败')
      if (currentView(accountId, version)) {
        const next = response.data.data
        // 好友详情刷新（带 hostGid）保留已加载的好友列表，避免展开好友后列表字段丢失。
        if (view === 'friends' && hostGid && state.value?.friends && !next?.friends)
          state.value = { ...state.value, ...next, friends: state.value.friends }
        else
          state.value = next
        stateView.value = view
        receivedAt.value = response.data.data?.cachedAt ?? Date.now()
      }
    }
    catch (cause) {
      if (currentView(accountId, version))
        error.value = getApiErrorMessage(cause, '牧场数据读取失败')
    }
    finally {
      if (currentView(accountId, version))
        loading.value = false
    }
  }

  async function reload(accountId: string, overrides?: { hostGid?: string }) {
    const query = lastQuery
    if (query && query.accountId === accountId)
      await load(query.accountId, query.view, query.shopId, overrides?.hostGid ?? query.hostGid)
  }

  /** 用户主动取消正在等待的报价请求：中止网络请求并在 finally 中复位 busy/quoting，不报错误横幅。 */
  function cancelQuote() {
    quoteAbortController?.abort()
  }

  async function quote(accountId: string, action: string, input: Record<string, unknown>, options: { quiet?: boolean, background?: boolean } = {}): Promise<RanchQuote | null> {
    if (options.background) {
      // 后台静默任务不占用全局 busy/quoting，也不递增前台写代际，绝不阻塞浏览。
      if (busy.value || owner !== accountId)
        return null
      try {
        const response = await api.post(`/api/ranch/${action}/quote`, input, { headers: { 'x-account-id': accountId }, timeout: 45000, skipErrorToast: true } as any)
        if (!response.data?.ok || owner !== accountId)
          return null
        return response.data.data
      }
      catch {
        return null
      }
    }
    if (busy.value || loading.value || owner !== accountId)
      return null
    const seq = ++mutationSeq
    const controller = new AbortController()
    quoteAbortController = controller
    busy.value = true
    quoting.value = QUOTE_LABELS[action] || action
    error.value = ''
    notice.value = ''
    try {
      const response = await api.post(`/api/ranch/${action}/quote`, input, { headers: { 'x-account-id': accountId }, timeout: 45000, skipErrorToast: true, signal: controller.signal } as any)
      if (!response.data?.ok)
        throw new Error(response.data?.error || '操作条件读取失败')
      return currentWrite(accountId, seq) && !controller.signal.aborted ? response.data.data : null
    }
    catch (cause: any) {
      const aborted = controller.signal.aborted || cause?.code === 'ERR_CANCELED' || cause?.name === 'CanceledError'
      if (currentWrite(accountId, seq) && !options.quiet && !aborted)
        error.value = getApiErrorMessage(cause, '操作条件读取失败')
      return null
    }
    finally {
      // 与视图刷新解耦：只要没有更新的写请求或账号切换，必须复位 busy 与 quoting。
      if (quoteAbortController === controller)
        quoteAbortController = null
      if (seq === mutationSeq) {
        busy.value = false
        quoting.value = ''
      }
    }
  }

  /** quiet：后台上报类操作只确认结果，不弹出完成提示、不写入全局错误横幅。 */
  async function submit(accountId: string, action: string, input: Record<string, unknown>, confirmation: { expected: RanchQuote['expected'] } | { direct: true }, options: { quiet?: boolean, background?: boolean } = {}): Promise<RanchOperationResult | null> {
    if (options.background) {
      // 后台静默写操作不占全局 busy，也不递增前台写代际。
      if (busy.value || owner !== accountId)
        return null
      const bgSeq = ++backgroundSeq
      try {
        const response = await api.post(`/api/ranch/${action}`, { ...input, ...confirmation }, { headers: { 'x-account-id': accountId }, timeout: 45000, skipErrorToast: true } as any)
        if (!response.data?.ok)
          return null
        const result: RanchOperationResult = response.data.data
        if (owner === accountId && bgSeq === backgroundSeq && result.snapshot) {
          state.value = { ...state.value, ...result.snapshot }
          receivedAt.value = Date.now()
        }
        return owner === accountId ? result : null
      }
      catch {
        return null
      }
    }
    if (busy.value || owner !== accountId)
      return null
    const seq = ++mutationSeq
    busy.value = true
    error.value = ''
    notice.value = ''
    try {
      const response = await api.post(`/api/ranch/${action}`, { ...input, ...confirmation }, { headers: { 'x-account-id': accountId }, timeout: 45000, skipErrorToast: true } as any)
      if (!response.data?.ok)
        throw new Error(response.data?.error || '牧场操作未完成')
      if (!currentWrite(accountId, seq))
        return null
      const result: RanchOperationResult = response.data.data
      if (result.snapshot)
        state.value = { ...state.value, ...result.snapshot }
      if (result.snapshot)
        receivedAt.value = Date.now()
      const partialNotice = /部分完成|已完成\s*\d+\s*\/\s*\d+\s*项/.test(result.notice || '')
      const isPartial = result.status !== 'skipped' && (result.status === 'partial' || partialNotice || result.sceneRestored === false)
      lastResultStatus.value = result.status === 'skipped' ? 'skipped' : isPartial ? 'partial' : 'success'
      noticeTone.value = result.status === 'skipped' ? 'info' : isPartial ? 'warning' : 'success'
      if (!options.quiet)
        notice.value = result.notice || (result.status === 'skipped' ? '当前没有可操作项目' : isPartial ? '部分操作已完成，请刷新核对' : '操作完成')
      return result
    }
    catch (cause) {
      if (currentWrite(accountId, seq) && !options.quiet)
        error.value = getApiErrorMessage(cause, '牧场操作未完成，请刷新核对')
      return null
    }
    finally {
      if (seq === mutationSeq)
        busy.value = false
    }
  }

  async function execute(accountId: string, action: string, input: Record<string, unknown>, expected: RanchQuote['expected'], options: { quiet?: boolean, background?: boolean } = {}) {
    const result = await submit(accountId, action, input, { expected }, options)
    return !!result && result.status !== 'skipped'
  }

  function executeDirect(accountId: string, action: string, input: Record<string, unknown>) {
    return submit(accountId, action, input, { direct: true }, { quiet: true })
  }

  async function runManualPatrol(accountId: string) {
    const response = await api.post('/api/ranch/manual-patrol', {}, {
      headers: { 'x-account-id': accountId },
      skipErrorToast: true,
    } as any)
    if (!response.data?.ok)
      throw new Error(response.data?.error || '手动巡查启动失败')
    return response.data.data
  }

  function clearError() {
    error.value = ''
  }

  return { state, stateView, loading, busy, quoting, error, notice, noticeTone, lastResultStatus, receivedAt, load, reload, quote, submit, execute, executeDirect, runManualPatrol, cancelQuote, clearError, reset }
})
