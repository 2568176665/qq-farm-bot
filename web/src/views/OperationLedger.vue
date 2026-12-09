<script setup lang="ts">
import { NButton } from 'naive-ui/es/button'
import { NSelect } from 'naive-ui/es/select'
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import api, { getApiErrorMessage } from '@/api'
import EmptyState from '@/components/ui/EmptyState.vue'
import { useAccountStore } from '@/stores/account'

interface LedgerItem { id: string | number, name?: string, count: string | number }
interface LedgerEntry { time: number, label: string, count?: number, costs?: LedgerItem[], rewards?: LedgerItem[] }

const route = useRoute()
const { currentAccountId } = storeToRefs(useAccountStore())
const space = computed(() => route.meta.gameSpace === 'ranch' ? 'ranch' : 'farm')
const days = ref(7)
const entries = ref<LedgerEntry[]>([])
const loading = ref(false)
const error = ref('')
let sequence = 0

async function refresh() {
  const current = ++sequence
  entries.value = []
  error.value = ''
  if (!currentAccountId.value) {
    loading.value = false
    return
  }
  loading.value = true
  try {
    const { data } = await api.get('/api/operation-ledger', { params: { space: space.value, days: days.value }, headers: { 'x-account-id': String(currentAccountId.value) } })
    if (current !== sequence)
      return
    if (!data.ok)
      throw new Error(data.error || '读取流水失败')
    entries.value = data.data
  }
  catch (cause) {
    if (current === sequence)
      error.value = getApiErrorMessage(cause, '读取流水失败')
  }
  finally {
    if (current === sequence)
      loading.value = false
  }
}

function itemsText(items?: LedgerItem[]) {
  return (items || []).map(item => `${item.name || `物品${item.id}`} ×${item.count}`).join('、')
}

watch([currentAccountId, space, days], () => void refresh(), { immediate: true })
</script>

<template>
  <div class="space-y-4">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h1 class="text-xl font-semibold">
        {{ space === 'ranch' ? '牧场流水' : '农场流水' }}
      </h1>
      <div class="flex items-center gap-2">
        <NSelect v-model:value="days" aria-label="流水时间范围" class="w-32" :options="[{ label: '近 7 天', value: 7 }, { label: '近 30 天', value: 30 }]" />
        <NButton :loading="loading" :disabled="!currentAccountId" @click="refresh">
          刷新
        </NButton>
      </div>
    </div>
    <p class="text-sm text-gray-500">
      记录启用后已确认的操作，最多显示最近 200 条，保留约 30 天。
    </p>
    <EmptyState v-if="!currentAccountId" title="请先选择账号" />
    <EmptyState v-else-if="error" title="流水读取失败" :description="error" tone="error" />
    <EmptyState v-else-if="!loading && !entries.length" title="暂无流水" />
    <div v-else class="overflow-hidden farm-card rounded-xl">
      <div v-for="(entry, index) in entries" :key="`${entry.time}-${index}`" class="border-b border-gray-200 px-4 py-3 last:border-0 dark:border-gray-700">
        <div class="flex flex-wrap items-baseline justify-between gap-2">
          <strong>{{ entry.label }}<template v-if="entry.count && entry.count > 1"> · {{ entry.count }} 项</template></strong>
          <time class="text-xs text-gray-500">{{ new Date(entry.time).toLocaleString() }}</time>
        </div>
        <div v-if="entry.costs?.length" class="mt-1 text-sm text-gray-500">
          消耗：{{ itemsText(entry.costs) }}
        </div>
        <div v-if="entry.rewards?.length" class="mt-1 text-sm text-gray-500">
          获得：{{ itemsText(entry.rewards) }}
        </div>
      </div>
    </div>
  </div>
</template>
