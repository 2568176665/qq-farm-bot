<script setup lang="ts">
import type { CropRow } from '@/utils/crop-strategies'
import { NButton } from 'naive-ui/es/button'
import { NInput } from 'naive-ui/es/input'
import { NInputNumber } from 'naive-ui/es/input-number'
import { NTab } from 'naive-ui/es/tabs'
import { storeToRefs } from 'pinia'
import { computed, onUnmounted, reactive, ref, shallowRef, watch } from 'vue'
import api from '@/api'
import ConfirmModal from '@/components/ConfirmModal.vue'
import PageTabs from '@/components/PageTabs.vue'
import BaseBadge from '@/components/ui/BaseBadge.vue'
import CropRankCompare from '@/components/analytics/CropRankCompare.vue'
import { useAccountStore } from '@/stores/account'
import { usePlantBlacklistStore } from '@/stores/plant-blacklist'
import { useSettingStore } from '@/stores/setting'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'
import { summarizeCrops } from '@/utils/crop-strategies'
import ConfigManage from '@/views/ConfigManage.vue'

const accountStore = useAccountStore()
const plantBlacklistStore = usePlantBlacklistStore()
const settingStore = useSettingStore()
const toast = useToastStore()
const statusStore = useStatusStore()
const { currentAccountId } = storeToRefs(accountStore)
const { blacklist, loading: batchLoading, error: blacklistError } = storeToRefs(plantBlacklistStore)
const { settings } = storeToRefs(settingStore)
const { status } = storeToRefs(statusStore)

const loading = ref(false)
const list = shallowRef<CropRow[]>([])
const seeds = computed(() => new Map(list.value.map(row => [Number(row.seedId), row])))
const loadFailed = ref(false)
const imageErrors = ref<Record<string | number, boolean>>({})

type AnalysisTab = 'strategy' | 'blacklist' | 'seeds' | 'fruits' | 'items'
type ConfigSection = 'seeds' | 'fruits' | 'items'

const activeTab = ref<AnalysisTab>('strategy')
const isConfigTab = computed(() => ['seeds', 'fruits', 'items'].includes(activeTab.value))
const configSection = computed(() => activeTab.value as ConfigSection)
const configTabs: Array<{ key: ConfigSection, icon: string, label: string }> = [
  { key: 'seeds', icon: 'i-carbon-sprout', label: '种子' },
  { key: 'fruits', icon: 'i-carbon-apple', label: '果实' },
  { key: 'items', icon: 'i-carbon-tool-box', label: '道具' },
]

const strategyLevel = ref(1)

watch(() => status.value?.status?.level, (newLevel) => {
  if (newLevel && Number(newLevel) > 0) {
    strategyLevel.value = Number(newLevel)
  }
}, { immediate: true })

const summary = computed(() => summarizeCrops(list.value, strategyLevel.value))
const maxLevel = computed(() => Math.max(220, Number(status.value?.status?.level) || 0, ...list.value.map(row => row.level || 0)))

const strategyLabelMap: Record<string, string> = {
  preferred: '优先种植种子',
  level: '最高等级作物',
  max_exp: '最大经验/时',
  max_fert_exp: '最大普通肥经验/时',
  max_profit: '最大净利润/时',
  max_fert_profit: '最大普通肥净利润/时',
  bag_priority: '背包种子优先',
  bag_smart: '背包智能种植',
}

// 设置读取成功后才认定当前策略，避免把默认 max_exp 误标为用户策略。
const settingsReady = ref(false)
const settingsLoadFailed = ref(false)
let settingsRequestSeq = 0

const currentStrategy = computed(() => settingsReady.value && !settingsLoadFailed.value ? (settings.value?.plantingStrategy || 'max_exp') : '')
const currentStrategyLabel = computed(() => currentStrategy.value ? (strategyLabelMap[currentStrategy.value] || currentStrategy.value) : '')
const preferredSeedId = computed(() => settings.value?.preferredSeedId || 0)

