<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import BaseBadge from '@/components/ui/BaseBadge.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useRestaurantStore } from '@/stores/restaurant'
import { useToastStore } from '@/stores/toast'
import { recipeStatusLabel, useRestaurantCycleOptions } from './restaurant-shared'

const store = useRestaurantStore()
const toast = useToastStore()
const options = useRestaurantCycleOptions()

const dishFilter = ref<'all' | 'researchable' | 'researching' | 'mastered'>('all')
const showAllDishes = ref(false)

onMounted(() => {
  if (store.overview?.available && !store.dishCatalog && store.accountId)
    void store.fetchDishCatalog(store.accountId)
})

const filteredDishes = computed<any[]>(() => {
  const all = store.dishCatalog?.dishes || []
  return all.filter((d: any) => {
    if (dishFilter.value === 'researchable')
      return d.status === 1
    if (dishFilter.value === 'researching')
      return d.status === 4
    if (dishFilter.value === 'mastered')
      return d.status === 2
    return true
  })
})
const visibleDishes = computed<any[]>(() => showAllDishes.value ? filteredDishes.value : filteredDishes.value.slice(0, 60))

async function researchStep() {
  const res = await store.runAction('research-step', '/api/restaurant/research/step', {
    minGold: Number(options.value.minRestockGold) || 0,
    autoTrial: true,
  })
  if (res?.startedRecipeId)
    toast.success(res.reason || '已发起研发')
  else if (res)
    toast.info(res.reason || '本次未发起研发')
  else if (store.actionError)
    toast.error(store.actionError)
}
</script>

<template>
  <div class="personal-panel">
    <section class="farm-card rounded-2xl p-4">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h3 class="text-sm text-ink font-bold">
          菜谱目录（{{ store.dishCatalog?.dishes?.length || 0 }} 道{{ store.overview?.cuisineName ? ` · 当前菜系 ${store.overview.cuisineName}` : '' }}）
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
        <BaseButton size="sm" variant="secondary" :loading="store.actionLoading === 'research-step'" @click="researchStep">
          推进一次菜谱研发（含试菜）
        </BaseButton>
        <BaseButton size="sm" variant="secondary" :loading="store.dishCatalogLoading" @click="store.fetchDishCatalog(store.accountId)">
          刷新目录
        </BaseButton>
      </div>

      <div v-if="store.dishCatalogLoading && !store.dishCatalog" class="mt-3 text-xs text-ink-3">
        正在读取菜谱目录…
      </div>
      <p v-else-if="!filteredDishes.length" class="mt-3 text-xs text-ink-3">
        {{ store.dishCatalog ? '当前筛选条件下没有菜谱' : '未读取到菜谱，请刷新目录' }}
      </p>
      <div v-else class="mt-3 overflow-x-auto">
        <table class="w-full text-left text-xs">
          <thead class="text-ink-3">
            <tr>
              <th class="py-1 pr-2">
                ID
              </th>
              <th class="py-1 pr-2">
                菜名
              </th>
              <th class="py-1 pr-2">
                类型
              </th>
              <th class="py-1 pr-2">
                解锁条件
              </th>
              <th class="py-1 pr-2">
                研发金币
              </th>
              <th class="py-1 pr-2">
                候选食材
              </th>
              <th class="py-1 pr-2">
                进度
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="d in visibleDishes" :key="d.recipeId" class="border-t border-info-border">
              <td class="py-1.5 pr-2">
                {{ d.recipeId }}
              </td>
              <td class="py-1.5 pr-2 text-ink font-medium">
                {{ d.name }}
              </td>
              <td class="py-1.5 pr-2">
                {{ d.dishType === '主餐' ? '主菜' : d.dishType || '菜品' }}
              </td>
              <td class="py-1.5 pr-2">
                {{ d.cond }}
              </td>
              <td class="py-1.5 pr-2 tabular-nums">
                {{ d.researchCost || '-' }}
              </td>
              <td class="py-1.5 pr-2 text-ink-3">
                {{ (d.candidateIngredients || []).slice(0, 5).map((i: any) => i.name).join('、') }}<template v-if="(d.candidateIngredients || []).length > 5">
                  …
                </template>
              </td>
              <td class="py-1.5 pr-2">
                <BaseBadge v-if="d.status === 1" tone="info">
                  {{ d.trialPassed ? '可研究' : '待试菜' }}
                </BaseBadge>
                <BaseBadge v-else-if="d.status === 2" tone="success">
                  已掌握
                </BaseBadge>
                <BaseBadge v-else-if="d.status === 4" tone="warning">
                  研发中
                </BaseBadge>
                <span v-else class="text-ink-3">{{ d.status == null ? '暂无进度记录' : recipeStatusLabel(d.status) }}</span>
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
  </div>
</template>
