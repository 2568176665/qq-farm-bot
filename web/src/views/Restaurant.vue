<script setup lang="ts">
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import {
  computeExpNextHint,
  formatNum,
  formatTime,
  isOrderDue,
  researchProgress,
  useRestaurantCycleOptions,
  useRestaurantLoader,
  useRestaurantNow,
} from '@/components/restaurant/restaurant-shared'
import RestaurantGate from '@/components/restaurant/RestaurantGate.vue'
import BaseBadge from '@/components/ui/BaseBadge.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useToastStore } from '@/stores/toast'

const router = useRouter()
const toast = useToastStore()
const options = useRestaurantCycleOptions()
const now = useRestaurantNow()
const { store, autoRefresh, connected, loadAll } = useRestaurantLoader({
  loadActivity: true,
})

const overview = computed(() => store.overview)
const restaurant = computed(() => overview.value?.restaurant || null)
const tables = computed<any[]>(() => overview.value?.tables || [])
const activeOrders = computed<any[]>(() => overview.value?.activeOrders || [])
const recent = computed(() => overview.value?.recentBusiness)
const staffing = computed(() => overview.value?.staffPlan)
const lastRun = computed(() => overview.value?.lastAutomation)
const recipes = computed<any[]>(() => overview.value?.recipes || [])
const items = computed<any[]>(() => overview.value?.items || [])
const expHint = computed(() => computeExpNextHint(restaurant.value))

const dueOrderCount = computed(() => activeOrders.value.filter(o => isOrderDue(o, now.value)).length)
const lowStockSlotCount = computed(() => overview.value?.lowStockSlotCount ?? '—')
const researchableCount = computed(() => recipes.value.filter(r => r.status === 1).length)

const activeResearch = computed(() => recipes.value.flatMap((recipe) => {
  const progress = researchProgress(recipe, now.value)
  if (!progress)
    return []
  const dish = overview.value?.dishCatalog?.find((d: any) => d.recipeId === recipe.recipeId)
  return [{ ...progress, recipeId: recipe.recipeId, name: dish?.name || `菜品 ${recipe.recipeId}` }]
}))

const openTask = computed(() => store.activity?.openTask || null)
const boomOrder = computed(() => store.activity?.boomOrder || null)
const boomFreeTrack = computed(() => (boomOrder.value?.tracks || []).find((t: any) => t.trackId === 1) || null)
const claimableOpenTasks = computed(() => (openTask.value?.tasks || []).filter((t: any) => t.state === 2).length)
const claimableBoomTiers = computed(() => (boomFreeTrack.value?.tiers || []).filter((t: any) => t.state === 2).length)

const assetTiles = computed(() => [
  { key: 'gold', label: '餐厅金币', icon: 'i-carbon-currency', value: formatNum(overview.value?.currencies?.restaurantGold) },
  { key: 'ticket', label: '餐厅点券', icon: 'i-carbon-ticket', value: formatNum(overview.value?.currencies?.restaurantTicket) },
  { key: 'clock', label: '时钟秒数', icon: 'i-carbon-time', value: formatNum(overview.value?.currencies?.clockSeconds) },
  { key: 'items', label: '道具种类', icon: 'i-carbon-box', value: formatNum(items.value.length) },
])

const statusTiles = computed(() => [
  { key: 'tables', label: '闲置 / 总餐桌', icon: 'i-carbon-restaurant', value: `${overview.value?.idleTableCount ?? 0} / ${tables.value.length}` },
  { key: 'orders', label: '进行中订单', icon: 'i-carbon-receipt', value: formatNum(activeOrders.value.length) },
  { key: 'staff', label: '在职员工', icon: 'i-carbon-user-identification', value: `${(overview.value?.staff || []).length} / ${overview.value?.maxStaffCount || 3}` },
  { key: 'study', label: '外派学艺', icon: 'i-carbon-education', value: formatNum((overview.value?.studyDispatches || []).length) },
])

