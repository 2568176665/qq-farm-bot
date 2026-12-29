<script setup lang="ts">
import { computed } from 'vue'
import BaseBadge from '@/components/ui/BaseBadge.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useRestaurantStore } from '@/stores/restaurant'
import { useToastStore } from '@/stores/toast'

const store = useRestaurantStore()
const toast = useToastStore()
const items = computed<any[]>(() => store.overview?.items || [])

const hasTakeout = computed(() => items.value.some(item => item.id === 80041 && item.count > 0))

async function useTakeout() {
  if (!hasTakeout.value)
    return
  const res = await store.runAction('use-takeout', '/api/restaurant/takeout/use', { maxCount: 1 })
  if (res?.usedCount)
    toast.success('已使用 1 份小份外卖')
  else if (res)
    toast.info('没有可用的小份外卖')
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
        <BaseButton size="sm" variant="secondary" :disabled="!hasTakeout" :loading="store.actionLoading === 'use-takeout'" @click="useTakeout">
          {{ hasTakeout ? '使用 1 份小份外卖' : '暂无小份外卖' }}
        </BaseButton>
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
