<script setup lang="ts">
import { NButton } from 'naive-ui/es/button'
import { NSelect } from 'naive-ui/es/select'
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import api, { getApiErrorMessage } from '@/api'
import EmptyState from '@/components/ui/EmptyState.vue'
import TrendChart, { type TrendPoint } from '@/components/ui/TrendChart.vue'
import { useAccountStore } from '@/stores/account'

interface LedgerItem { id: string | number, name?: string, count: string | number }
interface LedgerEntry { time: number, label: string, count?: number, costs?: LedgerItem[], rewards?: LedgerItem[] }
type LedgerCurrency = 'gold' | 'coupon' | 'diamond' | 'goldBean'
interface CurrencyEntry { time: number, currency: LedgerCurrency, delta: number, balance: number, reason: string }
interface CurrencySummary { income: number, expense: number, net: number, count: number }

const CURRENCY_LABELS: Record<CurrencyEntry['currency'], string> = {
  gold: '金币',
  coupon: '点券',
  diamond: '钻石',
  goldBean: '金豆',
}

const route = useRoute()
const { currentAccountId } = storeToRefs(useAccountStore())
const space = computed(() => route.meta.gameSpace === 'ranch' ? 'ranch' : 'farm')
const mode = ref<'operation' | 'currency'>('operation')
const currencyFilter = ref('')
const days = ref(7)
const entries = ref<LedgerEntry[]>([])
const currencyEntries = ref<CurrencyEntry[]>([])
const currencySummary = ref<Record<LedgerCurrency, CurrencySummary> | null>(null)
const currencyTotal = ref<number | null>(null)
const loadedScopeKey = ref('')
const loading = ref(false)
const error = ref('')
let sequence = 0

const scopeKey = computed(() => `${currentAccountId.value || ''}:${mode.value}`)
const hasCurrentData = computed(() => loadedScopeKey.value === scopeKey.value && (
  mode.value === 'operation' ? entries.value.length > 0 : currencyEntries.value.length > 0 || !!currencySummary.value
))

