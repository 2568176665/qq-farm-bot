import { defineStore } from 'pinia'
import { ref, watch } from 'vue'
import api from '@/api'
import { useAccountStore } from './account'

export interface PlantBlacklistItem {
  seedId: number
  name: string
}

function getErrorText(cause: unknown, fallback: string): string {
  const err = cause as any
  const message = err?.response?.data?.error || err?.response?.data?.message || err?.error || err?.message
  return typeof message === 'string' && message.trim() ? message : fallback
}

export const usePlantBlacklistStore = defineStore('plant-blacklist', () => {
  const blacklist = ref<number[]>([])
  const loading = ref(false)
  const error = ref('')
  const loaded = ref(false)

  const account = useAccountStore()
  const url = '/api/plant-blacklist'
  let revision = 0

  watch(() => account.currentAccountId, () => {
    revision++
    blacklist.value = []
    loading.value = false
    error.value = ''
    loaded.value = false
  }, { flush: 'sync' })

  async function update(
    send: (options: { headers: Record<string, string> }) => Promise<{ data: { ok: boolean, data: number[], error?: string, message?: string } }>,
    fallbackError = '黑名单操作失败，请稍后重试',
  ) {
    const accountId = account.currentAccountId
    if (!accountId)
      return false
    const request = ++revision
    loading.value = true
    error.value = ''
    try {
      const { data } = await send({ headers: { 'x-account-id': accountId } })
      if (request !== revision)
        return false
      if (!data.ok || !Array.isArray(data.data)) {
        error.value = data.error || data.message || fallbackError
        return false
      }
      blacklist.value = data.data
      loaded.value = true
      error.value = ''
      return true
    }
    catch (cause) {
      if (request === revision)
        error.value = getErrorText(cause, fallbackError)
      // 请求错误由 API 拦截器统一提示。
      return false
    }
    finally {
      if (request === revision)
        loading.value = false
    }
  }

  const fetchBlacklist = () => update(options => api.get(url, options), '黑名单读取失败，请稍后重试')
  const addToBlacklist = (seedId: number) => update(options => api.post(url, { seedId }, options), '加入黑名单失败')
  const removeFromBlacklist = (seedId: number) => update(options => api.delete(`${url}/${seedId}`, options), '移出黑名单失败')
  const addAllToBlacklist = (seedIds: number[]) => update(options => api.post(`${url}/batch`, { seedIds }, options), '批量加入黑名单失败')
  const clearBlacklist = () => update(options => api.delete(url, options), '清空黑名单失败')
  const isBlacklisted = (seedId: number) => blacklist.value.includes(seedId)
  const toggleBlacklist = (seedId: number) => isBlacklisted(seedId) ? removeFromBlacklist(seedId) : addToBlacklist(seedId)

  return {
    blacklist,
    loading,
    error,
    loaded,
    fetchBlacklist,
    addToBlacklist,
    removeFromBlacklist,
    toggleBlacklist,
    isBlacklisted,
    addAllToBlacklist,
    clearBlacklist,
  }
})