const todoItems = computed(() => [
  { key: 'orders', label: '到期可结算', icon: 'i-carbon-receipt text-warning', value: dueOrderCount.value, to: '/restaurant/personal?tab=tables' },
  { key: 'slots', label: '低库存槽位', icon: 'i-carbon-grid text-info', value: lowStockSlotCount.value, to: '/restaurant/personal?tab=slots' },
  { key: 'recipes', label: '待试菜或研究', icon: 'i-carbon-chemistry text-success', value: researchableCount.value, to: '/restaurant/illustrated?tab=progress' },
  { key: 'open-task', label: '开业可领取', icon: 'i-carbon-task text-accent', value: claimableOpenTasks.value, to: '/restaurant/activity?tab=open-task' },
  { key: 'boom-order', label: '爆单可领取', icon: 'i-carbon-chart-line-smooth text-warning', value: claimableBoomTiers.value, to: '/restaurant/activity?tab=boom-order' },
  { key: 'friends', label: '好友串门', icon: 'i-carbon-user-multiple text-info', value: null, to: '/restaurant/friends' },
])

async function runCycle() {
  const result = await store.runAction('cycle', '/api/restaurant/cycle', {
    restock: options.value.restock,
    settle: options.value.settle,
    create: options.value.create,
    cleanSelf: options.value.cleanSelf,
    minRestockGold: Number(options.value.minRestockGold) || 0,
  })
  if (result?.ok === false)
    toast.error(result.reason || '经营失败')
  else if (result?.skippedReasons?.length)
    toast.warning(`本轮结算 ${result.settledCount || 0} 单、建单 ${result.createdOrders || 0}，${result.skippedReasons.join('、')}`)
  else if (result)
    toast.success(`一轮经营完成：结算 ${result.settledCount || 0} 单、建单 ${result.createdOrders || 0}`)
  else if (store.actionError)
    toast.error(store.actionError)
}

async function restockAll() {
  const res = await store.runAction('restock', '/api/restaurant/restock', {})
  if (res)
    toast.success('已发起一键补货')
  else if (store.actionError)
    toast.error(store.actionError)
}

async function settleAllDue() {
  const dueIds = activeOrders.value.filter(o => isOrderDue(o, now.value)).map(o => o.orderId)
  if (!dueIds.length) {
    toast.info('当前没有到期订单')
    return
  }
  const res = await store.runAction('settle-due', '/api/restaurant/orders/settle', { orderIds: dueIds })
  if (res?.errors?.length)
    toast.warning(`已结算 ${res.settledCount} 单，${res.errors[0]}`)
  else if (res)
    toast.success(`已结算 ${res.settledCount} 单`)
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
  else if (res)
    toast.info(res.reason || '本次未摆放家具')
  else if (store.actionError)
    toast.error(store.actionError)
}
</script>

