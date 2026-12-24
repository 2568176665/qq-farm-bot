<script setup lang="ts">
import type { CropRow } from '@/utils/crop-strategies'
import { NButton } from 'naive-ui/es/button'
import { NInputNumber } from 'naive-ui/es/input-number'
import { NTab } from 'naive-ui/es/tabs'
import { storeToRefs } from 'pinia'
import { computed, ref, shallowRef, watch } from 'vue'
import api from '@/api'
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
const { blacklist, loading: batchLoading } = storeToRefs(plantBlacklistStore)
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

const currentStrategy = computed(() => settings.value?.plantingStrategy || 'max_exp')
const currentStrategyLabel = computed(() => strategyLabelMap[currentStrategy.value] || currentStrategy.value)
const preferredSeedId = computed(() => settings.value?.preferredSeedId || 0)

const currentStrategyBestPlant = computed(() => {
  if (currentStrategy.value === 'preferred' && preferredSeedId.value > 0) {
    const found = seeds.value.get(preferredSeedId.value)
    if (found)
      return found
  }
  if (currentStrategy.value === 'bag_priority' || currentStrategy.value === 'bag_smart') {
    return null
  }
  return summary.value.results.find(row => row.key === currentStrategy.value)?.best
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
      loadFailed.value = !Array.isArray(data.data)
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

async function handleAddAllToBlacklist() {
  const ids = [...seeds.value.keys()]
  if (!batchLoading.value && ids.length && await plantBlacklistStore.addAllToBlacklist(ids))
    toast.success(`已将 ${ids.length} 种作物加入偷菜黑名单`)
}

async function handleClearBlacklist() {
  if (!batchLoading.value && await plantBlacklistStore.clearBlacklist())
    toast.success('已清空偷菜黑名单')
}

watch(currentAccountId, (id) => {
  if (!id) {
    requestId++
    loading.value = false
    loadFailed.value = false
    list.value = []
    return
  }
  loadAnalytics()
  plantBlacklistStore.fetchBlacklist()
  settingStore.fetchSettings(id)
}, { immediate: true })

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
            <h3 class="text-ink-2 font-semibold">当前策略 · {{ currentStrategyLabel }}</h3>
            <div v-if="currentStrategy === 'bag_priority'" class="mt-3 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">
              按背包优先级种植，种子用完后从商店购买。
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
                :disabled="batchLoading || list.length === 0"
                :loading="batchLoading"
                @click="handleAddAllToBlacklist"
              >
                <template #icon>
                  <span class="i-carbon-add" />
                </template>
                一键全部加入黑名单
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
        </div>

        <div class="p-4">
          <div v-if="blacklist.length === 0" class="py-8 text-center text-ink-3">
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
  </div>
</template>
