import type { Socket } from 'socket.io-client'
import { useStorage } from '@vueuse/core'
import { defineStore } from 'pinia'
import { io } from 'socket.io-client'
import { computed, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import { LOG_CACHE_LIMIT } from '@/constants/log-filters'
import { useAccountStore } from '@/stores/account'
import { appendLogs, replaceLogs } from '@/utils/log-buffer'

// Define interfaces for better type checking
interface DailyGift {
  key: string
  label: string
  enabled?: boolean
  doneToday: boolean
  lastAt?: number
  completedCount?: number
  totalCount?: number
  tasks?: any[]
  currentTask?: any | null
  mode?: 'check_only' | 'auto_claim'
  checkedToday?: boolean
  checkStatus?: 'unchecked' | 'entry_available' | 'entry_unavailable' | 'already_claimed' | 'check_failed'
  canShare?: boolean | null
  isVip?: boolean | null
  hasGift?: boolean | null
  canClaim?: boolean | null
  result?: string
  lastError?: string
  scheduledHour?: number
  nextAt?: number
}

interface DailyGiftsResponse {
  date: string
  timeZone?: string
  growth: DailyGift
  gifts: DailyGift[]
  ranch?: { unlocked: boolean, gifts: Array<Partial<DailyGift> & { key: string }> }
}

export const useStatusStore = defineStore('status', () => {
  const accountStore = useAccountStore()
  const status = ref<any>(null)
  const logs = ref<any[]>([])
  // 后端聚合的真实筛选选项分布，用于动态补齐静态下拉表
  const logFacets = ref<{ modules: any[], events: any[], levels: any[] }>({ modules: [], events: [], levels: [] })
  const dailyGifts = ref<DailyGiftsResponse | null>(null)
  const dailyGiftsLoading = ref(false)
  const dailyGiftsError = ref('')
  let dailyGiftsSequence = 0
  const diamondBalance = ref<number | null>(null)
  const diamondLoading = ref(false)
  const diamondError = ref('')
  const logsError = ref('')
  const logsLoading = ref(false)
  const loading = ref(false)
  const error = ref('')
  const realtimeConnected = ref(false)
  const realtimeReconnecting = ref(false)
  const realtimeReconnectCount = ref(0)
  const serverWebBuildId = ref('')
  const realtimeLogsEnabled = ref(true)
  const currentRealtimeAccountId = ref('')
  const tokenRef = useStorage('admin_token', '')

  const currentAccountConnected = computed(() => {
    const accountId = String(accountStore.currentAccountId || '')
    return !!accountId
      && String(status.value?.accountId || '') === accountId
      && !!status.value?.connection?.connected
  })

  let socket: Socket | null = null
  let hasRealtimeConnected = false
  let reconnectDelayTimer: ReturnType<typeof setTimeout> | null = null
  let statusRequestSequence = 0
  let diamondRequestSequence = 0
  let logsRequestSequence = 0
  let latestLogsTargetKey = ''

  function normalizeStatusPayload(input: any) {
    return (input && typeof input === 'object') ? { ...input } : {}
  }

  function normalizeLogEntry(input: any) {
    const entry = (input && typeof input === 'object') ? { ...input } : {}
    const ts = Number(entry.ts) || Date.parse(String(entry.time || '')) || Date.now()
    return {
      ...entry,
      ts,
      time: entry.time || new Date(ts).toISOString().replace('T', ' ').slice(0, 19),
    }
  }

  function pushRealtimeLog(entry: any) {
    // 就地追加与裁剪：数组引用不变，依赖它的 computed 一次渲染只重算一次。
    appendLogs(logs.value, [normalizeLogEntry(entry)], LOG_CACHE_LIMIT)
  }

  function pushRealtimeLogs(entries: any[]) {
    if (!entries.length)
      return
    appendLogs(logs.value, entries.map((item: any) => normalizeLogEntry(item)), LOG_CACHE_LIMIT)
  }

  function handleRealtimeStatus(payload: any) {
    const body = (payload && typeof payload === 'object') ? payload : {}
    const accountId = String(body.accountId || '')
    if (currentRealtimeAccountId.value && accountId !== currentRealtimeAccountId.value)
      return
    if (body.status && typeof body.status === 'object') {
      statusRequestSequence++
      loading.value = false
      status.value = normalizeStatusPayload(body.status)
      error.value = ''
    }
  }

  function handleRealtimeLog(payload: any) {
    if (!realtimeLogsEnabled.value)
      return
    pushRealtimeLog(payload)
  }

  function handleRealtimeLogBatch(payload: any) {
    if (!realtimeLogsEnabled.value)
      return
    const body = (payload && typeof payload === 'object') ? payload : {}
    const list = Array.isArray(body.logs) ? body.logs : []
    pushRealtimeLogs(list)
  }

  function handleRealtimeLogsSnapshot(payload: any) {
    // 筛选启用时实时日志已暂停，全量快照会把筛选结果覆盖回全量日志，
    // 导致列表在「筛选结果」和「全部日志」之间来回跳。
    if (!realtimeLogsEnabled.value)
      return
    const body = (payload && typeof payload === 'object') ? payload : {}
    const list = Array.isArray(body.logs) ? body.logs : []
    replaceLogs(logs.value, list.map((item: any) => normalizeLogEntry(item)), LOG_CACHE_LIMIT)
  }

  function clearReconnectDelayTimer() {
    if (reconnectDelayTimer) {
      clearTimeout(reconnectDelayTimer)
      reconnectDelayTimer = null
    }
  }

  function handleReconnectAttempt() {
    if (!hasRealtimeConnected)
      return
    clearReconnectDelayTimer()
    realtimeReconnecting.value = true
  }

  function ensureRealtimeSocket() {
    if (socket)
      return socket

    socket = io('/', {
      path: '/socket.io',
      autoConnect: false,
      transports: ['websocket'],
      auth: {
        token: tokenRef.value,
      },
    })

    socket.on('connect', () => {
      clearReconnectDelayTimer()
      const wasConnected = hasRealtimeConnected
      hasRealtimeConnected = true
      if (wasConnected && !realtimeConnected.value)
        realtimeReconnectCount.value++
      realtimeConnected.value = true
      realtimeReconnecting.value = false
      if (currentRealtimeAccountId.value) {
        socket?.emit('subscribe', { accountId: currentRealtimeAccountId.value })
      }
      else {
        socket?.emit('subscribe', { accountId: 'all' })
      }
    })

    socket.on('ready', (payload: any) => {
      const id = String(payload?.webBuildId || '').trim()
      if (id)
        serverWebBuildId.value = id
    })

    socket.on('panel:version', (payload: any) => {
      const id = String(payload?.webBuildId || '').trim()
      if (id)
        serverWebBuildId.value = id
    })

    socket.on('disconnect', (reason: any) => {
      realtimeConnected.value = false
      if (hasRealtimeConnected && String(reason || '') !== 'io client disconnect' && !reconnectDelayTimer && !realtimeReconnecting.value) {
        reconnectDelayTimer = setTimeout(() => {
          reconnectDelayTimer = null
          if (!realtimeConnected.value && hasRealtimeConnected)
            realtimeReconnecting.value = true
        }, 600)
      }
    })

    socket.on('connect_error', (err) => {
      realtimeConnected.value = false
      if (hasRealtimeConnected && String(err?.message || '') !== 'Unauthorized') {
        clearReconnectDelayTimer()
        realtimeReconnecting.value = true
      }
      console.error('[realtime] 连接失败:', err.message)
    })

    socket.on('status:update', handleRealtimeStatus)
    socket.on('log:new', handleRealtimeLog)
    socket.on('log:batch', handleRealtimeLogBatch)
    socket.on('logs:snapshot', handleRealtimeLogsSnapshot)
    ;(socket.io as any)?.on?.('reconnect_attempt', handleReconnectAttempt)
    return socket
  }

  function connectRealtime(accountId: string) {
    const nextAccountId = String(accountId || '').trim()
    const accountChanged = nextAccountId !== currentRealtimeAccountId.value
    currentRealtimeAccountId.value = nextAccountId
    if (accountChanged) {
      statusRequestSequence++
      logsRequestSequence++
      diamondRequestSequence++
      status.value = null
      loading.value = false
      error.value = ''
      logsError.value = ''
      diamondError.value = ''
      diamondLoading.value = false
      logsLoading.value = false
    }
    if (!tokenRef.value)
      return

    if (nextAccountId && (accountChanged || (!status.value && !loading.value)))
      void fetchStatus(nextAccountId)

    const client = ensureRealtimeSocket()
    client.auth = {
      token: tokenRef.value,
      accountId: currentRealtimeAccountId.value || 'all',
    }

    if (client.connected) {
      client.emit('subscribe', { accountId: currentRealtimeAccountId.value || 'all' })
      return
    }
    client.connect()
  }

  function disconnectRealtime() {
    clearReconnectDelayTimer()
    hasRealtimeConnected = false
    realtimeReconnecting.value = false
    if (!socket)
      return
    socket.off('connect')
    socket.off('ready')
    socket.off('panel:version')
    socket.off('disconnect')
    socket.off('connect_error')
    socket.off('status:update', handleRealtimeStatus)
    socket.off('log:new', handleRealtimeLog)
    socket.off('log:batch', handleRealtimeLogBatch)
    socket.off('logs:snapshot', handleRealtimeLogsSnapshot)
    ;(socket.io as any)?.off?.('reconnect_attempt', handleReconnectAttempt)
    socket.disconnect()
    socket = null
    realtimeConnected.value = false
  }

  async function fetchStatus(accountId: string) {
    if (!accountId)
      return
    const sequence = ++statusRequestSequence
    loading.value = true
    try {
      const { data } = await api.get('/api/status', {
        headers: { 'x-account-id': accountId },
      })
      if (sequence !== statusRequestSequence)
        return
      if (data.ok) {
        status.value = normalizeStatusPayload(data.data)
        error.value = ''
      }
      else {
        error.value = getApiErrorMessage(data, '获取状态失败')
      }
    }
    catch (e: any) {
      if (sequence === statusRequestSequence)
        error.value = getApiErrorMessage(e, '获取状态失败')
    }
    finally {
      if (sequence === statusRequestSequence)
        loading.value = false
    }
  }

  async function fetchLogs(accountId: string, options: any = {}): Promise<boolean> {
    if (!accountId && options.accountId !== 'all')
      return false
    const targetKey = (!accountId || accountId === 'all' || options.accountId === 'all')
      ? 'all'
      : String(accountId)
    const sequence = ++logsRequestSequence
    latestLogsTargetKey = targetKey
    logsLoading.value = true

    const isCurrentRequest = () => {
      if (sequence !== logsRequestSequence || targetKey !== latestLogsTargetKey)
        return false
      if (targetKey !== 'all') {
        const activeAccountId = String(accountStore.currentAccountId || '')
        if (activeAccountId && activeAccountId !== targetKey)
          return false
      }
      return true
    }

    const params: any = { limit: 100, ...options }
    const headers: any = {}
    if (accountId && accountId !== 'all') {
      headers['x-account-id'] = accountId
    }
    else {
      params.accountId = 'all'
    }

    try {
      const { data } = await api.get('/api/logs', { headers, params })
      if (!isCurrentRequest())
        return false
      if (data?.ok && Array.isArray(data.data)) {
        logs.value = data.data
        logsError.value = ''
        return true
      }
      logsError.value = getApiErrorMessage(data, '获取日志失败')
      return false
    }
    catch (e: any) {
      if (isCurrentRequest())
        logsError.value = getApiErrorMessage(e, '获取日志失败')
      return false
    }
    finally {
      if (sequence === logsRequestSequence)
        logsLoading.value = false
    }
  }

  async function fetchLogFacets() {
    try {
      const { data } = await api.get('/api/logs/facets')
      if (data?.ok && data.data)
        logFacets.value = data.data
    }
    catch (e: any) {
      console.error(e)
    }
  }

  async function fetchDiamond(accountId: string): Promise<boolean> {
    const id = String(accountId || '').trim()
    if (!id)
      return false
    const sequence = ++diamondRequestSequence
    // 开始请求时保留上一次余额（未加载过则为 null），绝不先显示假 0。
    diamondLoading.value = true
    diamondError.value = ''

    try {
      const { data } = await api.get('/api/diamond', {
        headers: { 'x-account-id': id },
        skipErrorToast: true,
      } as any)
      const activeAccountId = String(accountStore.currentAccountId || '')
      if (sequence !== diamondRequestSequence || (activeAccountId && activeAccountId !== id))
        return false
      if (data?.ok && data.data && Number.isFinite(Number(data.data.diamond))) {
        diamondBalance.value = Math.max(0, Number(data.data.diamond))
        diamondError.value = ''
        return true
      }
      diamondError.value = getApiErrorMessage(data, '获取钻石余额失败')
      return false
    }
    catch (e) {
      if (sequence === diamondRequestSequence)
        diamondError.value = getApiErrorMessage(e, '获取钻石余额失败')
      return false
    }
    finally {
      if (sequence === diamondRequestSequence)
        diamondLoading.value = false
    }
  }

  async function fetchDailyGifts(accountId: string) {
    if (!accountId)
      return
    const sequence = ++dailyGiftsSequence
    dailyGiftsLoading.value = true
    dailyGiftsError.value = ''
    try {
      const { data } = await api.get('/api/daily-gifts', {
        headers: { 'x-account-id': accountId },
      })
      if (sequence !== dailyGiftsSequence)
        return
      if (data.ok) {
        dailyGifts.value = data.data
      }
      else {
        dailyGiftsError.value = getApiErrorMessage(data, '获取每日奖励失败')
      }
    }
    catch (e) {
      if (sequence === dailyGiftsSequence)
        dailyGiftsError.value = getApiErrorMessage(e, '获取每日奖励失败')
    }
    finally {
      if (sequence === dailyGiftsSequence)
        dailyGiftsLoading.value = false
    }
  }

  function setRealtimeLogsEnabled(enabled: boolean) {
    realtimeLogsEnabled.value = !!enabled
  }

  return {
    status,
    logs,
    logFacets,
    dailyGifts,
    dailyGiftsLoading,
    dailyGiftsError,
    diamondBalance,
    diamondLoading,
    diamondError,
    logsError,
    logsLoading,
    loading,
    error,
    realtimeConnected,
    realtimeReconnecting,
    realtimeReconnectCount,
    serverWebBuildId,
    currentAccountConnected,
    realtimeLogsEnabled,
    fetchStatus,
    fetchDiamond,
    fetchLogs,
    fetchLogFacets,
    fetchDailyGifts,
    setRealtimeLogsEnabled,
    connectRealtime,
    disconnectRealtime,
  }
})
