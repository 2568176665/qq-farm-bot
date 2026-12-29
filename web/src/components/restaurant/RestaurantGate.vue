<script setup lang="ts">
import { computed } from 'vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { useAccountStore } from '@/stores/account'
import { useRestaurantStore } from '@/stores/restaurant'

withDefaults(defineProps<{
  autoRefresh?: boolean
  showToolbar?: boolean
}>(), {
  autoRefresh: true,
  showToolbar: true,
})

const emit = defineEmits<{
  'update:autoRefresh': [value: boolean]
  'refresh': []
}>()

const accountStore = useAccountStore()
const store = useRestaurantStore()
const currentAccountId = computed(() => String(accountStore.currentAccountId || ''))
const connected = computed(() => !!accountStore.currentAccount?.running)
const overview = computed(() => store.overview)
const available = computed(() => !!overview.value?.available)
</script>

<template>
  <EmptyState
    v-if="!currentAccountId"
    title="请先选择账号"
    description="在左侧选择账号后查看餐厅"
    icon="i-carbon-user-avatar"
  />
  <template v-else>
    <div v-if="showToolbar" class="flex flex-wrap items-center justify-end gap-3">
      <BaseSwitch
        :model-value="autoRefresh"
        label="每 30 秒自动刷新"
        @update:model-value="emit('update:autoRefresh', $event ?? false)"
      />
      <BaseButton variant="secondary" size="sm" :loading="store.loading" :disabled="!connected" @click="emit('refresh')">
        <span class="i-carbon-renew mr-1.5 text-sm" />
        刷新餐厅数据
      </BaseButton>
    </div>

    <div v-if="store.error" class="border border-danger/40 rounded-xl bg-danger-soft p-3 text-sm text-danger">
      {{ store.error }}
    </div>
    <div v-if="store.actionError" class="border border-danger/40 rounded-xl bg-danger-soft p-3 text-sm text-danger">
      {{ store.actionError }}
    </div>

    <EmptyState
      v-if="!connected"
      title="账号未运行"
      description="请先启动账号后读取餐厅数据"
      icon="i-carbon-pause-outline"
    />
    <div v-else-if="store.loading && !overview" class="restaurant-gate__loading" role="status" aria-label="正在读取餐厅">
      <span class="i-svg-spinners-90-ring-with-bg" />
      <p>正在读取餐厅数据，请稍候…</p>
    </div>
    <div v-else-if="overview && !available" class="farm-card rounded-2xl p-6 text-sm text-ink-3">
      <div class="text-ink font-semibold">
        {{ overview.reason || '尚未创建餐厅' }}
      </div>
      <p class="mt-2 text-xs">
        上次抓包未捕获「未开店时 GetRestaurant 的错误形态」，因此面板不提供一键创建餐厅的自动写操作；请在官方客户端手动完成开店（选择店名与菜系）后再刷新本页。
      </p>
    </div>
    <template v-else-if="available">
      <p v-if="overview.sectionErrors?.length" role="alert" class="text-sm text-danger">
        {{ overview.sectionErrors.join('、') }}，请刷新餐厅数据重试。
      </p>
      <slot />
    </template>
  </template>
</template>

<style scoped>
.restaurant-gate__loading {
  display: flex;
  min-height: 240px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  color: var(--ui-muted);
  background: var(--ui-surface);
  font-size: 13px;
}

.restaurant-gate__loading > span {
  color: var(--ui-primary);
  font-size: 26px;
}
</style>
