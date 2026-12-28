import { defineStore } from 'pinia'
import { ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'

/**
 * 餐厅玩法（1.19 新玩法）面板状态。
 * 所有接口由后端 core/src/services/restaurant.ts / restaurant-activity.ts 提供，
 * 协议字段来源与风险说明见 docs/restaurant-protocols.md。
 */

function accountHeaders(accountId: string) {
  return { headers: { 'x-account-id': accountId } }
}

export const useRestaurantStore = defineStore('restaurant', () => {
  const accountId = ref('')
  const overview = ref<any>(null)
  const activity = ref<any>(null)
  const recipes = ref<any>(null)
  const loading = ref(false)
  const activityLoading = ref(false)
  const actionLoading = ref('')
  const error = ref('')
  const actionError = ref('')

  function setAccount(id: string) {
    accountId.value = String(id || '').trim()
  }

  function reset() {
    overview.value = null
    activity.value = null
    recipes.value = null
    error.value = ''
    actionError.value = ''
  }

  async function fetchOverview(account?: string) {
    const acc = String(account || accountId.value || '').trim()
    if (!acc)
      return
    accountId.value = acc
    loading.value = true
    error.value = ''
    try {
      const { data } = await api.get('/api/restaurant/overview', { ...accountHeaders(acc), skipErrorToast: true } as any)
      if (data?.ok)
        overview.value = data.data
      else
        error.value = getApiErrorMessage(data, '读取餐厅数据失败')
    }
    catch (err: any) {
      error.value = getApiErrorMessage(err, '读取餐厅数据失败')
    }
    finally {
      loading.value = false
    }
  }

  async function fetchActivity(account?: string) {
    const acc = String(account || accountId.value || '').trim()
    if (!acc)
      return
    activityLoading.value = true
    try {
      const { data } = await api.get('/api/restaurant/activity', { ...accountHeaders(acc), skipErrorToast: true } as any)
      if (data?.ok)
        activity.value = data.data
    }
    catch {
      // 活动面板失败不覆盖主概览错误
    }
    finally {
      activityLoading.value = false
    }
  }

  async function fetchRecipes(account?: string) {
    const acc = String(account || accountId.value || '').trim()
    if (!acc)
      return
    try {
      const { data } = await api.get('/api/restaurant/recipes', { ...accountHeaders(acc), skipErrorToast: true } as any)
      if (data?.ok)
        recipes.value = data.data
    }
    catch {
      // 菜谱列表允许静默失败，主概览已含菜谱快照
    }
  }

  async function refreshAll(account?: string) {
    await fetchOverview(account)
    if (overview.value?.available) {
      await Promise.all([fetchActivity(account), fetchRecipes(account)])
    }
  }

  async function runAction(key: string, path: string, body: Record<string, unknown> = {}, account?: string) {
    const acc = String(account || accountId.value || '').trim()
    if (!acc)
      return null
    actionLoading.value = key
    actionError.value = ''
    try {
      const { data } = await api.post(path, body, { ...accountHeaders(acc), skipErrorToast: true } as any)
      if (!data?.ok)
        actionError.value = getApiErrorMessage(data, '操作失败')
      return data?.ok ? data.data : null
    }
    catch (err: any) {
      actionError.value = getApiErrorMessage(err, '操作失败')
      return null
    }
    finally {
      actionLoading.value = ''
      await refreshAll(acc)
    }
  }

  return {
    accountId,
    overview,
    activity,
    recipes,
    loading,
    activityLoading,
    actionLoading,
    error,
    actionError,
    setAccount,
    reset,
    fetchOverview,
    fetchActivity,
    fetchRecipes,
    refreshAll,
    runAction,
  }
})