const currentStrategyBestPlant = computed(() => {
  if (!currentStrategy.value)
    return null
  if (currentStrategy.value === 'preferred' && preferredSeedId.value > 0) {
    const found = seeds.value.get(preferredSeedId.value)
    if (found)
      return found
  }
  if (currentStrategy.value === 'bag_priority' || currentStrategy.value === 'bag_smart') {
    return null
  }
  return summary.value.results.find(row => row.key === currentStrategy.value)?.best || null
})

let requestId = 0
async function loadAnalytics() {
  const id = ++requestId
  loading.value = true
  loadFailed.value = false
  try {
    const { data } = await api.get('/api/analytics', {
      params: { sort: 'exp' },
      headers: { 'x-account-id': currentAccountId.value },
    })
    if (id === requestId) {
      loadFailed.value = !data?.ok || !Array.isArray(data.data)
      list.value = loadFailed.value ? [] : data.data
    }
  }
  catch {
    if (id === requestId) {
      list.value = []
      loadFailed.value = true
    }
  }
  finally {
    if (id === requestId)
      loading.value = false
  }
}

async function loadPlantingSettings(accountId: string) {
  const seq = ++settingsRequestSeq
  settingsReady.value = false
  settingsLoadFailed.value = false
  try {
    const ok = await settingStore.fetchSettings(accountId)
    if (seq !== settingsRequestSeq || currentAccountId.value !== accountId)
      return
    settingsReady.value = ok === true && settingStore.loadedAccountId === accountId
    settingsLoadFailed.value = !settingsReady.value
  }
  catch {
    if (seq === settingsRequestSeq && currentAccountId.value === accountId) {
      settingsReady.value = false
      settingsLoadFailed.value = true
    }
  }
}

function retryLoadSettings() {
  if (currentAccountId.value)
    void loadPlantingSettings(currentAccountId.value)
}

// ============ 黑名单批量操作与确认 ============
const blacklistKeyword = ref('')
const blacklistCandidateRows = computed(() => {
  const keyword = blacklistKeyword.value.trim().toLowerCase()
  if (!keyword)
    return list.value
  return list.value.filter(row =>
    String(row.name || '').toLowerCase().includes(keyword)
    || String(row.seedId || '').includes(keyword),
  )
})
const blacklistScopeText = computed(() => blacklistKeyword.value.trim()
  ? `当前筛选（关键词「${blacklistKeyword.value.trim()}」）出的`
  : '当前列表全部')

const blacklistConfirm = reactive({
  show: false,
  title: '',
  message: '',
  confirmText: '确定',
  danger: false,
  loading: false,
})
let blacklistConfirmSeq = 0
let blacklistConfirmAction: (() => Promise<boolean | void>) | null = null

function openBlacklistConfirm(options: { title: string, message: string, confirmText: string, danger?: boolean }, action: () => Promise<boolean | void>) {
  blacklistConfirmSeq++
  blacklistConfirm.title = options.title
  blacklistConfirm.message = options.message
  blacklistConfirm.confirmText = options.confirmText
  blacklistConfirm.danger = !!options.danger
  blacklistConfirm.loading = false
  blacklistConfirm.show = true
  blacklistConfirmAction = action
}

function closeBlacklistConfirm(force = false) {
  if (blacklistConfirm.loading && !force)
    return
  blacklistConfirmSeq++
  blacklistConfirm.show = false
  blacklistConfirm.loading = false
  blacklistConfirmAction = null
}

async function executeBlacklistConfirm() {
  if (blacklistConfirm.loading || !blacklistConfirmAction)
    return
  const seq = ++blacklistConfirmSeq
  const action = blacklistConfirmAction
  blacklistConfirm.loading = true
  try {
    const result = await action()
    if (seq === blacklistConfirmSeq && result !== false) {
      blacklistConfirm.show = false
      blacklistConfirmAction = null
    }
  }
  catch {
    if (seq === blacklistConfirmSeq)
      toast.error('操作失败，请稍后重试')
  }
  finally {
    if (seq === blacklistConfirmSeq)
      blacklistConfirm.loading = false
  }
}

const undoClearIds = ref<number[] | null>(null)
const undoCountdown = ref(0)
let undoTimer: ReturnType<typeof setInterval> | null = null

function clearUndoTimer() {
  if (undoTimer) {
    clearInterval(undoTimer)
    undoTimer = null
  }
}

