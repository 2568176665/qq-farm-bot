<script setup lang="ts">
import { NButton } from 'naive-ui/es/button'
import { NTab } from 'naive-ui/es/tabs'
import { storeToRefs } from 'pinia'
import { computed, defineAsyncComponent, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import PageTabs from '@/components/PageTabs.vue'
import { provideRanchActions, useRanchUnmountReset } from '@/components/ranch/ranch-shared'
import RanchQuoteModal from '@/components/ranch/RanchQuoteModal.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { useAccountStore } from '@/stores/account'
import { useRanchStore } from '@/stores/ranch'

type Section = 'personal' | 'illustrated' | 'mall' | 'friends' | 'activity'
/** instance 相同的页签共用一个面板实例（同一份数据，只切换展示），不重新读取。 */
interface Tab { key: string, label: string, icon: string, panel: any, props?: Record<string, unknown>, instance?: string }

const RanchAnimalsPanel = defineAsyncComponent(() => import('@/components/ranch/RanchAnimalsPanel.vue'))
const RanchFacilitiesPanel = defineAsyncComponent(() => import('@/components/ranch/RanchFacilitiesPanel.vue'))
const RanchLabPanel = defineAsyncComponent(() => import('@/components/ranch/RanchLabPanel.vue'))
const RanchDecorPanel = defineAsyncComponent(() => import('@/components/ranch/RanchDecorPanel.vue'))
const RanchBagPanel = defineAsyncComponent(() => import('@/components/ranch/RanchBagPanel.vue'))
const RanchTaskPanel = defineAsyncComponent(() => import('@/components/ranch/RanchTaskPanel.vue'))
const RanchBookPanel = defineAsyncComponent(() => import('@/components/ranch/RanchBookPanel.vue'))
const RanchMallPanel = defineAsyncComponent(() => import('@/components/ranch/RanchMallPanel.vue'))
const RanchFriendsPanel = defineAsyncComponent(() => import('@/components/ranch/RanchFriendsPanel.vue'))
const RanchActivityPanel = defineAsyncComponent(() => import('@/components/ranch/RanchActivityPanel.vue'))

// 与农场对应页面使用同样的分区：个人（牧场/设施/背包/任务）、图鉴、商城等。
const SECTIONS: Record<Section, Tab[]> = {
  personal: [
    { key: 'animals', label: '我的牧场', icon: 'i-carbon-pet-image-o', panel: RanchAnimalsPanel },
    { key: 'facilities', label: '牧场设施', icon: 'i-carbon-building', panel: RanchFacilitiesPanel },
    { key: 'lab', label: '动物培育所', icon: 'i-carbon-chemistry', panel: RanchLabPanel },
    { key: 'decor', label: '装扮', icon: 'i-carbon-star', panel: RanchDecorPanel },
    { key: 'bag', label: '我的背包', icon: 'i-carbon-box', panel: RanchBagPanel },
    { key: 'tasks', label: '我的任务', icon: 'i-carbon-task', panel: RanchTaskPanel },
  ],
  illustrated: [
    { key: 'normal', label: '动物图鉴', icon: 'i-carbon-book', panel: RanchBookPanel, props: { kind: 'normal' }, instance: 'book' },
    { key: 'giant', label: '巨大图鉴', icon: 'i-carbon-gem', panel: RanchBookPanel, props: { kind: 'giant' }, instance: 'book' },
    { key: 'shiny', label: '闪耀图鉴', icon: 'i-carbon-star', panel: RanchBookPanel, props: { kind: 'shiny' }, instance: 'book' },
  ],
  mall: [
    { key: 'shop', label: '牧场商店', icon: 'i-carbon-shopping-bag', panel: RanchMallPanel, props: { tab: 'shop' } },
    { key: 'market', label: '仓鼠集市', icon: 'i-carbon-store', panel: RanchMallPanel, props: { tab: 'market' } },
    { key: 'cans', label: '礼包商城', icon: 'i-carbon-shopping-cart', panel: RanchMallPanel, props: { tab: 'cans' } },
  ],
  friends: [{ key: 'friends', label: '好友', icon: 'i-carbon-user-multiple', panel: RanchFriendsPanel }],
  activity: [{ key: 'activity', label: '活动', icon: 'i-carbon-gift', panel: RanchActivityPanel }],
}

const route = useRoute()
const router = useRouter()
const { currentAccountId } = storeToRefs(useAccountStore())
const { pending } = provideRanchActions()
const ranchStore = useRanchStore()
const { busy, quoting, error: ranchError } = storeToRefs(ranchStore)
// 读取中允许切换页签（旧请求的结果会被丢弃）；写入和确认期间锁定。
const locked = computed(() => busy.value || !!pending.value)
const quoteStartedAt = ref(0)
const quoteNow = ref(Date.now())
watch(busy, (isBusy, _, onCleanup) => {
  if (!isBusy)
    return
  quoteStartedAt.value = Date.now()
  quoteNow.value = Date.now()
  const timer = setInterval(() => { quoteNow.value = Date.now() }, 1000)
  onCleanup(() => clearInterval(timer))
})
const quoteElapsed = computed(() => quoteStartedAt.value ? Math.max(0, Math.floor((quoteNow.value - quoteStartedAt.value) / 1000)) : 0)
useRanchUnmountReset()

const section = computed<Section>(() => (route.meta.ranchSection as Section) || 'personal')
const tabs = computed(() => SECTIONS[section.value] || SECTIONS.personal)
const current = computed(() => tabs.value.find(tab => tab.key === route.query.tab) || tabs.value[0]!)

function selectTab(key: string) {
  if (key === current.value.key || locked.value)
    return
  router.replace({ query: { ...route.query, tab: key === tabs.value[0]!.key ? undefined : key } })
}
</script>

<template>
  <div class="page-stack ranch-page">
    <div v-if="busy && !pending" class="ranch-status-banner" role="status" aria-live="polite">
      <span class="i-svg-spinners-90-ring-with-bg text-lg" aria-hidden="true" />
      <span class="min-w-0 flex-1">
        正在读取操作条件，请稍候…（期间操作按钮暂时锁定）
        <span class="ml-2 text-xs opacity-80">已等待 {{ quoteElapsed }} 秒</span>
        <span v-if="quoteElapsed > 10" class="ml-2 font-medium text-warning">服务器响应较慢，仍在加载中（可点击「取消等待」）</span>
      </span>
      <small v-if="quoting" class="text-xs opacity-75">{{ quoting }}</small>
      <NButton v-if="quoting" size="small" secondary @click="ranchStore.cancelQuote()">
        取消等待
      </NButton>
    </div>
    <div v-else-if="ranchError" class="ranch-status-banner is-error" role="alert">
      <span class="i-carbon-warning-alt text-base" aria-hidden="true" />
      <span class="min-w-0 flex-1">{{ ranchError }}（可重试或关闭提示）</span>
      <NButton size="tiny" secondary @click="ranchStore.clearError()">
        关闭
      </NButton>
    </div>
    <p v-if="locked" class="m-0 text-xs text-ink-3">操作处理中，完成后自动恢复。</p>

    <PageTabs v-if="tabs.length > 1" :value="current.key" @update:value="selectTab">
      <NTab v-for="tab in tabs" :key="tab.key" :name="tab.key" :disabled="locked && tab.key !== current.key">
        <span class="inline-flex items-center gap-2"><span :class="tab.icon" />{{ tab.label }}</span>
      </NTab>
    </PageTabs>

    <EmptyState v-if="!currentAccountId" title="请先选择账号" description="在左侧选择账号后查看牧场" icon="i-carbon-user-avatar" />
    <component :is="current.panel" v-else :key="`${currentAccountId}:${current.instance || current.key}`" v-bind="current.props" />

    <RanchQuoteModal />
  </div>
</template>

<style scoped>
/* 活动详情铺满内容区时，把剩余高度继续传给活动外壳。 */
.ranch-page {
  display: flex;
  min-width: 0;
  min-height: 0;
  flex: 1 1 auto;
  flex-direction: column;
}

/* 与农场个人页一致：面板纵向排列，Tab 吸顶，工具栏在桌面端吸在 Tab 下方。 */
:deep(.personal-panel) {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 16px;
}

:deep(.personal-panel__card) {
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.ranch-status-banner {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 10px;
  padding: 10px 14px;
  border: 1px solid color-mix(in srgb, var(--ui-primary) 30%, transparent);
  border-radius: var(--ui-radius-control);
  color: var(--ui-ink);
  background: var(--ui-primary-soft);
  font-size: 13px;
}

.ranch-status-banner.is-error {
  border-color: color-mix(in srgb, var(--ui-danger) 35%, transparent);
  color: var(--ui-danger);
  background: var(--ui-danger-soft);
}

@media (max-width: 640px) {
  :deep(.personal-panel) {
    gap: 12px;
  }
}
</style>
