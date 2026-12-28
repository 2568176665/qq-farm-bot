<script setup lang="ts">
import { useIntervalFn, useStorage } from '@vueuse/core'
import { computed, onMounted, ref, watch } from 'vue'
import BaseBadge from '@/components/ui/BaseBadge.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useAccountStore } from '@/stores/account'
import { useRestaurantStore } from '@/stores/restaurant'
import { useToastStore } from '@/stores/toast'

/**
 * 餐厅玩法面板（1.19 新玩法，协议见 docs/restaurant-protocols.md）。
 * 只展示官方抓包已实证的接口：订单/补货/菜谱/员工/学艺/装修/三个餐厅活动/好友串门。
 */
const accountStore = useAccountStore()
const store = useRestaurantStore()
const toast = useToastStore()

const autoRefresh = useStorage('restaurant_panel_auto_refresh', true)
const options = useStorage('restaurant_cycle_options', {
  restock: true,
  settle: true,
  create: true,
  cleanSelf: true,
  minRestockGold: 2000,
})

const visitorGid = ref('')
const visitorView = ref<any>(null)
const visitorLoading = ref(false)

const trialRecipeId = ref<number | null>(null)
const trialMaterialIds = ref('')

const currentAccountId = computed(() => String(accountStore.currentAccountId || ''))
const connected = computed(() => !!accountStore.currentAccount?.running)
const overview = computed(() => store.overview)
const available = computed(() => !!overview.value?.available)
const restaurant = computed(() => overview.value?.restaurant || null)
const slots = computed<any[]>(() => overview.value?.slots || [])
const activeOrders = computed<any[]>(() => overview.value?.activeOrders || [])
const tables = computed<any[]>(() => overview.value?.tables || [])
const recipes = computed<any[]>(() => overview.value?.recipes || [])
const dishNameMap = computed<Map<number, string>>(() => new Map<number, string>((dishCatalog.value?.dishes || []).map((d: any) => [Number(d.recipeId), String(d.name || '')])))
function dishName(id: number | string): string {
  const n = Number(id)
  if (!n) return '未上架'
  return dishNameMap.value.get(n) || `菜品${n}`
}
function formatNum(n: unknown): string {
  return Number(n || 0).toLocaleString('zh-CN')
}
const dishCatalog = ref<any>(null)
const dishFilter = ref<'all' | 'researchable' | 'researching' | 'mastered'>('all')
const showAllDishes = ref(false)
const filteredDishes = computed<any[]>(() => {
  const all = dishCatalog.value?.dishes || []
  return all.filter((d: any) => {
    if (dishFilter.value === 'researchable') return d.status === 1
    if (dishFilter.value === 'researching') return d.status === 4
    if (dishFilter.value === 'mastered') return d.status === 2
    return true
  })
})
const visibleDishes = computed<any[]>(() => showAllDishes.value ? filteredDishes.value : filteredDishes.value.slice(0, 60))
const items = computed<any[]>(() => overview.value?.items || [])
const activity = computed(() => store.activity)

const expNextHint = computed(() => {
  const level = Number(restaurant.value?.level || 0)
  const exp = Number(restaurant.value?.totalExp || 0)
  // 优先使用官方静态配置 RSTRestaurantLevel.json 的下一级门槛（后端下发 nextLevelExp）
  const fallback: Record<number, number> = { 2: 1000, 3: 7000, 4: 15000, 5: 27000, 6: 57000, 7: 97000 }
  const next = Number(restaurant.value?.nextLevelExp || 0) || fallback[level + 1]
  return { level, exp, next, remaining: next ? Math.max(0, next - exp) : null }
})

const openTask = computed(() => activity.value?.openTask || null)
const boomOrder = computed(() => activity.value?.boomOrder || null)
const reunion = computed(() => activity.value?.reunion || null)
const boomFreeTrack = computed(() => (boomOrder.value?.tracks || []).find((t: any) => t.trackId === 1) || null)
const boomPaidTrack = computed(() => (boomOrder.value?.tracks || []).find((t: any) => t.trackId === 2) || null)

const claimableOpenTasks = computed(() => (openTask.value?.tasks || []).filter((t: any) => t.state === 2).length)
const claimableBoomTiers = computed(() => {
  const track = boomFreeTrack.value
  return (track?.tiers || []).filter((t: any) => t.state === 2).length
})