<template>
  <div class="page-stack flex flex-col gap-5">
    <RestaurantGate v-model:auto-refresh="autoRefresh" @refresh="loadAll(false)">
      <div class="overview-grid">
        <!-- 餐厅身份与等级 -->
        <section class="ov-card ov-account">
          <div class="ov-account__head">
            <div class="ov-avatar" :class="{ 'is-online': connected }">
              <span class="i-carbon-restaurant" />
              <i class="ov-avatar__dot" />
            </div>
            <div class="min-w-0 flex-1">
              <div class="ov-account__name-row">
                <strong class="ov-account__name" :title="restaurant.name || '未命名餐厅'">{{ restaurant.name || '未命名餐厅' }}</strong>
                <span class="ov-level">餐厅 Lv.{{ restaurant.level || 1 }}</span>
              </div>
              <div class="ov-presence">
                <span class="ov-presence__state" :class="connected ? 'is-online' : 'is-offline'">{{ connected ? '在线' : '离线' }}</span>
                <span class="ov-presence__item">装修值 {{ overview.decorScore ?? 0 }}</span>
                <button type="button" class="ov-presence__item hover:underline" @click="router.push('/restaurant/personal?tab=decor')">
                  餐厅装修 · {{ overview.placedFurnitureCount ?? 0 }} 件家具
                </button>
                <BaseBadge v-if="overview.newFurniture" tone="warning">
                  有新家具待摆放
                </BaseBadge>
              </div>
            </div>
          </div>

          <div class="ov-exp">
            <div class="ov-exp__labels">
              <span>餐厅经验</span>
              <span class="ov-exp__value">
                {{ formatNum(expHint.exp) }} / {{ expHint.next ? formatNum(expHint.next) : '—' }}
                <b>{{ Math.floor(expHint.percent) }}%</b>
              </span>
            </div>
            <div class="ov-exp__track">
              <div class="ov-exp__bar" :style="{ width: `${expHint.percent}%` }" />
            </div>
          </div>

          <div class="ov-account__foot">
            <span>{{ expHint.next ? `距 Lv.${expHint.level + 1} 还差 ${formatNum(expHint.remaining)} 经验` : '暂无更高一级门槛信息' }}</span>
          </div>
        </section>

        <!-- 资产 -->
        <section class="ov-card">
          <h3 class="ov-card__title">
            餐厅资产
          </h3>
          <div class="ov-tiles">
            <div v-for="item in assetTiles" :key="item.key" class="ov-tile">
              <span class="ov-tile__label"><span :class="item.icon" />{{ item.label }}</span>
              <strong class="ov-tile__value" :title="item.value">{{ item.value }}</strong>
            </div>
          </div>
        </section>

        <!-- 经营概况 -->
        <section class="ov-card">
          <h3 class="ov-card__title">
            经营概况
          </h3>
          <div class="ov-tiles">
            <div v-for="item in statusTiles" :key="item.key" class="ov-tile">
              <span class="ov-tile__label"><span :class="item.icon" />{{ item.label }}</span>
              <strong class="ov-tile__value">{{ item.value }}</strong>
            </div>
          </div>
          <div v-for="dish in activeResearch" :key="dish.recipeId" class="mt-3 text-xs text-ink-2">
            <div class="flex flex-wrap justify-between gap-1">
              <span>研发中 · {{ dish.name }}（{{ dish.percent }}%）</span>
              <span>{{ dish.remaining }}</span>
            </div>
            <div class="ov-exp__track">
              <div class="ov-exp__bar" :style="{ width: `${dish.percent}%` }" />
            </div>
          </div>
          <div v-if="recent && (recent.attempts || recent.settled || recent.restock)" class="mt-3 text-xs text-ink-2 space-y-1">
            <p>近 60 分钟自动经营 · 建单成功 {{ recent.created }}/{{ recent.attempts }}，结算 {{ recent.settled }} 单</p>
            <p>结算收入 {{ formatNum(recent.gold) }} 金币，补货支出 {{ formatNum(recent.restock) }} 金币</p>
            <p v-if="recent.attempts > recent.created" class="text-warning">
              {{ recent.attempts - recent.created }} 次建单未确认，{{ overview.lowStockSlotCount ? '建议先检查库存' : '请查看经营日志' }}
            </p>
          </div>
          <p v-if="staffing" class="mt-3 text-xs text-ink-2">
            {{ staffing.stoves }} 个灶台 · 在岗 / 建议
            <span v-for="(name, i) in ['厨师', '服务员', '安保']" :key="name" class="ml-2">
              {{ name }} {{ staffing.counts[i + 1] }}/{{ staffing.targets[i + 1] }}
            </span>
          </p>
          <div v-if="lastRun" class="mt-3 text-xs text-ink-2 space-y-1">
            <p>最近自动经营 · {{ formatTime(lastRun.at) }}</p>
            <p v-if="lastRun.reason">
              {{ lastRun.reason }}
            </p>
            <template v-else>
              <p>本轮建单 {{ lastRun.created }}，当场结算 {{ lastRun.settled }}<span v-if="lastRun.errors">，异常 {{ lastRun.errors }} 项，请查看运行日志</span></p>
              <p v-if="lastRun.wages">领取 {{ lastRun.wages.count }} 笔兼职薪资，获得 {{ lastRun.wages.gold }} 美食金币</p>
              <p v-if="lastRun.takeout">
                {{ lastRun.takeout.name }} × {{ lastRun.takeout.count }}，售出 {{ lastRun.takeout.sold }} 份，获得 {{ lastRun.takeout.gold }} 金币、{{ lastRun.takeout.exp }} 经验
              </p>
              <p v-if="lastRun.visits">
                串门尝试 {{ lastRun.visits.attempted }} 人，清理 {{ lastRun.visits.cleaned }} 处垃圾，获得 {{ lastRun.visits.cleanExp }} 经验
                <span v-if="lastRun.visits.dishes">，蹭饭 {{ lastRun.visits.dishes }} 次，获得 {{ lastRun.visits.coin }} 金币、{{ lastRun.visits.moochExp }} 经验</span>
              </p>
              <p v-if="lastRun.dueSettlement">
                {{ formatTime(lastRun.dueSettlement.at) }} 到期结算 {{ lastRun.dueSettlement.count }} 单，获得 {{ lastRun.dueSettlement.gold }} 金币、{{ lastRun.dueSettlement.exp }} 经验
                <span v-if="lastRun.dueSettlement.errors">，异常 {{ lastRun.dueSettlement.errors }} 项，请查看运行日志</span>
              </p>
              <p v-if="lastRun.restock">
                {{ lastRun.restock }}
              </p>
              <p v-if="overview?.newFurniture && lastRun.furniture">
                家具摆放：{{ lastRun.furniture }}
              </p>
              <p v-if="lastRun.claimedTasks">
                本轮领取每日和成长任务奖励 {{ lastRun.claimedTasks }} 项
              </p>
              <p v-if="lastRun.pendingStudy">
                学艺召回待确认 {{ lastRun.pendingStudy }} 条，稍后自动复查
              </p>
            </template>
          </div>
          <p v-else class="mt-3 text-xs text-ink-3">
            本次运行暂无自动经营记录
          </p>
        </section>
      </div>

      <div class="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <!-- 经营操作 -->
        <section class="farm-card rounded-2xl p-5 lg:col-span-2">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h3 class="flex items-center gap-2 text-lg text-ink font-display font-medium">
              <span class="i-carbon-operations-record" />经营操作
            </h3>
            <BaseButton variant="text" size="sm" to="/restaurant/settings?tab=automation">
              自动循环设置
              <span class="i-carbon-chevron-right ml-0.5 text-xs" />
            </BaseButton>
          </div>
          <p class="mt-1 text-xs text-ink-3">
            下方勾选仅作用于手动「一键经营」；后台定时自动经营请在「自动循环设置」中开启。
          </p>
          <div class="grid grid-cols-2 mt-3 gap-2.5 sm:grid-cols-4">
            <BaseSwitch v-model="options.restock" label="智能补货" />
            <BaseSwitch v-model="options.settle" label="结算到期订单" />
            <BaseSwitch v-model="options.create" label="空闲餐桌接单" />
            <BaseSwitch v-model="options.cleanSelf" label="清理自家垃圾" />
          </div>
          <div class="mt-3 flex flex-wrap items-center gap-2">
            <label class="flex items-center gap-2 text-xs text-ink-2">
              <span class="shrink-0 whitespace-nowrap">补货保底金币</span>
              <BaseInput v-model.number="options.minRestockGold" type="number" class="w-28" />
            </label>
          </div>
          <div class="mt-4 flex flex-wrap gap-2">
            <BaseButton variant="primary" :loading="store.actionLoading === 'cycle'" @click="runCycle">
              一键经营
            </BaseButton>
            <BaseButton variant="secondary" :loading="store.actionLoading === 'restock'" @click="restockAll">
              一键补货
            </BaseButton>
            <BaseButton variant="secondary" :disabled="!dueOrderCount" :loading="store.actionLoading === 'settle-due'" @click="settleAllDue">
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

        <!-- 待处理与快捷入口 -->
        <section class="farm-card rounded-2xl p-5">
          <h3 class="mb-3 flex items-center gap-2 text-lg text-ink font-display font-medium">
            <span class="i-carbon-task" />待处理与入口
          </h3>
          <div class="grid grid-cols-2 gap-2">
            <button
              v-for="item in todoItems"
              :key="item.key"
              type="button"
              class="restaurant-todo"
              :class="{ 'is-zero': item.value === 0 }"
              @click="router.push(item.to)"
            >
              <span class="min-w-0 flex items-center gap-1.5">
                <span class="shrink-0 text-base" :class="item.icon" />
                <span class="truncate text-xs text-ink-3">{{ item.label }}</span>
              </span>
              <b v-if="item.value !== null">{{ item.value }}</b>
              <span v-else class="i-carbon-chevron-right text-xs text-ink-3" />
            </button>
          </div>
        </section>
      </div>
    </RestaurantGate>
  </div>
</template>

<style scoped src="@/styles/overview.css"></style>

<style scoped>
.restaurant-todo {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 9px 12px;
  border: 1px solid transparent;
  border-radius: 12px;
  background: var(--ui-surface-soft);
  text-align: left;
  cursor: pointer;
  font-variant-numeric: tabular-nums;
  transition:
    border-color 0.15s ease,
    background-color 0.15s ease;
}

.restaurant-todo b {
  font-size: 15px;
  color: var(--ui-ink);
}

.restaurant-todo.is-zero {
  opacity: 0.6;
}

.restaurant-todo:hover,
.restaurant-todo:focus-visible {
  border-color: color-mix(in srgb, var(--ui-primary) 35%, transparent);
  background: var(--ui-primary-soft);
}
</style>
