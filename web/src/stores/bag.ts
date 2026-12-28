import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import { useAccountStore } from '@/stores/account'

export const useBagStore = defineStore('bag', () => {
  const allItems = ref<any[]>([])
  const originalItems = ref<any[]>([])
  const systemItems = ref<any[]>([])
  const loading = ref(false)
  const bagError = ref<string>('')
  let pendingFetch: Promise<void> | null = null
  let pendingAccountId = ''
  let itemsAccountId = ''

  function currentStoreAccountId() {
    const acc = useAccountStore()
    return String((acc.currentAccountId as { value?: string })?.value ?? acc.currentAccountId ?? '')
  }

  function clearBag() {
    allItems.value = []
    originalItems.value = []
    systemItems.value = []
    bagError.value = ''
  }

  const items = computed(() => allItems.value)

  const dashboardItems = computed(() => {
    const targetIds = new Set([1011, 1012, 3001, 3002])
    return systemItems.value.filter((it: any) => targetIds.has(Number(it.id || 0)))
  })

  function isLockTimeoutPayload(data: any) {
    return data?.code === 'AUTOMATION_LOCK_WAIT_TIMEOUT'
  }

  async function fetchBag(accountId: string) {
    if (!accountId)
      return
    const requestedId = String(accountId)
    if (pendingFetch && pendingAccountId === requestedId)
      return pendingFetch

    // 切账号后旧背包不再适用，先清掉避免失败时把上个账号的物品当成当前账号展示。
    if (itemsAccountId && itemsAccountId !== requestedId) {
      allItems.value = []
      originalItems.value = []
      systemItems.value = []
      itemsAccountId = ''
    }

    loading.value = true
    bagError.value = ''
    const request = (async () => {
      const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
      for (let attempt = 0; attempt < 2; attempt++) {
        let lockTimeout = false
        try {
          const res = await api.get('/api/bag', {
            headers: { 'x-account-id': requestedId },
            skipErrorToast: true,
      // 略大于后端 worker-manager 的 40s 预算，避免前端先于后端超时。
      timeout: 45000,
          } as any)
          if (isLockTimeoutPayload(res?.data)) {
            lockTimeout = true
          }
          else if (res?.data?.ok === true && res.data.data) {
            if (currentStoreAccountId() !== requestedId)
              return
            allItems.value = Array.isArray(res.data.data.items) ? res.data.data.items : []
            originalItems.value = Array.isArray(res.data.data.originalItems) ? res.data.data.originalItems : []
            systemItems.value = Array.isArray(res.data.data.systemItems) ? res.data.data.systemItems : []
            itemsAccountId = requestedId
            bagError.value = ''
            return
          }
          else if (currentStoreAccountId() === requestedId) {
            bagError.value = getApiErrorMessage(res?.data, '背包加载失败，请稍后重试')
            return
          }
          else {
            return
          }
        }
        catch (e: any) {
          if (isLockTimeoutPayload(e?.response?.data) || e?.code === 'AUTOMATION_LOCK_WAIT_TIMEOUT') {
            lockTimeout = true
          }
          else {
            if (currentStoreAccountId() === requestedId) {
              bagError.value = getApiErrorMessage(e, '背包加载失败，请检查网络后重试')
            }
            console.error(e)
            return
          }
        }

        if (lockTimeout) {
          // 自动化锁繁忙时保留自动重试一次；仍失败则写入 bagError 并保留旧物品。
          if (attempt === 0) {
            await sleep(1000)
            if (currentStoreAccountId() !== requestedId)
              return
            continue
          }
          if (currentStoreAccountId() === requestedId)
            bagError.value = '后台任务繁忙，请稍后重试'
        }
      }
    })()
    pendingFetch = request
    pendingAccountId = requestedId
    try {
      await request
    }
    finally {
      if (pendingFetch === request) {
        pendingFetch = null
        pendingAccountId = ''
        loading.value = false
      }
    }
  }

  async function useItem(accountId: string, itemId: number, count = 1, uid = 0) {
    const res = await api.post('/api/bag/use', { itemId, count, uid }, {
      headers: { 'x-account-id': accountId },
      skipErrorToast: true,
      // 略大于后端 worker-manager 的 40s 预算，避免前端先于后端超时。
      timeout: 45000,
    } as any)
    if (res.data && res.data.ok === false)
      res.data.error = getApiErrorMessage(res.data, '操作失败')
    return res.data
  }

  async function sellItems(accountId: string, items: Array<{ id: number, count: number, uid?: number }>) {
    const res = await api.post('/api/bag/sell', { items }, {
      headers: { 'x-account-id': accountId },
      skipErrorToast: true,
      // 略大于后端 worker-manager 的 40s 预算，避免前端先于后端超时。
      timeout: 45000,
    } as any)
    if (res.data && res.data.ok === false)
      res.data.error = getApiErrorMessage(res.data, '出售失败')
    return res.data
  }

  async function setItemsLocked(accountId: string, itemUids: number[], locked: boolean) {
    const res = await api.post('/api/bag/lock', { itemUids, locked }, {
      headers: { 'x-account-id': accountId },
      skipErrorToast: true,
      // 略大于后端 worker-manager 的 40s 预算，避免前端先于后端超时。
      timeout: 45000,
    } as any)
    if (res.data && res.data.ok === false)
      res.data.error = getApiErrorMessage(res.data, '操作失败')
    return res.data
  }

  return {
    items,
    allItems,
    originalItems,
    systemItems,
    dashboardItems,
    loading,
    bagError,
    fetchBag,
    clearBag,
    useItem,
    sellItems,
    setItemsLocked,
  }
})
