import { defineStore } from 'pinia'
import { ref, watch } from 'vue'
import api from '@/api'
import { useAccountStore } from './account'

export interface PlantBlacklistItem {
  seedId: number
  name: string
}

export const usePlantBlacklistStore = defineStore('plant-blacklist', () => {
  const blacklist = ref<number[]>([])
  const loading = ref(false)

  const account = useAccountStore()
  const url = '/api/plant-blacklist'
  let revision = 0

  watch(() => account.currentAccountId, () => {
    revision++
    blacklist.value = []
    loading.value = false
  }, { flush: 'sync' })

  async function update(send: (options: { headers: Record<string, string> }) => Promise<{ data: { ok: boolean, data: number[] } }>) {
    const accountId = account.currentAccountId
    if (!accountId)
      return false
    const request = ++revision
    loading.value = true
    try {
      const { data } = await send({ headers: { 'x-account-id': accountId } })
      if (request !== revision || !data.ok || !Array.isArray(data.data))
        return false
      blacklist.value = data.data
      return true
    }
    catch {
      // 请求错误由 API 拦截器统一提示。
      return false
    }
    finally {
      if (request === revision)
        loading.value = false
    }
  }

  const fetchBlacklist = () => update(options => api.get(url, options))
  const addToBlacklist = (seedId: number) => update(options => api.post(url, { seedId }, options))
  const removeFromBlacklist = (seedId: number) => update(options => api.delete(`${url}/${seedId}`, options))
  const addAllToBlacklist = (seedIds: number[]) => update(options => api.post(`${url}/batch`, { seedIds }, options))
  const clearBlacklist = () => update(options => api.delete(url, options))
  const isBlacklisted = (seedId: number) => blacklist.value.includes(seedId)
  const toggleBlacklist = (seedId: number) => isBlacklisted(seedId) ? removeFromBlacklist(seedId) : addToBlacklist(seedId)

  return {
    blacklist,
    loading,
    fetchBlacklist,
    addToBlacklist,
    removeFromBlacklist,
    toggleBlacklist,
    isBlacklisted,
    addAllToBlacklist,
    clearBlacklist,
  }
})
