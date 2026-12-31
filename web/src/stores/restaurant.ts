import { defineStore } from 'pinia'
import { ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'

/**
 * 餐厅玩法（1.19 新玩法）面板状态。
 * 所有接口由后端 core/src/services/restaurant.ts / restaurant-activity.ts 提供，
 * 协议字段来源与风险说明见 docs/restaurant-protocols.md。
 */

function accountHeaders(accountId: string) {
  return { timeout: 45000, headers: { 'x-account-id': accountId } }
}

export const useRestaurantStore = defineStore('restaurant', () => {
  const accountId = ref('')
  const overview = ref<any>(null)
  const activity = ref<any>(null)
  let generation = 0
  let overviewRequest = 0
  const dishCatalog = ref<any>(null)
  const loading = ref(false)
  const activityLoading = ref(false)
  const dishCatalogLoading = ref(false)
  const actionLoading = ref('')
  const error = ref('')
  const actionError = ref('')

  function setAccount(id: string) {
    const next = String(id || '').trim()
    if (accountId.value !== next) {
      reset()
      accountId.value = next
    }
  }

  function reset() {
    overview.value = null
    activity.value = null
    generation++
    accountId.value = ''
    loading.value = false
    activityLoading.value = false
    dishCatalogLoading.value = false
    actionLoading.value = ''
    dishCatalog.value = null
    error.value = ''
    actionError.value = ''
  }

  async function fetchOverview(account?: string) {
    const acc = String(account || accountId.value || '').trim()
    if (!acc)
      return
    setAccount(acc)
    const current = generation
    const request = ++overviewRequest
    loading.value = true
    error.value = ''
    try {
      const { data } = await api.get('/api/restaurant/overview', { ...accountHeaders(acc), skipErrorToast: true })
      if (current !== generation || request !== overviewRequest)
        return
      if (data?.ok) {
        overview.value = data.data
        if (dishCatalog.value?.dishes && data.data?.recipes?.length) {
          const progress = new Map<number, any>(data.data.recipes.map((r: any) => [r.recipeId, r]))
          for (const dish of dishCatalog.value.dishes) {
            const recipe = progress.get(dish.recipeId)
            if (recipe) {
              dish.status = recipe.status
              dish.trialPassed = recipe.trialPassed
            }
          }
        }
      }
      else {
        error.value = getApiErrorMessage(data, '读取餐厅数据失败')
      }
    }
    catch (err: any) {
      if (current === generation && request === overviewRequest)
        error.value = getApiErrorMessage(err, '读取餐厅数据失败')
    }
    finally {
      if (current === generation && request === overviewRequest)
        loading.value = false
    }
  }

  async function fetchActivity(account?: string) {
    const acc = String(account || accountId.value || '').trim()
    if (!acc)
      return
    if (acc !== accountId.value || activityLoading.value)
      return
    const current = generation
    activityLoading.value = true
    try {
      const { data } = await api.get('/api/restaurant/activity', { ...accountHeaders(acc), skipErrorToast: true })
      if (current !== generation)
        return
      if (data?.ok)
        activity.value = data.data
    }
    catch {
      // 活动面板失败不覆盖主概览错误
    }
    finally {
      if (current === generation)
        activityLoading.value = false
    }
  }

  async function fetchDishCatalog(account?: string) {
    const acc = String(account || accountId.value || '').trim()
    if (!acc)
      return
    if (acc !== accountId.value || dishCatalogLoading.value)
      return
    const current = generation
    dishCatalogLoading.value = true
    try {
      const { data } = await api.get('/api/restaurant/dish-catalog', { ...accountHeaders(acc), skipErrorToast: true })
      if (current !== generation)
        return
      if (data?.ok)
        dishCatalog.value = data.data
    }
    catch {
      // 目录读取失败不阻断其它页面
    }
    finally {
      if (current === generation)
        dishCatalogLoading.value = false
    }
  }

  async function refreshAll(account?: string, withActivity = true) {
    await fetchOverview(account)
    if (withActivity && (!account || account === accountId.value) && overview.value?.available)
      await fetchActivity(account)
  }

  async function runAction(key: string, path: string, body: Record<string, unknown> = {}, account?: string) {
    const acc = String(account || accountId.value || '').trim()
    if (!acc || acc !== accountId.value || actionLoading.value)
      return null
    const current = generation
    actionLoading.value = key
    actionError.value = ''
    try {
      const { data } = await api.post(path, body, { ...accountHeaders(acc), skipErrorToast: true })
      if (current !== generation)
        return null
      if (!data?.ok)
        actionError.value = getApiErrorMessage(data, '操作失败')
      return data?.ok ? data.data : null
    }
    catch (err: any) {
      if (current === generation)
        actionError.value = getApiErrorMessage(err, '操作失败')
      return null
    }
    finally {
      if (current === generation) {
        await refreshAll(acc, activity.value !== null)
        if (current === generation)
          actionLoading.value = ''
      }
    }
  }

  return {
    accountId,
    overview,
    activity,
    dishCatalog,
    loading,
    activityLoading,
    dishCatalogLoading,
    actionLoading,
    error,
    actionError,
    setAccount,
    reset,
    fetchOverview,
    fetchActivity,
    fetchDishCatalog,
    refreshAll,
    runAction,
  }
})
