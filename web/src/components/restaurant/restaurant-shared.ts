import { useIntervalFn, useStorage } from '@vueuse/core'
import { computed, onMounted, ref, watch } from 'vue'
import { useAccountStore } from '@/stores/account'
import { useRestaurantStore } from '@/stores/restaurant'

export const RESTAURANT_ITEM_NAMES: Record<number, string> = {
  1034: '餐厅金币',
  1035: '时钟',
  1036: '餐厅点券',
  1104: '餐厅经验',
  6020: '开业摆件(6020)',
  6021: '大麦',
  6022: '满堂红',
  6023: '彩蝶迎宾',
  80041: '小份外卖',
  80042: '中份外卖',
  80043: '大份外卖',
  390001: '好友互动道具(390001)',
}

export function itemName(id: number): string {
  if (!id)
    return '-'
  return RESTAURANT_ITEM_NAMES[id] || `物品${id}`
}

export function formatNum(n: unknown): string {
  return Number(n || 0).toLocaleString('zh-CN')
}

export function stateLabel(state: number): string {
  switch (state) {
    case 1: return '进行中 / 未达成'
    case 2: return '可领取'
    case 3: return '已领取'
    case 4: return '未开放'
    default: return `状态 ${state}`
  }
}

export function recipeStatusLabel(status: number): string {
  switch (status) {
    case 0: return '暂无研究进度'
    case 1: return '待试菜'
    case 2: return '已掌握'
    case 4: return '研究中'
    default: return `状态 ${status}`
  }
}

export function isOrderDue(order: any, now: number): boolean {
  return Number(order.orderId) > 0 && Number(order.endMs) > 0 && Number(order.endMs) <= now
}

export function formatTime(ms: number): string {
  if (!ms)
    return '-'
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

export function researchProgress(recipe: any, now: number) {
  const start = Number(recipe.researchStartMs)
  const end = Number(recipe.researchEndMs)
  if (recipe.status !== 4 || !(end > start && start > 0))
    return null
  const seconds = Math.max(0, Math.ceil((end - now) / 1000))
  const percent = Math.max(0, Math.min(100, Math.floor((now - start) * 100 / (end - start))))
  return { percent, remaining: seconds ? `剩余 ${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒` : '已到期，等待确认' }
}

export function orderRemaining(order: any, now: number): string {
  const end = Number(order.endMs || 0)
  if (!end)
    return '-'
  const diff = end - now
  if (diff <= 0)
    return '已到期'
  return `${Math.ceil(diff / 1000)} 秒`
}

export function buildDishNameMap(dishCatalog: any): Map<number, string> {
  return new Map<number, string>((dishCatalog?.dishes || []).map((d: any) => [Number(d.recipeId), String(d.name || '')]))
}

export function formatDishName(id: number | string, dishNameMap: Map<number, string>): string {
  const n = Number(id)
  if (!n)
    return '未上架'
  return dishNameMap.get(n) || `菜品${n}`
}

export function computeExpNextHint(restaurant: any) {
  const level = Number(restaurant?.level || 0)
  const exp = Number(restaurant?.totalExp || 0)
  const fallback: Record<number, number> = { 2: 1000, 3: 7000, 4: 15000, 5: 27000, 6: 57000, 7: 97000 }
  const next = Number(restaurant?.nextLevelExp || 0) || fallback[level + 1]
  const remaining = next ? Math.max(0, next - exp) : null
  const percent = next ? Math.min(100, Math.max(0, (exp / next) * 100)) : 100
  return { level, exp, next, remaining, percent }
}

export function useRestaurantCycleOptions() {
  return useStorage('restaurant_cycle_options', {
    restock: true,
    settle: true,
    create: true,
    cleanSelf: true,
    minRestockGold: 2000,
  })
}

export function useRestaurantNow() {
  const now = ref(Date.now())
  useIntervalFn(() => {
    now.value = Date.now()
  }, 1000)
  return now
}

export function useRestaurantLoader(options: { loadCatalog?: boolean, loadActivity?: boolean } = {}) {
  const accountStore = useAccountStore()
  const store = useRestaurantStore()
  const autoRefresh = useStorage('restaurant_panel_auto_refresh', true)

  const currentAccountId = computed(() => String(accountStore.currentAccountId || ''))
  const connected = computed(() => !!accountStore.currentAccount?.running)
  const available = computed(() => !!store.overview?.available)

  async function ensureCatalog(force = false) {
    if (!currentAccountId.value || !available.value)
      return
    if (!force && store.dishCatalog)
      return
    await store.fetchDishCatalog(currentAccountId.value)
  }

  async function loadAll(forceCatalog = false) {
    const id = currentAccountId.value
    if (!id || !connected.value)
      return
    store.setAccount(id)
    await store.refreshAll(id, Boolean(options.loadActivity) || store.activity !== null)
    if (available.value && (options.loadCatalog || forceCatalog))
      await ensureCatalog(forceCatalog)
  }

  onMounted(() => {
    if (!connected.value || !currentAccountId.value)
      return
    if (store.accountId === currentAccountId.value && store.overview) {
      if (available.value && options.loadCatalog && !store.dishCatalog)
        void ensureCatalog(false)
      if (available.value && options.loadActivity && !store.activity)
        void store.fetchActivity(currentAccountId.value)
      return
    }
    void loadAll(false)
  })

  watch(currentAccountId, (next, prev) => {
    if (next !== prev)
      store.reset()
    if (next && connected.value)
      void loadAll(true)
  })

  watch(connected, (isOnline) => {
    if (isOnline && currentAccountId.value)
      void loadAll(false)
  })

  useIntervalFn(() => {
    if (autoRefresh.value && connected.value && currentAccountId.value && available.value)
      void store.refreshAll(currentAccountId.value, Boolean(options.loadActivity) || store.activity !== null)
  }, 30000)

  return {
    accountStore,
    store,
    autoRefresh,
    currentAccountId,
    connected,
    available,
    loadAll,
    ensureCatalog,
  }
}