function clearUndoState() {
  clearUndoTimer()
  undoClearIds.value = null
  undoCountdown.value = 0
}

function startUndoClear(ids: number[]) {
  clearUndoTimer()
  undoClearIds.value = ids
  undoCountdown.value = 10
  undoTimer = setInterval(() => {
    undoCountdown.value--
    if (undoCountdown.value <= 0)
      clearUndoState()
  }, 1000)
}

function handleAddAllToBlacklist() {
  if (batchLoading.value)
    return
  const ids = [...new Set(blacklistCandidateRows.value.map(row => Number(row.seedId)).filter(id => Number.isFinite(id) && id > 0))]
  if (!ids.length) {
    toast.info(blacklistKeyword.value.trim() ? '当前筛选条件下没有可加入的作物' : '暂无可加入黑名单的作物')
    return
  }
  const existingIds = ids.filter(id => plantBlacklistStore.isBlacklisted(id))
  const toAddIds = ids.filter(id => !plantBlacklistStore.isBlacklisted(id))
  openBlacklistConfirm({
    title: '全部加入黑名单',
    message: `将把${blacklistScopeText.value} ${ids.length} 个作物加入偷菜黑名单。\n其中 ${existingIds.length} 个已在黑名单将跳过，预计新增 ${toAddIds.length} 个。`,
    confirmText: `确认加入${toAddIds.length ? ` ${toAddIds.length} 个` : ''}`,
  }, async () => {
    if (toAddIds.length === 0) {
      toast.info(`没有新增作物，跳过全部 ${existingIds.length} 个已在黑名单的作物`)
      return true
    }
    const ok = await plantBlacklistStore.addAllToBlacklist(toAddIds)
    if (!ok) {
      if (!plantBlacklistStore.error)
        toast.error('批量加入黑名单失败，请稍后重试')
      return false
    }
    const after = new Set(blacklist.value.map(Number))
    const addedCount = toAddIds.filter(id => after.has(id)).length
    const skippedCount = ids.length - addedCount
    const text = `实际新增 ${addedCount} 个作物到偷菜黑名单，跳过 ${skippedCount} 个已在黑名单的作物`
    if (addedCount > 0)
      toast.success(text, 5000)
    else
      toast.info(text, 5000)
    return true
  })
}

function handleClearBlacklist() {
  if (batchLoading.value || blacklist.value.length === 0)
    return
  const totalCount = blacklist.value.length
  openBlacklistConfirm({
    title: '清空黑名单',
    message: `确定要清空全部 ${totalCount} 个黑名单蔬菜吗？清空后自动偷菜将不再跳过这些作物。\n清空后 10 秒内可点击「撤销清空」一键恢复。`,
    confirmText: '确认清空',
    danger: true,
  }, async () => {
    const backupIds = [...blacklist.value]
    const ok = await plantBlacklistStore.clearBlacklist()
    if (!ok) {
      if (!plantBlacklistStore.error)
        toast.error('清空黑名单失败，请稍后重试')
      return false
    }
    if (backupIds.length)
      startUndoClear(backupIds)
    toast.success(`已清空偷菜黑名单（${backupIds.length} 个），可在列表上方点击「撤销清空」恢复`, 5000)
    return true
  })
}

async function handleUndoClear() {
  const ids = undoClearIds.value
  if (!ids || !ids.length || batchLoading.value)
    return
  const ok = await plantBlacklistStore.addAllToBlacklist(ids)
  if (ok) {
    toast.success(`已恢复 ${ids.length} 个黑名单作物`)
    clearUndoState()
  }
  else if (!plantBlacklistStore.error) {
    toast.error('恢复黑名单失败，请重试')
  }
}

watch(currentAccountId, (id) => {
  settingsRequestSeq++
  settingsReady.value = false
  settingsLoadFailed.value = false
  clearUndoState()
  closeBlacklistConfirm(true)
  if (!id) {
    requestId++
    loading.value = false
    loadFailed.value = false
    list.value = []
    return
  }
  loadAnalytics()
  void plantBlacklistStore.fetchBlacklist()
  void loadPlantingSettings(id)
}, { immediate: true })

onUnmounted(() => {
  clearUndoTimer()
  settingsRequestSeq++
})

