<script setup lang="ts">
import { NTab } from 'naive-ui/es/tabs'
import { computed, defineAsyncComponent } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import PageTabs from '@/components/PageTabs.vue'
import { useRestaurantLoader } from '@/components/restaurant/restaurant-shared'
import RestaurantGate from '@/components/restaurant/RestaurantGate.vue'

type Section = 'personal' | 'illustrated' | 'activity' | 'friends'
interface Tab {
  key: string
  label: string
  icon: string
  panel: any
  props?: Record<string, unknown>
  instance?: string
}

const RestaurantTablesPanel = defineAsyncComponent(() => import('@/components/restaurant/RestaurantTablesPanel.vue'))
const RestaurantDecorRoom = defineAsyncComponent(() => import('@/components/restaurant/RestaurantDecorRoom.vue'))
const RestaurantRewardsPanel = defineAsyncComponent(() => import('@/components/restaurant/RestaurantRewardsPanel.vue'))
const RestaurantSlotsPanel = defineAsyncComponent(() => import('@/components/restaurant/RestaurantSlotsPanel.vue'))
const RestaurantStaffPanel = defineAsyncComponent(() => import('@/components/restaurant/RestaurantStaffPanel.vue'))
const RestaurantBagPanel = defineAsyncComponent(() => import('@/components/restaurant/RestaurantBagPanel.vue'))
const RestaurantRecipeProgressPanel = defineAsyncComponent(() => import('@/components/restaurant/RestaurantRecipeProgressPanel.vue'))
const RestaurantDishCatalogPanel = defineAsyncComponent(() => import('@/components/restaurant/RestaurantDishCatalogPanel.vue'))
const RestaurantActivityPanel = defineAsyncComponent(() => import('@/components/restaurant/RestaurantActivityPanel.vue'))
const RestaurantFriendsPanel = defineAsyncComponent(() => import('@/components/restaurant/RestaurantFriendsPanel.vue'))

const SECTIONS: Record<Section, Tab[]> = {
  personal: [
    { key: 'tables', label: '餐桌订单', icon: 'i-carbon-restaurant', panel: RestaurantTablesPanel },
    { key: 'tasks', label: '我的任务', icon: 'i-carbon-task', panel: RestaurantRewardsPanel, props: { kind: 'tasks' } },
    { key: 'slots', label: '菜品槽位', icon: 'i-carbon-grid', panel: RestaurantSlotsPanel },
    { key: 'staff', label: '员工学艺', icon: 'i-carbon-user-identification', panel: RestaurantStaffPanel },
    { key: 'bag', label: '我的背包', icon: 'i-carbon-box', panel: RestaurantBagPanel },
    { key: 'mall', label: '商城', icon: 'i-carbon-shopping-cart', panel: RestaurantRewardsPanel, props: { kind: 'mall' } },
    { key: 'decor', label: '餐厅装修', icon: 'i-carbon-paint-brush', panel: RestaurantDecorRoom },
  ],
  illustrated: [
    { key: 'progress', label: '研究进度', icon: 'i-carbon-chemistry', panel: RestaurantRecipeProgressPanel },
    { key: 'catalog', label: '菜谱目录', icon: 'i-carbon-book', panel: RestaurantDishCatalogPanel },
  ],
  activity: [
    { key: 'open-task', label: '开业大吉', icon: 'i-carbon-task', panel: RestaurantActivityPanel, props: { kind: 'open-task' }, instance: 'activity' },
    { key: 'boom-order', label: '爆单计划', icon: 'i-carbon-chart-line-smooth', panel: RestaurantActivityPanel, props: { kind: 'boom-order' }, instance: 'activity' },
    { key: 'reunion', label: '餐厅相聚', icon: 'i-carbon-events', panel: RestaurantActivityPanel, props: { kind: 'reunion' }, instance: 'activity' },
  ],
  friends: [
    { key: 'friends', label: '好友串门', icon: 'i-carbon-user-multiple', panel: RestaurantFriendsPanel },
  ],
}

const route = useRoute()
const router = useRouter()
const section = computed<Section>(() => (route.meta.restaurantSection as Section) || 'personal')
const tabs = computed(() => SECTIONS[section.value] || SECTIONS.personal)
const current = computed(() => tabs.value.find(tab => tab.key === route.query.tab) || tabs.value[0]!)

const { autoRefresh, currentAccountId, loadAll } = useRestaurantLoader({
  loadCatalog: true,
  loadActivity: section.value === 'activity',
})

function selectTab(key: string) {
  if (key === current.value.key)
    return
  void router.replace({ query: { ...route.query, tab: key === tabs.value[0]!.key ? undefined : key } }).catch(() => {})
}
</script>

<template>
  <div class="page-stack restaurant-page flex flex-col gap-4">
    <PageTabs v-if="tabs.length > 1" :value="current.key" @update:value="selectTab">
      <NTab v-for="tab in tabs" :key="tab.key" :name="tab.key">
        <span class="inline-flex items-center gap-2"><span :class="tab.icon" />{{ tab.label }}</span>
      </NTab>
    </PageTabs>

    <RestaurantGate v-model:auto-refresh="autoRefresh" @refresh="loadAll(section === 'illustrated')">
      <component :is="current.panel" :key="`${currentAccountId}:${current.instance || current.key}`" v-bind="current.props" />
    </RestaurantGate>
  </div>
</template>

<style scoped>
:deep(.personal-panel) {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 16px;
}

@media (max-width: 640px) {
  :deep(.personal-panel) {
    gap: 12px;
  }
}
</style>
