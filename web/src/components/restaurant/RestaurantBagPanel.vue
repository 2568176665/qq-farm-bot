<script setup lang="ts">
import { computed } from 'vue'
import BaseBadge from '@/components/ui/BaseBadge.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useRestaurantStore } from '@/stores/restaurant'
import { useToastStore } from '@/stores/toast'
import { itemName } from './restaurant-shared'

const store = useRestaurantStore()
const toast = useToastStore()
const items = computed<any[]>(() => store.overview?.items || [])

const takeouts = computed(() => items.value.filter(item => [80041, 80042, 80043].includes(item.id) && item.count > 0))

async function useTakeout(itemId: number) {
  if (store.actionLoading || !takeouts.value.some(item => item.id === itemId))
    return
  const res = await store.runAction(`use-takeout-${itemId}`, '/api/restaurant/item/use', { itemId, count: 1 })
  const sale = res?.takeoutResult
  if (sale)
    toast.success(`${itemName(itemId)} × ${sale.usedPackCount}，售出 ${sale.totalSoldPortions} 份，获得 ${sale.goldGain} 金币、${sale.expGain} 经验`)
  else if (store.actionError)
    toast.error(store.actionError)
}
</script>

<template>
  <div class="personal-panel">
    <section class="farm-card rounded-2xl p-4">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h3 class="text-sm text-ink font-bold">
          餐厅道具背包（{{ items.length }}）
        </h3>
        <div class="flex flex-wrap gap-2">
          <BaseButton
            v-for="pack in takeouts" :key="pack.id" size="sm" variant="secondary"
            :disabled="!!store.actionLoading" :loading="store.actionLoading === `use-takeout-${pack.id}`"
            @click="useTakeout(pack.id)"
          >
            使用 {{ itemName(pack.id) }} × 1
          </BaseButton>
        </div>
      </div>
      <div v-if="items.length" class="mt-3 flex flex-wrap gap-2">
        <BaseBadge v-for="item in items" :key="item.id" tone="info">
          {{ item.name || item.id }} × {{ item.count }}
        </BaseBadge>
      </div>
      <p v-else class="mt-2 text-xs text-ink-3">
        当前没有实体道具。
      </p>
    </section>
  </div>
</template>