async function refresh() {
  const current = ++sequence
  error.value = ''
  if (!currentAccountId.value) {
    loading.value = false
    return
  }
  const accountId = String(currentAccountId.value)
  const requestMode = mode.value
  loading.value = true
  try {
    if (requestMode === 'currency') {
      const { data } = await api.get('/api/currency-ledger', {
        params: { currency: currencyFilter.value || undefined, days: days.value, limit: 200 },
        headers: { 'x-account-id': accountId },
      })
      if (current !== sequence)
        return
      if (!data.ok)
        throw new Error(data.error || '读取货币流水失败')
      currencyEntries.value = data.data?.entries || []
      currencySummary.value = data.data?.summary || null
      currencyTotal.value = typeof data.data?.total === 'number' ? data.data.total : null
      loadedScopeKey.value = `${accountId}:currency`
    }
    else {
      const { data } = await api.get('/api/operation-ledger', {
        params: { space: space.value, days: days.value },
        headers: { 'x-account-id': accountId },
      })
      if (current !== sequence)
        return
      if (!data.ok)
        throw new Error(data.error || '读取流水失败')
      entries.value = data.data || []
      loadedScopeKey.value = `${accountId}:operation`
    }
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

function formatSigned(delta: number) {
  return `${delta > 0 ? '+' : ''}${delta.toLocaleString()}`
}

function dayKey(ts: number) {
  const d = new Date(ts)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return { key: `${y}-${m}-${day}`, label: `${m}/${day}` }
}

const operationTrendPoints = computed<TrendPoint[]>(() => {
  const map = new Map<string, { label: string, count: number }>()
  for (const entry of entries.value) {
    const { key, label } = dayKey(entry.time)
    const bucket = map.get(key) || { label, count: 0 }
    bucket.count += entry.count && entry.count > 0 ? entry.count : 1
    map.set(key, bucket)
  }
  return Array.from(map.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([, v]) => ({ label: v.label, count: v.count }))
})

const operationCategories = computed(() => {
  const map = new Map<string, number>()
  for (const entry of entries.value) {
    const label = entry.label || '未分类'
    map.set(label, (map.get(label) || 0) + (entry.count && entry.count > 0 ? entry.count : 1))
  }
  return Array.from(map.entries())
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8)
})

const hasCurrencyFilter = computed(() => !!currencyFilter.value && currencyFilter.value in CURRENCY_LABELS)

const currencyTrendPoints = computed<TrendPoint[]>(() => {
  // 不同币种不能相加，只有筛选到单一币种时才计算每日收支趋势。
  if (!hasCurrencyFilter.value)
    return []
  const map = new Map<string, { label: string, income: number, expense: number }>()
  for (const entry of currencyEntries.value) {
    const { key, label } = dayKey(entry.time)
    const bucket = map.get(key) || { label, income: 0, expense: 0 }
    if (entry.delta > 0)
      bucket.income += entry.delta
    else if (entry.delta < 0)
      bucket.expense += Math.abs(entry.delta)
    map.set(key, bucket)
  }
  return Array.from(map.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([, v]) => ({ label: v.label, income: v.income, expense: v.expense }))
})

const currencyTrendTitle = computed(() => {
  if (hasCurrencyFilter.value)
    return `每日收支趋势（单位：${CURRENCY_LABELS[currencyFilter.value as LedgerCurrency]}）`
  return '每日收支趋势（请先筛选单一币种）'
})

const currencyCategories = computed(() => {
  const map = new Map<string, { key: string, currency: LedgerCurrency, currencyLabel: string, reason: string, count: number, income: number, expense: number, net: number }>()
  for (const entry of currencyEntries.value) {
    const reason = entry.reason || '未知原因'
    const currencyLabel = CURRENCY_LABELS[entry.currency] || entry.currency
    const key = `${entry.currency}::${reason}`
    const bucket = map.get(key) || { key, currency: entry.currency, currencyLabel, reason, count: 0, income: 0, expense: 0, net: 0 }
    bucket.count += 1
    if (entry.delta > 0)
      bucket.income += entry.delta
    else if (entry.delta < 0)
      bucket.expense += Math.abs(entry.delta)
    bucket.net += entry.delta
    map.set(key, bucket)
  }
  return Array.from(map.values())
    .sort((a, b) => Math.abs(b.net) - Math.abs(a.net))
    .slice(0, 8)
})

watch([currentAccountId, space, days, mode, currencyFilter], () => void refresh(), { immediate: true })
</script>

<template>
  <div class="space-y-4">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="flex flex-wrap items-center gap-3">
        <h2 class="text-base text-ink font-semibold">
          {{ space === 'ranch' ? '牧场流水' : '农场流水' }}
        </h2>
        <div class="inline-flex border border-line rounded-lg bg-surface2 p-1 text-sm" role="group" aria-label="流水类型">
          <button
            type="button"
            class="segmented-item"
            :class="mode === 'operation' ? 'is-active' : ''"
            :aria-pressed="mode === 'operation'"
            @click="mode = 'operation'"
          >
            操作流水
          </button>
          <button
            type="button"
            class="segmented-item"
            :class="mode === 'currency' ? 'is-active' : ''"
            :aria-pressed="mode === 'currency'"
            @click="mode = 'currency'"
          >
            货币流水
          </button>
        </div>
      </div>
      <div class="flex items-center gap-2">
        <NSelect
          v-if="mode === 'currency'"
          v-model:value="currencyFilter"
          aria-label="货币筛选"
          class="w-28"
          :options="[
            { label: '全部货币', value: '' },
            { label: '金币', value: 'gold' },
            { label: '点券', value: 'coupon' },
            { label: '钻石', value: 'diamond' },
            { label: '金豆', value: 'goldBean' },
          ]"
        />
        <NSelect v-model:value="days" aria-label="流水时间范围" class="w-32" :options="[{ label: '近 7 天', value: 7 }, { label: '近 30 天', value: 30 }]" />
        <NButton :loading="loading" :disabled="!currentAccountId" @click="refresh">
          刷新
        </NButton>
      </div>
    </div>
    <p class="text-sm text-ink-3">
      {{ mode === 'currency' ? '按权威余额差值自动去重记账（金币/点券/钻石/金豆），最多显示最近 200 条，保留约 30 天；不同币种分开统计，不做跨币种加总。' : '记录启用后已确认的操作，最多显示最近 200 条，保留约 30 天。' }}
    </p>

    <div v-if="mode === 'currency' && currencySummary && (!error || hasCurrentData)" class="space-y-2">
      <p class="text-xs text-ink-3">
        摘要卡口径：统计近 {{ days }} 天全部明细按币种分别汇总，<strong>不受当前币种筛选（currencyFilter）与「最近 200 条明细」上限影响</strong>。
        <template v-if="currencyFilter">
          当前下方列表已筛选为「{{ CURRENCY_LABELS[currencyFilter as LedgerCurrency] }}」，仅对应同名币种摘要卡（其余卡片已淡化）。
        </template>
      </p>
      <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div
          v-for="(label, key) in CURRENCY_LABELS"
          :key="key"
          class="farm-card rounded-xl px-4 py-3 transition-opacity"
          :class="currencyFilter && currencyFilter !== key ? 'opacity-50' : currencyFilter === key ? 'ring-1 ring-primary' : ''"
        >
          <div class="text-xs text-ink-3">
            {{ label }}净变动（单位：{{ label }}）
          </div>
          <div class="mt-1 text-lg font-semibold" :class="currencySummary[key].net > 0 ? 'text-success' : currencySummary[key].net < 0 ? 'text-danger' : 'text-ink'">
            {{ formatSigned(currencySummary[key].net) }}
          </div>
          <div class="mt-1 text-xs text-ink-3">
            收入 {{ currencySummary[key].income.toLocaleString() }} · 支出 {{ currencySummary[key].expense.toLocaleString() }} {{ label }}
          </div>
        </div>
      </div>
    </div>

    <EmptyState v-if="!currentAccountId" title="请先选择账号" />
    <div v-else-if="loading && !hasCurrentData" class="farm-card rounded-xl py-12 text-center text-sm text-ink-3" role="status">
      正在加载流水…
    </div>
    <EmptyState v-else-if="error && !hasCurrentData" title="流水读取失败" :description="error" tone="error">
      <NButton size="small" type="primary" :loading="loading" @click="refresh">
        重新加载
      </NButton>
    </EmptyState>
    <template v-else>
      <div v-if="error" class="farm-card flex flex-wrap items-center justify-between gap-2 rounded-xl px-4 py-3 text-sm text-danger" role="alert">
        <span>刷新失败：{{ error }}（已保留上次加载的数据）</span>
        <NButton size="small" secondary :loading="loading" @click="refresh">
          重新加载
        </NButton>
      </div>

      <EmptyState v-if="!loading && mode === 'operation' && !entries.length" title="暂无流水" />
      <EmptyState v-else-if="!loading && mode === 'currency' && !currencyEntries.length" title="暂无货币变动记录" description="连接账号后发生余额变动会自动记账" />

      <div v-else-if="mode === 'operation'" class="space-y-4">
        <div class="grid gap-3 lg:grid-cols-3">
          <TrendChart
            class="lg:col-span-2"
            mode="count"
            :points="operationTrendPoints"
            title="每日操作次数趋势"
          />
          <div class="farm-card rounded-xl p-4 space-y-2">
            <strong class="text-sm text-ink-2">分类统计（Top 8，按操作次数）</strong>
            <div class="divide-y divide-line text-xs">
              <div v-for="cat in operationCategories" :key="cat.label" class="flex items-center justify-between gap-2 py-1.5">
                <span class="truncate text-ink-2">{{ cat.label }}</span>
                <span class="shrink-0 font-medium tabular-nums text-ink">{{ cat.count.toLocaleString() }} 次</span>
              </div>
            </div>
          </div>
        </div>

        <div class="overflow-hidden farm-card rounded-xl">
          <div class="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface2 px-4 py-2.5 text-xs text-ink-3">
            <strong class="text-ink-2">最近 200 条明细（操作流水）</strong>
            <span>当前显示 {{ entries.length }} 条</span>
          </div>
          <div v-for="(entry, index) in entries" :key="`${entry.time}-${index}`" class="border-b border-line px-4 py-3 last:border-0">
            <div class="flex flex-wrap items-baseline justify-between gap-2">
              <strong>{{ entry.label }}<template v-if="entry.count && entry.count > 1"> · {{ entry.count }} 项</template></strong>
              <time class="text-xs text-ink-3">{{ new Date(entry.time).toLocaleString() }}</time>
            </div>
            <div v-if="entry.costs?.length" class="mt-1 text-sm text-ink-3">
              消耗：{{ itemsText(entry.costs) }}
            </div>
            <div v-if="entry.rewards?.length" class="mt-1 text-sm text-ink-3">
              获得：{{ itemsText(entry.rewards) }}
            </div>
          </div>
        </div>
      </div>

      <div v-else class="space-y-4">
        <div class="grid gap-3 lg:grid-cols-3">
          <TrendChart
            v-if="hasCurrencyFilter"
            class="lg:col-span-2"
            mode="currency"
            :points="currencyTrendPoints"
            :title="currencyTrendTitle"
          />
          <div v-else class="farm-card rounded-xl p-4 space-y-2 lg:col-span-2">
            <strong class="text-sm text-ink-2">{{ currencyTrendTitle }}</strong>
            <p class="py-6 text-center text-xs text-ink-3">
              当前为「全部货币」，不同币种单位不同，不合并绘制收支总和。请选择右上角「货币筛选」中的单一币种查看每日收支趋势；下方归因分类与明细已分别标注币种单位。
            </p>
          </div>
          <div class="farm-card rounded-xl p-4 space-y-2">
            <strong class="text-sm text-ink-2">归因分类（按币种 + 原因，Top 8）</strong>
            <p class="text-[11px] text-ink-3">每组仅汇总同一币种，金额右侧标注币种单位，绝不跨币种相加</p>
            <div class="divide-y divide-line text-xs">
              <div v-for="cat in currencyCategories" :key="cat.key" class="flex items-center justify-between gap-2 py-1.5">
                <div class="min-w-0">
                  <div class="truncate text-ink-2">
                    {{ cat.reason }} <span class="text-[11px] text-ink-3">（{{ cat.currencyLabel }}）</span>
                  </div>
                  <div class="text-[11px] text-ink-3">
                    {{ cat.count }} 笔 · 收入 {{ cat.income.toLocaleString() }} / 支出 {{ cat.expense.toLocaleString() }} {{ cat.currencyLabel }}
                  </div>
                </div>
                <span class="shrink-0 font-medium tabular-nums" :class="cat.net > 0 ? 'text-success' : cat.net < 0 ? 'text-danger' : 'text-ink'">
                  {{ formatSigned(cat.net) }} <small class="font-normal">{{ cat.currencyLabel }}</small>
                </span>
              </div>
            </div>
          </div>
        </div>

        <div class="overflow-hidden farm-card rounded-xl">
          <div class="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface2 px-4 py-2.5 text-xs text-ink-3">
            <strong class="text-ink-2">最近 200 条明细</strong>
            <span>
              {{ currencyFilter ? `已按「${CURRENCY_LABELS[currencyFilter as LedgerCurrency]}」筛选` : '含全部币种，每条单独标注币种单位、不跨币种合计' }}
              · 当前显示 {{ currencyEntries.length }} 条{{ currencyTotal !== null ? ` / 筛选范围内共 ${currencyTotal} 条` : '' }}
            </span>
          </div>
          <div v-for="(entry, index) in currencyEntries" :key="`${entry.time}-${entry.currency}-${index}`" class="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3 last:border-0">
            <div>
              <div class="flex items-center gap-2">
                <strong>{{ CURRENCY_LABELS[entry.currency] }}</strong>
                <span class="text-sm text-ink-2">{{ entry.reason }}</span>
              </div>
              <div class="mt-0.5 text-xs text-ink-3">
                余额 {{ entry.balance.toLocaleString() }} {{ CURRENCY_LABELS[entry.currency] }} · {{ new Date(entry.time).toLocaleString() }}
              </div>
            </div>
            <strong class="tabular-nums" :class="entry.delta > 0 ? 'text-success' : 'text-danger'">
              {{ formatSigned(entry.delta) }} {{ CURRENCY_LABELS[entry.currency] }}
            </strong>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>
