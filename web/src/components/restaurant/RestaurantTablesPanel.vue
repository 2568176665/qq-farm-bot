<script setup lang="ts">
import { computed, onMounted } from 'vue'
import BaseBadge from '@/components/ui/BaseBadge.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useRestaurantStore } from '@/stores/restaurant'
import { useToastStore } from '@/stores/toast'
import { buildDishNameMap, formatDishName, isOrderDue, orderRemaining, useRestaurantNow } from './restaurant-shared'

const store = useRestaurantStore()
const toast = useToastStore()
const now = useRestaurantNow()

const tables = computed<any[]>(() => store.overview?.tables || [])
const activeOrders = computed<any[]>(() => store.overview?.activeOrders || [])
const dishNameMap = computed(() => buildDishNameMap(store.dishCatalog))

onMounted(() => {
  if (store.overview?.available && !store.dishCatalog && store.accountId)
    void store.fetchDishCatalog(store.accountId)
})

async function createOrder(table: any) {
  const res = await store.runAction(`create-${table.instanceId}`, '/api/restaurant/orders/create', { tableInstanceId: table.instanceId })
  if (res?.createdOrder)
    toast.success(`餐桌 ${table.instanceId} 已接单 #${res.createdOrder.orderId}`)
  else if (res)
    toast.info('未返回新订单，请核对餐桌状态')
  else if (store.actionError)
    toast.error(store.actionError)
}

async function settleOrder(order: any) {
  const res = await store.runAction(`settle-${order.orderId}`, '/api/restaurant/orders/settle', { orderIds: [order.orderId] })
  if (res && !res.settledCount)
    toast.info('本次没有订单结算')
  else if (res)
    toast.success(`订单 ${order.orderId} 结算完成：+${res.goldGain} 金币 / +${res.expGain} 经验`)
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
</script>

<template>
  <div class="personal-panel">
    <section class="farm-card rounded-2xl p-4">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h3 class="text-sm text-ink font-bold">
          餐桌状态（闲置 {{ store.overview?.idleTableCount ?? 0 }} / {{ tables.length }}）
        </h3>
        <BaseButton
          v-if="activeOrders.length"
          :disabled="!activeOrders.some(o => isOrderDue(o, now))"
          size="sm"
          variant="secondary"
          :loading="store.actionLoading === 'settle-due'"
          @click="settleAllDue"
        >
          结算全部到期订单
        </BaseButton>
      </div>
      <div class="mt-3 flex flex-wrap gap-2">
        <template v-for="t in tables" :key="t.instanceId">
          <div class="flex items-center gap-2 border border-info-border rounded-xl px-3 py-1.5 text-sm">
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
    </section>

    <section class="farm-card rounded-2xl p-4">
      <h3 class="text-sm text-ink font-bold">
        进行中订单（{{ activeOrders.length }}）
      </h3>
      <div v-if="activeOrders.length" class="mt-3 overflow-x-auto">
        <table class="w-full text-left text-xs">
          <thead class="text-ink-3">
            <tr>
              <th class="py-1 pr-2">
                订单号
              </th>
              <th class="py-1 pr-2">
                餐桌
              </th>
              <th class="py-1 pr-2">
                主菜
              </th>
              <th class="py-1 pr-2">
                配餐
              </th>
              <th class="py-1 pr-2">
                剩余时间
              </th>
              <th class="py-1 pr-2">
                操作
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="o in activeOrders" :key="o.orderId" class="border-t border-info-border">
              <td class="py-1.5 pr-2">
                #{{ o.orderId }}
              </td>
              <td class="py-1.5 pr-2">
                {{ o.tableInstanceId }}
              </td>
              <td class="py-1.5 pr-2">
                {{ o.mainRecipeId ? formatDishName(o.mainRecipeId, dishNameMap) : '-' }}
              </td>
              <td class="py-1.5 pr-2">
                {{ o.sideRecipeId ? formatDishName(o.sideRecipeId, dishNameMap) : '-' }}
              </td>
              <td class="py-1.5 pr-2 tabular-nums">
                {{ orderRemaining(o, now) }}
              </td>
              <td class="py-1.5 pr-2">
                <BaseButton size="sm" variant="ghost" :disabled="!isOrderDue(o, now)" :loading="store.actionLoading === `settle-${o.orderId}`" @click="settleOrder(o)">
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
  </div>
</template>