const RESTAURANT_ITEM_NAMES: Record<number, string> = {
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
function itemName(id: number): string {
  if (!id)
    return '-'
  return RESTAURANT_ITEM_NAMES[id] || `物品${id}`
}

function stateLabel(state: number): string {
  switch (state) {
    case 1: return '进行中 / 未达成'
    case 2: return '可领取'
    case 3: return '已领取'
    case 4: return '未开放'
    default: return `状态 ${state}`
  }
}

function recipeStatusLabel(status: number): string {
  switch (status) {
    case 1: return '待试菜/可研究'
    case 2: return '已掌握'
    case 4: return '研究中'
    default: return `状态 ${status}`
  }
}

function recipeKindLabel(recipeId: number): string {
  if (recipeId >= 1903000) return '主菜'
  if (recipeId >= 1900000) return '配餐'
  return '菜品'
}

function formatTime(ms: number): string {
  if (!ms) return '-'
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

function orderRemaining(order: any, now: number): string {
  const end = Number(order.endMs || 0)
  if (!end) return '-'
  const diff = end - now
  if (diff <= 0) return '已到期'
  return `${Math.ceil(diff / 1000)} 秒`
}

const now = ref(Date.now())
useIntervalFn(() => { now.value = Date.now() }, 1000)
useIntervalFn(() => {
  if (autoRefresh.value && connected.value && currentAccountId.value && available.value)
    store.refreshAll(currentAccountId.value)
}, 30000)

async function loadDishCatalog() {
  const id = currentAccountId.value
  if (!id)
    return
  try {
    const { default: api } = await import('@/api')
    const { data } = await api.get('/api/restaurant/dish-catalog', { headers: { 'x-account-id': id }, skipErrorToast: true } as any)
    if (data?.ok)
      dishCatalog.value = data.data
  }
  catch {
    // 目录读取失败不阻断概览
  }
}

async function loadAll() {
  if (!currentAccountId.value)
    return
  store.setAccount(currentAccountId.value)
  await store.refreshAll(currentAccountId.value)
  if (available.value)
    await loadDishCatalog()
}

async function runCycle() {
  const result = await store.runAction('cycle', '/api/restaurant/cycle', {
    restock: options.value.restock,
    settle: options.value.settle,
    create: options.value.create,
    cleanSelf: options.value.cleanSelf,
    minRestockGold: Number(options.value.minRestockGold) || 0,
  })
  if (result) {
    toast.success(`一轮经营完成：结算 ${result.settledCount || 0} 单、建单 ${result.createdOrders || 0}`)
  }
  else if (store.actionError) {
    toast.error(store.actionError)
  }
}

async function restockAll() {
  const res = await store.runAction('restock', '/api/restaurant/restock', {})
  if (res)
    toast.success('已发起一键补货')
  else if (store.actionError)
    toast.error(store.actionError)
}

async function restockSlot(slot: any) {
  const missing = Math.max(1, Number(slot.maxStock || 0) - Number(slot.stock || 0))
  const res = await store.runAction(`restock-${slot.slotId}`, '/api/restaurant/restock', {
    slotId: slot.slotId,
    recipeId: slot.recipeId,
    count: missing,
  })
  if (res)
    toast.success(`槽位 ${slot.slotId} 已补货`)
  else if (store.actionError)
    toast.error(store.actionError)
}

async function settleOrder(order: any) {
  const res = await store.runAction(`settle-${order.orderId}`, '/api/restaurant/orders/settle', { orderIds: [order.orderId] })
  if (res)
    toast.success(`订单 ${order.orderId} 结算完成：+${res.goldGain} 金币 / +${res.expGain} 经验`)
  else if (store.actionError)
    toast.error(store.actionError)
}

async function settleAllDue() {
  const dueIds = activeOrders.value.filter(o => Number(o.endMs || 0) <= now.value + 10000).map(o => o.orderId)
  if (!dueIds.length) {
    toast.info('当前没有到期订单')
    return
  }
  const res = await store.runAction('settle-due', '/api/restaurant/orders/settle', { orderIds: dueIds })
  if (res)
    toast.success(`已结算 ${res.settledCount} 单`)
  else if (store.actionError)
    toast.error(store.actionError)
}

async function createOrder(table: any) {
  const res = await store.runAction(`create-${table.instanceId}`, '/api/restaurant/orders/create', { tableInstanceId: table.instanceId })
  if (res?.createdOrder)
    toast.success(`餐桌 ${table.instanceId} 已接单 #${res.createdOrder.orderId}`)
  else if (store.actionError)
    toast.error(store.actionError)
}

async function replaceDish(slot: any) {
  const recipeId = Number(window.prompt(`槽位 ${slot.slotId} 要上架的菜品 recipe_id（主菜 1903xxx / 配餐 1900xxx）：`, String(slot.recipeId || '')) || 0)
  if (!recipeId)
    return
  const res = await store.runAction(`replace-${slot.slotId}`, '/api/restaurant/recipe/replace', { slotId: slot.slotId, recipeId })
  if (res)
    toast.success(`槽位 ${slot.slotId} 已上架 ${recipeId}`)
  else if (store.actionError)
    toast.error(store.actionError)
}

async function researchRecipe(r: any) {
  const res = await store.runAction(`research-${r.recipeId}`, '/api/restaurant/recipe/research', { recipeId: r.recipeId })
  if (res)
    toast.success(`已发起研究 ${r.recipeId}，成本 ${res.cost?.count || 0} 餐厅金币`)
  else if (store.actionError)
    toast.error(store.actionError)
}

function startTrial(r: any) {
  trialRecipeId.value = r.recipeId
  trialMaterialIds.value = ''
}

async function submitTrial() {
  if (!trialRecipeId.value)
    return
  const ids = trialMaterialIds.value.split(/[,，\s]+/).map(v => Number(v.trim())).filter(v => v > 0)
  if (ids.length !== 2) {
    toast.warning('请填写恰好 2 个材料 item_id')
    return
  }
  const res = await store.runAction('trial', '/api/restaurant/recipe/trial', { recipeId: trialRecipeId.value, materialIds: ids })
  trialRecipeId.value = null
  if (res) {
    toast[res.success ? 'success' : 'info'](res.success
      ? `配方匹配成功！研究费 ${res.researchCost?.count || 0} 餐厅金币`
      : `未匹配，已累计次数 ${res.trialProgress?.field1 || 0}`)
  }
  else if (store.actionError) {
    toast.error(store.actionError)
  }
}

async function claimOpenTask(taskId = 0) {
  const res = await store.runAction('open-task', '/api/restaurant/activity/open-task/claim', { taskId })
  if (res)
    toast.success(`领取任务 ${res.claimedTaskIds?.join(',') || ''}：${(res.awards || []).map((a: any) => `${a.name || a.id}×${a.count}`).join('、')}`)
  else if (store.actionError)
    toast.error(store.actionError)
}

async function claimBoomTiers() {
  const res = await store.runAction('boom-tier', '/api/restaurant/activity/boom-tier/claim', {})
  if (res)
    toast.success(`领取免费档位 ${res.claimedTierIds?.join(',') || ''}`)
  else if (store.actionError)
    toast.error(store.actionError)
}

async function cleanSelfTrash() {
  const res = await store.runAction('clean-trash', '/api/restaurant/trash/clean', { hostGid: 0 })
  if (res)
    toast.success(`清理垃圾 ${res.cleanedCount || 0} 个，+${res.expGain || 0} 餐厅经验`)
  else if (store.actionError)
    toast.error(store.actionError)
}

async function placeNewFurniture() {
  const res = await store.runAction('place-furniture', '/api/restaurant/furniture/place', {})
  if (res?.placed)
    toast.success(`已摆放新家具实例 ${res.placed.instanceId}`)
  else if (store.actionError)
    toast.error(store.actionError)
}

async function fetchVisitor() {
  const gid = visitorGid.value.trim()
  if (!gid || !currentAccountId.value)
    return
  visitorLoading.value = true
  try {
    const res = await store.runAction('visitor', '/api/restaurant/visit-friend', { hostGid: gid })
    visitorView.value = res
    if (res)
      toast.success(`已清好友餐厅垃圾 ${res.cleanedCount || 0} 个`)
    else if (store.actionError)
      toast.error(store.actionError)
  }
  finally {
    visitorLoading.value = false
  }
}

onMounted(() => {
  if (connected.value)
    loadAll()
})

watch(currentAccountId, () => {
  store.reset()
  visitorView.value = null
  if (connected.value)
    loadAll()
})

watch(connected, (v) => {
  if (v)
    loadAll()
})
</script>

<template>
  <div class="page-stack flex flex-col gap-4">
    <div class="flex flex-wrap items-center justify-end gap-3">
      <BaseSwitch v-model="autoRefresh" label="每 30 秒自动刷新" />
      <BaseButton variant="secondary" size="sm" :loading="store.loading" @click="loadAll">
        <span class="i-carbon-renew mr-1.5 text-sm" />
        刷新餐厅数据
      </BaseButton>
    </div>

    <div v-if="store.error" class="rounded-xl border border-danger/40 bg-danger-soft p-3 text-sm text-danger">
      {{ store.error }}
    </div>
    <div v-if="store.actionError" class="rounded-xl border border-danger/40 bg-danger-soft p-3 text-sm text-danger">
      {{ store.actionError }}
    </div>

    <div v-if="!connected" class="farm-card rounded-2xl p-6 text-sm text-ink-3">
      账号未运行，无法读取餐厅数据。请先启动账号。
    </div>

    <div v-else-if="store.loading && !overview" class="farm-card rounded-2xl p-6 text-sm text-ink-3">
      正在读取餐厅数据...
    </div>

    <div v-else-if="overview && !available" class="farm-card rounded-2xl p-6 text-sm text-ink-3">
      <div class="font-semibold text-ink">
        {{ overview.reason || '尚未创建餐厅' }}
      </div>
      <p class="mt-2 text-xs">
        上次抓包未捕获「未开店时 GetRestaurant 的错误形态」，因此面板不提供一键创建餐厅的自动写操作；请在官方客户端手动完成开店（选择店名与菜系）后再刷新本页。
      </p>
    </div>

    <template v-else-if="available">
      <!-- 概览 -->
      <section class="farm-card rounded-2xl p-4">
        <div class="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div class="flex items-center gap-2">
              <h2 class="text-lg font-bold text-ink">
                {{ restaurant.name || '未命名餐厅' }}
              </h2>
              <BaseBadge tone="accent">
                Lv.{{ restaurant.level || 1 }}
              </BaseBadge>
              <BaseBadge v-if="overview.newFurniture" tone="warning">
                有新家具待摆放
              </BaseBadge>
            </div>
            <p class="mt-1 text-xs text-ink-3">
              餐厅经验 {{ formatNum(expNextHint.exp) }}
              <template v-if="expNextHint.next"> / {{ formatNum(expNextHint.next) }}（距下一级 {{ formatNum(expNextHint.remaining) }}）</template>
              · 装修值 {{ overview.decorScore ?? 0 }}
              · 已摆家具 {{ overview.placedFurnitureCount ?? 0 }} 件
            </p>
          </div>
          <div class="grid w-full min-w-0 flex-1 grid-cols-2 gap-2.5 text-sm sm:grid-cols-4">
            <div class="rounded-xl border border-line bg-surface2 px-3 py-2.5">
              <div class="text-xs text-ink-3">餐厅金币</div>
              <div class="mt-0.5 text-base font-bold text-ink">{{ formatNum(overview.currencies?.restaurantGold) }}</div>
            </div>
            <div class="rounded-xl border border-line bg-surface2 px-3 py-2.5">
              <div class="text-xs text-ink-3">餐厅点券</div>
              <div class="mt-0.5 text-base font-bold text-ink">{{ formatNum(overview.currencies?.restaurantTicket) }}</div>
            </div>
            <div class="rounded-xl border border-line bg-surface2 px-3 py-2.5">
              <div class="text-xs text-ink-3">时钟秒数</div>
              <div class="mt-0.5 text-base font-bold text-ink">{{ formatNum(overview.currencies?.clockSeconds) }}</div>
            </div>
            <div class="rounded-xl border border-line bg-surface2 px-3 py-2.5">
              <div class="text-xs text-ink-3">闲置餐桌 / 总餐桌</div>
              <div class="mt-0.5 text-base font-bold text-ink">{{ overview.idleTableCount ?? 0 }} / {{ (tables || []).length }}</div>
            </div>
          </div>
        </div>
      </section>

      <!-- 一键经营 -->
      <section class="farm-card rounded-2xl p-4">
        <div class="flex items-center justify-between gap-2">
          <h3 class="text-sm font-bold text-ink">
            经营操作
          </h3>
          <BaseButton variant="text" size="sm" to="/restaurant/settings?tab=automation">
            自动循环设置
            <span class="i-carbon-chevron-right ml-0.5 text-xs" />
          </BaseButton>
        </div>
        <p class="mt-1 text-xs text-ink-3">
          下方勾选仅作用于手动「一键经营」；后台定时自动经营请在「自动循环设置」中开启。
        </p>
        <div class="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <BaseSwitch v-model="options.restock" label="智能补货" />
          <BaseSwitch v-model="options.settle" label="结算到期订单" />
          <BaseSwitch v-model="options.create" label="空闲餐桌接单" />
          <BaseSwitch v-model="options.cleanSelf" label="清理自家垃圾" />
        </div>
        <div class="mt-2 flex flex-wrap items-center gap-2">
          <label class="flex items-center gap-2 text-xs text-ink-2">
            <span class="shrink-0 whitespace-nowrap">补货保底金币</span>
            <BaseInput v-model.number="options.minRestockGold" type="number" class="w-28" />
          </label>
        </div>
        <div class="mt-3 flex flex-wrap gap-2">
          <BaseButton variant="primary" :loading="store.actionLoading === 'cycle'" @click="runCycle">
            一键经营
          </BaseButton>
          <BaseButton variant="secondary" :loading="store.actionLoading === 'restock'" @click="restockAll">
            一键补货
          </BaseButton>
          <BaseButton variant="secondary" :loading="store.actionLoading === 'settle-due'" @click="settleAllDue">
            结算全部到期订单
          </BaseButton>
          <BaseButton variant="secondary" :loading="store.actionLoading === 'clean-trash'" @click="cleanSelfTrash">
            清理自家垃圾
          </BaseButton>
          <BaseButton v-if="overview.newFurniture" variant="secondary" :loading="store.actionLoading === 'place-furniture'" @click="placeNewFurniture">
            自动摆放新家具
          </BaseButton>
        </div>
      </section>

      <!-- 餐桌与订单 -->
      <section class="farm-card rounded-2xl p-4">
        <div class="flex items-center justify-between">
          <h3 class="text-sm font-bold text-ink">
            餐桌与进行中订单（{{ activeOrders.length }}）
          </h3>
        </div>
        <div class="mt-2 flex flex-wrap gap-2">
          <template v-for="t in tables" :key="t.instanceId">
            <div class="flex items-center gap-2 rounded-xl border border-info-border px-3 py-1.5 text-sm">
              <span class="text-ink-2">餐桌 #{{ t.instanceId }}</span>
              <BaseBadge :tone="t.busy ? 'warning' : 'success'">
                {{ t.busy ? '占用中' : '空闲' }}
              </BaseBadge>
              <BaseButton v-if="!t.busy" size="sm" variant="ghost" :loading="store.actionLoading === `create-${t.instanceId}`" @click="createOrder(t)">
                接单
              </BaseButton>
            </div>
          </template>
          <span v-if="!tables.length" class="text-xs text-ink-3">当前布局未找到餐桌，请先在官方客户端摆放餐桌后重试。</span>
        </div>
        <div v-if="activeOrders.length" class="mt-3 overflow-x-auto">
          <table class="w-full text-left text-xs">
            <thead class="text-ink-3">
              <tr>
                <th class="py-1 pr-2">订单号</th>
                <th class="py-1 pr-2">餐桌</th>
                <th class="py-1 pr-2">主菜</th>
                <th class="py-1 pr-2">配餐</th>
                <th class="py-1 pr-2">剩余时间</th>
                <th class="py-1 pr-2">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="o in activeOrders" :key="o.orderId" class="border-t border-info-border">
                <td class="py-1 pr-2">
                  #{{ o.orderId }}
                </td>
                <td class="py-1 pr-2">
                  {{ o.tableInstanceId }}
                </td>
                <td class="py-1 pr-2">
                  {{ o.mainRecipeId ? dishName(o.mainRecipeId) : '-' }}
                </td>
                <td class="py-1 pr-2">
                  {{ o.sideRecipeId ? dishName(o.sideRecipeId) : '-' }}
                </td>
                <td class="py-1 pr-2">
                  {{ orderRemaining(o, now) }}
                </td>
                <td class="py-1 pr-2">
                  <BaseButton size="sm" variant="ghost" :loading="store.actionLoading === `settle-${o.orderId}`" @click="settleOrder(o)">
                    结算
                  </BaseButton>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-else class="mt-2 text-xs text-ink-3">
          当前没有进行中的订单。空闲餐桌接单后，订单到期即可结算获得餐厅金币与餐厅经验。
        </p>
      </section>

      <!-- 槽位与库存 -->
      <section class="farm-card rounded-2xl p-4">
        <h3 class="text-sm font-bold text-ink">
          菜品槽位
        </h3>
        <div class="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div v-for="slot in slots" :key="slot.slotId" class="rounded-xl border border-line bg-surface1 p-3">
            <div class="flex items-center justify-between">
              <span class="text-sm font-medium text-ink">{{ slot.kind === 1 ? '主菜槽' : '配餐槽' }} {{ (slot.slotId - 1) % 3 + 1 }}</span>
              <BaseBadge :tone="slot.stock > 0 ? 'success' : 'neutral'">
                {{ slot.recipeId ? `库存 ${slot.stock}/${slot.maxStock}` : '空槽位' }}
              </BaseBadge>
            </div>
            <div class="mt-2 min-h-5 truncate text-sm text-ink" :class="{ 'text-ink-3': !slot.recipeId }" :title="dishName(slot.recipeId)">
              {{ dishName(slot.recipeId) }}
            </div>
            <div class="mt-2 h-1.5 overflow-hidden rounded-full bg-surface3">
              <div
                class="h-full rounded-full bg-success transition-all"
                :style="{ width: `${slot.recipeId && slot.maxStock > 0 ? Math.min(100, Math.round((slot.stock / slot.maxStock) * 100)) : 0}%` }"
              />
            </div>
            <div class="mt-3 flex items-center justify-end gap-2">
              <BaseButton size="sm" variant="secondary" :disabled="!slot.recipeId" :loading="store.actionLoading === `restock-${slot.slotId}`" @click="restockSlot(slot)">
                补满
              </BaseButton>
              <BaseButton size="sm" variant="secondary" :loading="store.actionLoading === `replace-${slot.slotId}`" @click="replaceDish(slot)">
                上架 / 换菜
              </BaseButton>
            </div>
          </div>
        </div>
      </section>

      <!-- 菜谱 -->
      <section class="farm-card rounded-2xl p-4">
        <h3 class="text-sm font-bold text-ink">
          菜谱研究进度
        </h3>
        <div class="mt-2 overflow-x-auto">
          <table class="w-full text-left text-xs">
            <thead class="text-ink-3">
              <tr>
                <th class="py-1 pr-2">菜品名称</th>
                <th class="py-1 pr-2">类型</th>
                <th class="py-1 pr-2">状态</th>
                <th class="py-1 pr-2">研究结束</th>
                <th class="py-1 pr-2">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in recipes" :key="r.recipeId" class="border-t border-info-border">
                <td class="py-1 pr-2">
                  <div class="font-medium text-ink">{{ dishName(r.recipeId) }}</div>
                  <div class="text-ink-3">ID {{ r.recipeId }}</div>
                </td>
                <td class="py-1 pr-2">
                  {{ recipeKindLabel(r.recipeId) }}
                </td>
                <td class="py-1 pr-2">
                  {{ recipeStatusLabel(r.status) }}
                </td>
                <td class="py-1 pr-2">
                  {{ r.researchEndMs ? formatTime(r.researchEndMs) : '-' }}
                </td>
                <td class="py-1 pr-2 flex flex-wrap gap-1">
                  <BaseButton
                    v-if="r.status === 1 && !r.trialPassed"
                    size="sm"
                    variant="ghost"
                    @click="startTrial(r)"
                  >
                    试菜
                  </BaseButton>
                  <BaseButton
                    v-if="r.status === 1 && r.trialPassed"
                    size="sm"
                    variant="ghost"
                    :loading="store.actionLoading === `research-${r.recipeId}`"
                    @click="researchRecipe(r)"
                  >
                    发起研究
                  </BaseButton>
                  <span v-if="r.status === 4" class="text-ink-3">研究计时中</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-if="!recipes.length" class="mt-2 text-xs text-ink-3">
          未读取到菜谱进度。
        </p>
        <p class="mt-2 text-xs text-ink-3">
          试菜用于匹配菜谱配方（每次填 2 个食材 ID）。试菜成功后即可发起研发（会消耗餐厅金币）；每道菜的候选食材可在下方「菜谱目录」中查看。
        </p>
        <div v-if="trialRecipeId" class="mt-2 flex flex-wrap items-center gap-2 rounded-xl border border-info-border p-2">
          <span class="text-xs text-ink-2">「{{ dishName(trialRecipeId) }}」试菜食材（2 个 ID，逗号分隔）</span>
          <BaseInput v-model="trialMaterialIds" placeholder="如 40099,40065" class="w-48" />
          <BaseButton size="sm" variant="primary" :loading="store.actionLoading === 'trial'" @click="submitTrial">
            提交试菜
          </BaseButton>
          <BaseButton size="sm" variant="ghost" @click="trialRecipeId = null">
            取消
          </BaseButton>
        </div>
      </section>

      <!-- 餐厅道具背包 -->
      <section class="farm-card rounded-2xl p-4">
        <h3 class="text-sm font-bold text-ink">
          餐厅道具背包
        </h3>
        <div class="mt-2 flex flex-wrap gap-2">
          <template v-for="item in items" :key="item.id">
            <BaseBadge tone="info">
              {{ item.name || item.id }} × {{ item.count }}
            </BaseBadge>
          </template>
          <span v-if="!items.length" class="text-xs text-ink-3">没有实体道具</span>
        </div>
      </section>

      <!-- 活动：开业大吉 / 餐厅相聚 / 爆单计划 -->
      <section class="farm-card rounded-2xl p-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h3 class="text-sm font-bold text-ink">
            餐厅活动
          </h3>
          <BaseButton size="sm" variant="secondary" :loading="store.activityLoading" @click="store.fetchActivity(currentAccountId)">
            刷新活动
          </BaseButton>
        </div>

        <!-- 开业大吉 -->
        <div class="mt-3 border-t border-info-border pt-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div class="text-sm font-semibold text-ink">
                开业大吉
                <BaseBadge v-if="openTask?.available" tone="success" class="ml-1">
                  任务 {{ openTask.tasks?.length || 0 }} · 可领 {{ claimableOpenTasks }}
                </BaseBadge>
                <BaseBadge v-else tone="neutral" class="ml-1">
                  未开放/不可见
                </BaseBadge>
              </div>
              <p class="text-xs text-ink-3">
                当前活动点数 {{ openTask?.points ?? 0 }}（每领取 1 个任务奖励 +10 点）
              </p>
            </div>
            <BaseButton
              v-if="openTask?.available"
              size="sm"
              variant="primary"
              :disabled="claimableOpenTasks === 0"
              :loading="store.actionLoading === 'open-task'"
              @click="claimOpenTask(0)"
            >
              一键领取可领任务
            </BaseButton>
          </div>
          <div v-if="openTask?.tasks?.length" class="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div v-for="t in openTask.tasks" :key="t.taskId" class="flex items-center justify-between gap-2 rounded-xl border border-info-border px-3 py-2 text-xs">
              <div class="min-w-0">
                <div class="truncate font-medium text-ink">
                  #{{ t.taskId }} {{ t.desc }}
                </div>
                <div class="text-ink-3">
                  进度 {{ t.currentValue }}/{{ t.targetValue }} · 第 {{ t.dayGroup }} 天 · {{ stateLabel(t.state) }}
                </div>
                <div class="text-ink-2">
                  奖励：{{ t.reward ? (itemName(t.reward.id)) : '-' }} × {{ t.reward?.count || 0 }}
                </div>
              </div>
              <BaseButton
                v-if="t.state === 2"
                size="sm"
                variant="ghost"
                :loading="store.actionLoading === 'open-task'"
                @click="claimOpenTask(t.taskId)"
              >
                领取
              </BaseButton>
            </div>
          </div>
        </div>

        <!-- 爆单计划 -->
        <div class="mt-3 border-t border-info-border pt-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div class="text-sm font-semibold text-ink">
                爆单计划
                <BaseBadge v-if="boomOrder?.available" tone="success" class="ml-1">
                  积分 {{ boomOrder.points }} · 免费轨 Lv.{{ boomFreeTrack?.level ?? 0 }} · 可领 {{ claimableBoomTiers }}
                </BaseBadge>
                <BaseBadge v-else tone="neutral" class="ml-1">
                  未开放/不可见
                </BaseBadge>
              </div>
              <p class="text-xs text-ink-3">
                按累计积分解锁免费轨档位奖励；未解锁的进阶轨不会自动领取。
              </p>
            </div>
            <BaseButton
              v-if="boomOrder?.available"
              size="sm"
              variant="primary"
              :disabled="claimableBoomTiers === 0"
              :loading="store.actionLoading === 'boom-tier'"
              @click="claimBoomTiers"
            >
              领取免费轨奖励
            </BaseButton>
          </div>
          <div v-if="boomFreeTrack" class="mt-2 max-h-56 overflow-y-auto">
            <table class="w-full text-left text-xs">
              <thead class="text-ink-3">
                <tr>
                  <th class="py-1 pr-2">档位</th>
                  <th class="py-1 pr-2">目标积分</th>
                  <th class="py-1 pr-2">状态</th>
                  <th class="py-1 pr-2">免费奖励</th>
                  <th class="py-1 pr-2">进阶奖励</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="tier in boomFreeTrack.tiers" :key="tier.tierId" class="border-t border-info-border">
                  <td class="py-1 pr-2">
                    {{ tier.tierId }}
                  </td>
                  <td class="py-1 pr-2">
                    {{ tier.targetValue }}
                  </td>
                  <td class="py-1 pr-2">
                    {{ stateLabel(tier.state) }}
                  </td>
                  <td class="py-1 pr-2">
                    {{ (tier.rewards || []).map((r: any) => `${itemName(r.id)}×${r.count}`).join('、') || '-' }}
                  </td>
                  <td class="py-1 pr-2">
                    {{ (boomPaidTrack?.tiers?.find((x: any) => x.tierId === tier.tierId)?.rewards || []).map((r: any) => `${itemName(r.id)}×${r.count}`).join('、') || '-' }}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <!-- 餐厅相聚 -->
        <div class="mt-3 border-t border-info-border pt-3">
          <div class="text-sm font-semibold text-ink">
            餐厅相聚
            <BaseBadge v-if="reunion?.available" tone="info" class="ml-1">
              档位 {{ reunion.tiers?.length || 0 }} · 身份礼包 {{ reunion.groupGifts?.length || 0 }}
            </BaseBadge>
            <BaseBadge v-else tone="neutral" class="ml-1">
              未开放/不可见
            </BaseBadge>
          </div>
          <p class="text-xs text-ink-3">
            展示邀请好友进度与身份礼包奖励预览；邀请好友及领取请在官方客户端内操作。
          </p>
          <div v-if="reunion?.tiers?.length" class="mt-2 flex flex-wrap gap-2">
            <template v-for="g in [100, 110, 120]" :key="g">
              <BaseBadge tone="neutral">
                档位 {{ g }}~{{ g + 9 }}：奖励 {{ itemName(reunion.tiers.find((t: any) => t.tierId === g)?.reward?.id || 0) }}
              </BaseBadge>
            </template>
          </div>
          <p v-if="reunion?.groupGifts?.length" class="mt-1 text-xs text-ink-2">
            身份礼包：{{ reunion.groupGifts.map((g: any) => `组${g.groupId}→${itemName(g.reward?.id || 0)}×${g.reward?.count || 0}（${Math.round((g.durationSec || 0) / 86400)}天）`).join('；') }}
          </p>
        </div>
      </section>

      <!-- 菜谱目录（来自静态配置 450 道菜）与扩展操作 -->
      <section class="farm-card rounded-2xl p-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h3 class="text-sm font-bold text-ink">
            菜谱目录（{{ dishCatalog?.dishes?.length || 0 }} 道{{ overview.cuisineName ? ` · 当前菜系 ${overview.cuisineName}` : '' }}）
          </h3>
          <div class="flex flex-wrap gap-1">
            <BaseButton size="sm" :variant="dishFilter === 'all' ? 'primary' : 'ghost'" @click="dishFilter = 'all'">
              全部
            </BaseButton>
            <BaseButton size="sm" :variant="dishFilter === 'researchable' ? 'primary' : 'ghost'" @click="dishFilter = 'researchable'">
              可研发
            </BaseButton>
            <BaseButton size="sm" :variant="dishFilter === 'researching' ? 'primary' : 'ghost'" @click="dishFilter = 'researching'">
              研发中
            </BaseButton>
            <BaseButton size="sm" :variant="dishFilter === 'mastered' ? 'primary' : 'ghost'" @click="dishFilter = 'mastered'">
              已掌握
            </BaseButton>
          </div>
        </div>
        <div class="mt-2 flex flex-wrap gap-2">
          <BaseButton size="sm" variant="secondary" :loading="store.actionLoading === 'research-step'" @click="store.runAction('research-step', '/api/restaurant/research/step', { minGold: Number(options.minRestockGold) || 0, autoTrial: true })">
            推进一次菜谱研发（含试菜）
          </BaseButton>
          <BaseButton size="sm" variant="secondary" :loading="store.actionLoading === 'auto-replace'" @click="store.runAction('auto-replace', '/api/restaurant/dish/auto-replace', {})">
            上架更优已掌握菜品
          </BaseButton>
          <BaseButton size="sm" variant="secondary" :loading="store.actionLoading === 'use-takeout'" @click="store.runAction('use-takeout', '/api/restaurant/takeout/use', { maxCount: 1 })">
            使用 1 份小份外卖
          </BaseButton>
        </div>
        <div class="mt-2 overflow-x-auto">
          <table class="w-full text-left text-xs">
            <thead class="text-ink-3">
              <tr>
                <th class="py-1 pr-2">ID</th>
                <th class="py-1 pr-2">菜名</th>
                <th class="py-1 pr-2">类型</th>
                <th class="py-1 pr-2">解锁条件</th>
                <th class="py-1 pr-2">研发金币</th>
                <th class="py-1 pr-2">候选食材</th>
                <th class="py-1 pr-2">进度</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="d in visibleDishes" :key="d.recipeId" class="border-t border-info-border">
                <td class="py-1 pr-2">{{ d.recipeId }}</td>
                <td class="py-1 pr-2 font-medium text-ink">{{ d.name }}</td>
                <td class="py-1 pr-2">{{ d.dishType || (d.recipeId >= 1903000 ? '主菜' : '配餐') }}</td>
                <td class="py-1 pr-2">{{ d.cond }}</td>
                <td class="py-1 pr-2">{{ d.researchCost || '-' }}</td>
                <td class="py-1 pr-2 text-ink-3">
                  {{ (d.candidateIngredients || []).slice(0, 5).map((i: any) => i.name).join('、') }}<template v-if="(d.candidateIngredients || []).length > 5">…</template>
                </td>
                <td class="py-1 pr-2">
                  <BaseBadge v-if="d.status === 1" tone="info">
                    待研发{{ d.trialPassed ? '(已试菜)' : '' }}
                  </BaseBadge>
                  <BaseBadge v-else-if="d.status === 2" tone="success">
                    已掌握
                  </BaseBadge>
                  <BaseBadge v-else-if="d.status === 4" tone="warning">
                    研发中
                  </BaseBadge>
                  <span v-else class="text-ink-3">{{ d.statusText }}</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-if="filteredDishes.length > 60" class="mt-2">
          <BaseButton size="sm" variant="ghost" @click="showAllDishes = !showAllDishes">
            {{ showAllDishes ? '收起' : `展开全部 ${filteredDishes.length} 道` }}
          </BaseButton>
        </div>
      </section>

      <!-- 员工 / 学艺 / 装修 -->
      <section class="farm-card rounded-2xl p-4">
        <h3 class="text-sm font-bold text-ink">
          员工与学艺
        </h3>
        <div class="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <div class="text-xs font-medium text-ink-2">
              在职员工（{{ (overview.staff || []).length }} / {{ overview.maxStaffCount || 3 }}）
            </div>
            <div class="mt-1 space-y-1">
              <div v-for="s in overview.staff || []" :key="s.slotIndex" class="text-xs text-ink-3">
                槽位 {{ s.slotIndex }} · {{ s.name || '未知' }}（岗位 {{ s.postType }}）{{ s.expireTime ? ` · 到期 ${formatTime(s.expireTime * 1000)}` : (s.isNpc ? ' · 常驻' : '') }}
              </div>
              <div v-if="!(overview.staff || []).length" class="text-xs text-ink-3">
                无员工
              </div>
            </div>
          </div>
          <div>
            <div class="text-xs font-medium text-ink-2">
              外派学艺（{{ (overview.studyDispatches || []).length }}）
            </div>
            <div class="mt-1 space-y-1">
              <div v-for="d in overview.studyDispatches || []" :key="d.dispatchId" class="text-xs text-ink-3">
                好友 {{ d.hostGid }} · 课程 {{ d.courseId }} · 结束 {{ formatTime(d.endTimeMs) }}（受托方 300 秒，奖励预览 {{ itemName(d.rewardPreview?.id || 1034) }}×{{ d.rewardPreview?.count || 0 }}）
              </div>
              <div v-if="!(overview.studyDispatches || []).length" class="text-xs text-ink-3">
                当前没有进行中的学艺
              </div>
            </div>
          </div>
        </div>
        <p class="mt-2 text-xs text-ink-3">
          提示：雇工与发起学艺会消耗餐厅金币，属于手动操作项，自动经营循环不会擅自执行。
        </p>
      </section>

      <!-- 好友餐厅串门 -->
      <section class="farm-card rounded-2xl p-4">
        <h3 class="text-sm font-bold text-ink">
          好友餐厅串门清垃圾
        </h3>
        <p class="mt-1 text-xs text-ink-3">
          前往好友餐厅清理垃圾可获得餐厅经验（每位好友每日奖励次数有限，清理不消耗道具）。
        </p>
        <div class="mt-2 flex flex-wrap items-center gap-2">
          <BaseInput v-model="visitorGid" placeholder="输入好友 GID" class="w-48" />
          <BaseButton variant="primary" :loading="visitorLoading" @click="fetchVisitor">
            进入并清理
          </BaseButton>
        </div>
        <div v-if="visitorView" class="mt-2 text-xs text-ink-2">
          好友 {{ visitorView.hostGid }}：清垃圾 {{ visitorView.cleanedCount || 0 }} 个，+{{ visitorView.expGain || 0 }} 餐厅经验
        </div>
      </section>
    </template>
  </div>
</template>