function formatLv(level: any) {
  if (level === null || level === undefined || level === '' || Number(level) < 0)
    return '未知'
  return String(level)
}

</script>

<template>
  <div class="page-stack space-y-4">
    <PageTabs v-model:value="activeTab">
      <NTab name="strategy">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-chart-line" />种植策略</span>
      </NTab>
      <NTab name="blacklist">
        <span class="inline-flex items-center gap-2">
          <span class="i-carbon-user-x-ray" />黑名单
          <BaseBadge tone="danger" v-if="blacklist.length">
            {{ blacklist.length }}
          </BaseBadge>
        </span>
      </NTab>
      <NTab v-for="tab in configTabs" :key="tab.key" :name="tab.key">
        <span class="inline-flex items-center gap-2"><span :class="tab.icon" />{{ tab.label }}</span>
      </NTab>
    </PageTabs>

    <div>
      <div v-if="activeTab === 'strategy'" class="space-y-4">
        <div v-if="!currentAccountId" role="status">请先选择账号</div>
        <div v-else-if="loading" role="status">正在加载作物…</div>
        <div v-else-if="loadFailed" role="alert" class="flex items-center gap-3">
          作物数据加载失败
          <NButton size="small" @click="loadAnalytics">重试</NButton>
        </div>
        <section v-else class="overflow-hidden border farm-card border-line rounded-2xl bg-surface1">
          <div class="border-b border-line p-4">
            <div v-if="!settingsReady && !settingsLoadFailed" class="flex items-center gap-2 text-sm text-ink-3" role="status">
              <span class="i-svg-spinners-90-ring-with-bg text-base" />策略读取中…
            </div>
            <div v-else-if="settingsLoadFailed" class="flex flex-wrap items-center gap-3" role="alert">
              <span class="text-sm text-danger">策略读取失败，请重试</span>
              <NButton size="small" secondary :loading="settingStore.loading" @click="retryLoadSettings">
                重试
              </NButton>
            </div>
            <template v-else>
              <h3 class="text-ink-2 font-semibold">当前策略 · {{ currentStrategyLabel }}</h3>
              <div v-if="currentStrategy === 'bag_priority'" class="mt-3 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">
                按背包优先级种植，种子用完后从商店购买。
              </div>
              <div v-else-if="currentStrategy === 'bag_smart'" class="mt-3 rounded-lg bg-surface2 px-3 py-2 text-sm text-ink-2">
                背包优先：按背包已有种子智能匹配最佳种植方案。当前没有可匹配的背包种子（种子已用完、暂不可种植或不满足条件），系统会优先消耗背包中的可用种子，而不是按经验/时等通用榜推荐。
              </div>
              <div v-else-if="currentStrategyBestPlant" class="mt-3 flex items-center gap-3">
                <div class="h-12 w-12 flex shrink-0 items-center justify-center overflow-hidden border border-info-border rounded-lg bg-surface1">
                  <img
                    v-if="currentStrategyBestPlant.image && !imageErrors[currentStrategyBestPlant.seedId]"
                    :src="currentStrategyBestPlant.image"
                    class="h-10 w-10 object-contain"
                    loading="lazy"
                    @error="imageErrors[currentStrategyBestPlant.seedId] = true"
                  >
                  <span v-else class="i-carbon-sprout text-2xl text-ink-3" />
                </div>
                <div class="flex-1">
                  <div class="text-ink font-bold">
                    {{ currentStrategyBestPlant.name }}
                    <span class="ml-1 text-xs text-ink-3">Lv{{ formatLv(currentStrategyBestPlant.level) }}</span>
                    <span class="ml-1 text-xs text-ink-3">{{ currentStrategyBestPlant.seasons }}季</span>
                  </div>
                  <div class="mt-1 flex flex-wrap gap-3 text-xs">
                    <span v-if="currentStrategyBestPlant.expPerHour" class="text-accent">经验/时: {{ currentStrategyBestPlant.expPerHour }}</span>
                    <span v-if="currentStrategyBestPlant.profitPerHour" class="text-warning">利润/时: {{ currentStrategyBestPlant.profitPerHour }}</span>
                    <span v-if="currentStrategyBestPlant.normalFertilizerExpPerHour" class="text-info">普肥经验/时: {{ currentStrategyBestPlant.normalFertilizerExpPerHour }}</span>
                    <span v-if="currentStrategyBestPlant.normalFertilizerProfitPerHour" class="text-success">普肥利润/时: {{ currentStrategyBestPlant.normalFertilizerProfitPerHour }}</span>
                  </div>
                </div>
              </div>
              <div v-else class="mt-3 text-sm text-ink-3">
                暂无可种植作物
              </div>
            </template>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-3 bg-surface2 px-4 py-3">
            <h3 class="text-ink-2 font-semibold">
              策略对比 <span class="ml-2 text-xs text-ink-3 font-normal">可种 {{ summary.count }}/{{ list.length }} 种</span>
            </h3>
            <div class="flex items-center gap-2 text-sm">
              <label for="strategy-range">参考等级</label>
              <input id="strategy-range" v-model.number="strategyLevel" type="range" min="1" :max="maxLevel" class="w-28 accent-[var(--theme-primary)] sm:w-44">
              <NInputNumber
                :value="strategyLevel" class="w-18" :min="1" :max="maxLevel" :precision="0"
                :input-props="{ 'aria-label': '参考等级数值' }" :show-button="false" size="small"
                @update:value="value => strategyLevel = value ?? 1"
              />
            </div>
          </div>
          <table class="w-full text-xs sm:text-sm">
            <caption class="sr-only">各策略在参考等级下的最佳作物与收益</caption>
            <tbody class="divide-y divide-line">
              <tr v-for="row in summary.results" :key="row.key" :class="{ 'bg-info-soft': currentStrategy === row.key }">
                <th scope="row" class="whitespace-nowrap py-2 pl-2 text-left font-medium sm:pl-4">
                  {{ row.label }}
                  <span v-if="currentStrategy === row.key" class="block text-xs text-info sm:inline">当前</span>
                </th>
                <template v-if="row.best">
                  <td class="px-1 py-2 sm:px-2">
                    <div class="flex items-center gap-1 sm:gap-2">
                      <img v-if="row.best.image && !imageErrors[row.best.seedId]" :src="row.best.image" alt="" class="hidden h-7 w-7 object-contain min-[370px]:block" @error="imageErrors[row.best.seedId] = true">
                      <span>{{ row.best.name }} <small class="whitespace-nowrap text-ink-3">Lv{{ formatLv(row.best.level) }}</small></span>
                    </div>
                  </td>
                  <td class="whitespace-nowrap py-2 pr-2 text-right tabular-nums sm:pr-4">
                    {{ row.best[row.metric] ?? '—' }} <small class="block text-ink-3 sm:inline">{{ row.unit }}</small>
                  </td>
                </template>
                <td v-else colspan="2" class="p-2 text-ink-3">暂无可种植作物</td>
              </tr>
            </tbody>
          </table>
        </section>

        <CropRankCompare v-if="list.length" :level="strategyLevel" :crops="list" />
      </div>

      <div v-if="activeTab === 'blacklist'" class="overflow-hidden border farm-card border-line rounded-2xl bg-surface1 shadow-2">
        <div class="border-b border-line bg-surface2 p-3 sm:p-4">
          <div class="flex flex-col items-stretch gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div class="min-w-0 flex items-start gap-3 sm:items-center">
              <span class="i-carbon-user-x-ray text-xl text-danger" />
              <div class="min-w-0">
                <h3 class="text-ink-2 font-semibold">
                  偷菜黑名单
                </h3>
                <p class="text-xs text-ink-3">
                  加入黑名单的蔬菜在自动偷菜时会被跳过，但不会影响自己种植
                </p>
              </div>
            </div>
            <div class="w-full flex flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
              <NButton
                class="w-full sm:w-auto"
                type="warning"
                secondary
                :disabled="batchLoading || blacklistCandidateRows.length === 0"
                :loading="batchLoading"
                @click="handleAddAllToBlacklist"
              >
                <template #icon>
                  <span class="i-carbon-add" />
                </template>
                全部加入黑名单
              </NButton>
              <NButton
                v-if="blacklist.length > 0"
                class="w-full sm:w-auto"
                type="error"
                secondary
                :disabled="batchLoading"
                @click="handleClearBlacklist"
              >
                <span class="i-carbon-trash-can" />
                清空黑名单
              </NButton>
            </div>
          </div>
          <div class="mt-3 flex flex-wrap items-center gap-2">
            <NInput
              v-model:value="blacklistKeyword"
              class="w-full sm:w-80"
              size="small"
              clearable
              placeholder="按名称或种子 ID 筛选要批量加入的作物（留空为全部）"
            />
            <span class="text-xs text-ink-3">
              批量加入范围：{{ blacklistCandidateRows.length }} 个作物{{ blacklistKeyword.trim() ? '（筛选后）' : '（全量列表）' }}
            </span>
          </div>
        </div>

        <div class="p-4">
          <div v-if="undoClearIds && undoClearIds.length" class="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface2 px-3 py-2 text-sm" role="status">
            <span>黑名单已清空（备份 {{ undoClearIds.length }} 个作物）</span>
            <NButton size="small" type="primary" secondary :disabled="batchLoading" @click="handleUndoClear">
              撤销清空（{{ undoCountdown }}s）
            </NButton>
          </div>
          <div v-if="blacklistError && blacklist.length > 0" class="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface2 px-3 py-2 text-sm text-danger" role="alert">
            <span>黑名单同步失败：{{ blacklistError }}</span>
            <NButton size="tiny" secondary :loading="batchLoading" @click="plantBlacklistStore.fetchBlacklist()">
              重试
            </NButton>
          </div>

          <div v-if="batchLoading && blacklist.length === 0" class="py-8 text-center text-ink-3" role="status">
            正在加载黑名单…
          </div>
          <div v-else-if="blacklistError && blacklist.length === 0" class="space-y-3 py-8 text-center" role="alert">
            <p class="text-sm text-ink font-medium">黑名单加载失败</p>
            <p class="text-xs text-ink-3">{{ blacklistError }}</p>
            <NButton size="small" secondary :loading="batchLoading" @click="plantBlacklistStore.fetchBlacklist()">
              重试
            </NButton>
          </div>
          <div v-else-if="blacklist.length === 0" class="py-8 text-center text-ink-3">
            暂无黑名单蔬菜
          </div>
          <div v-else class="space-y-3">
            <div
              v-for="seedId in blacklist"
              :key="seedId"
              class="flex flex-col items-stretch gap-3 rounded-lg bg-surface2 px-3 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-4"
            >
              <div class="min-w-0 flex items-center gap-3">
                <div class="relative h-10 w-10 flex shrink-0 items-center justify-center overflow-hidden border border-line rounded-lg bg-surface2">
                  <img
                    v-if="seeds.get(seedId)?.image"
                    :src="seeds.get(seedId)?.image"
                    class="h-8 w-8 object-contain"
                    loading="lazy"
                  >
                  <span v-else class="i-carbon-sprout text-xl text-ink-3" />
                </div>
                <div class="min-w-0">
                  <div class="truncate text-sm text-ink font-medium dark:text-white">
                    {{ seeds.get(seedId)?.name || `蔬菜ID:${seedId}` }}
                  </div>
                  <div class="text-xs text-ink-3">
                    ID: {{ seedId }}
                  </div>
                </div>
              </div>
              <NButton
                class="w-full sm:w-auto"
                type="error"
                secondary
                size="small"
                :disabled="batchLoading"
                @click="plantBlacklistStore.removeFromBlacklist(seedId)"
              >
                移出黑名单
              </NButton>
            </div>
          </div>
        </div>
      </div>

      <ConfigManage v-if="isConfigTab" :section="configSection" />
    </div>

    <ConfirmModal
      :show="blacklistConfirm.show"
      :title="blacklistConfirm.title"
      :message="blacklistConfirm.message"
      :confirm-text="blacklistConfirm.confirmText"
      :type="blacklistConfirm.danger ? 'danger' : 'primary'"
      :loading="blacklistConfirm.loading"
      @confirm="executeBlacklistConfirm"
      @cancel="closeBlacklistConfirm()"
    />
  </div>
</template>
