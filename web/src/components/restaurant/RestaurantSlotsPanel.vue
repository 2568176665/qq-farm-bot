<script setup lang="ts">
import { computed, onMounted } from 'vue'
import BaseBadge from '@/components/ui/BaseBadge.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useRestaurantStore } from '@/stores/restaurant'
import { useToastStore } from '@/stores/toast'
import { buildDishNameMap, formatDishName } from './restaurant-shared'

const store = useRestaurantStore()
const toast = useToastStore()

const slots = computed<any[]>(() => store.overview?.slots || [])
const dishNameMap = computed(() => buildDishNameMap(store.dishCatalog))

onMounted(() => {
  if (store.overview?.available && !store.dishCatalog && store.accountId)
    void store.fetchDishCatalog(store.accountId)
})

function restockMessage(label: string, added: number, cost: number) {
  const costText = cost > 0 ? `，消耗 ${cost.toLocaleString()} 餐厅金币` : ''
  return `${label}：补货 ${added} 份${costText}`
}

async function restockAll() {
  const before = new Map(slots.value.map(s => [Number(s.slotId), Number(s.stock || 0)]))
  const res = await store.runAction('restock', '/api/restaurant/restock', {})
  if (res) {
    const updated = Array.isArray(res.slots) ? res.slots : []
    const added = updated.reduce((sum: number, s: any) => sum + Math.max(0, Number(s.stock || 0) - (before.get(Number(s.slotId)) || 0)), 0)
    const cost = Math.abs(Number(res.cost?.count || 0))
    if (added > 0 || cost > 0) {
      toast.success(restockMessage('一键补货完成', added, cost))
    }
    else {
      toast.info('本次未补货（库存充足或无需补货）')
    }
  }
  else if (store.actionError) {
    toast.error(store.actionError)
  }
}

async function restockSlot(slot: any) {
  const missing = Number(slot.maxStock || 0) - Number(slot.stock || 0)
  if (!slot.recipeId || !(missing > 0))
    return
  const beforeStock = Number(slot.stock || 0)
  const res = await store.runAction(`restock-${slot.slotId}`, '/api/restaurant/restock', {
    slotId: slot.slotId,
    recipeId: slot.recipeId,
    count: missing,
  })
  if (res) {
    const updated = (res.slots || []).find((s: any) => Number(s.slotId) === Number(slot.slotId))
    const cost = Math.abs(Number(res.cost?.count || 0))
    const added = updated ? Math.max(0, Number(updated.stock || 0) - beforeStock) : (cost > 0 ? missing : 0)
    if (added > 0 || cost > 0) {
      toast.success(restockMessage(`槽位 ${slot.slotId} 已补货`, added, cost))
    }
    else {
      toast.warning(`槽位 ${slot.slotId} 未确认库存增长，请刷新核对`)
    }
  }
  else if (store.actionError) {
    toast.error(store.actionError)
  }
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

async function autoReplace() {
  const res = await store.runAction('auto-replace', '/api/restaurant/dish/auto-replace', {})
  if (res?.replacedCount)
    toast.success(`已更换 ${res.replacedCount} 个槽位的菜品`)
  else if (res)
    toast.info('本次未更换菜品')
  else if (store.actionError)
    toast.error(store.actionError)
}
</script>

<template>
  <div class="personal-panel">
    <section class="farm-card rounded-2xl p-4">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h3 class="text-sm text-ink font-bold">
          菜品槽位
        </h3>
        <div class="flex flex-wrap gap-2">
          <BaseButton size="sm" variant="secondary" :loading="store.actionLoading === 'restock'" @click="restockAll">
            一键补货
          </BaseButton>
          <BaseButton size="sm" variant="secondary" :loading="store.actionLoading === 'auto-replace'" @click="autoReplace">
            上架更优已掌握菜品
          </BaseButton>
        </div>
      </div>

      <p class="mt-2 text-xs text-ink-3">
        智能补货在已上架菜品库存低于 20 份时触发，容量不足 20 份时以容量为准。空槽位需先上架菜品。
      </p>
      <div class="grid grid-cols-1 mt-3 gap-2.5 sm:grid-cols-2">
        <div v-for="slot in slots" :key="slot.slotId" class="border border-line rounded-xl bg-surface1 p-3">
          <div class="flex items-center justify-between">
            <span class="text-sm text-ink font-medium">{{ slot.kind === 1 ? '主菜槽' : '配餐槽' }} {{ (slot.slotId - 1) % 3 + 1 }}</span>
            <BaseBadge :tone="slot.stock > 0 ? 'success' : 'neutral'">
              {{ slot.recipeId ? `库存 ${slot.stock}/${slot.maxStock}` : '空槽位' }}
            </BaseBadge>
          </div>
          <div class="mt-2 min-h-5 truncate text-sm text-ink" :class="{ 'text-ink-3': !slot.recipeId }" :title="formatDishName(slot.recipeId, dishNameMap)">
            {{ formatDishName(slot.recipeId, dishNameMap) }}
          </div>
          <div class="mt-2 h-1.5 overflow-hidden rounded-full bg-surface3">
            <div
              class="h-full rounded-full bg-success transition-[width]"
              :style="{ width: `${slot.recipeId && slot.maxStock > 0 ? Math.min(100, Math.round((slot.stock / slot.maxStock) * 100)) : 0}%` }"
            />
          </div>
          <div class="mt-3 flex items-center justify-end gap-2">
            <BaseButton size="sm" variant="secondary" :disabled="!slot.recipeId || !(slot.maxStock > slot.stock)" :loading="store.actionLoading === `restock-${slot.slotId}`" @click="restockSlot(slot)">
              补满
            </BaseButton>
            <BaseButton size="sm" variant="secondary" :loading="store.actionLoading === `replace-${slot.slotId}`" @click="replaceDish(slot)">
              上架 / 换菜
            </BaseButton>
          </div>
        </div>
      </div>
      <p v-if="!slots.length" class="mt-2 text-xs text-ink-3">
        暂未读取到菜品槽位。
      </p>
    </section>
  </div>
</template>
