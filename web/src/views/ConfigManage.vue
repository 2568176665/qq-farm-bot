<script setup lang="ts">
import { useMediaQuery } from '@vueuse/core'
import { NButton } from 'naive-ui/es/button'
import { NInput } from 'naive-ui/es/input'
import { NPagination } from 'naive-ui/es/pagination'
import { computed, onMounted, reactive, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import ConfirmModal from '@/components/ConfirmModal.vue'
import BaseBadge from '@/components/ui/BaseBadge.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import OverflowTooltip from '@/components/ui/OverflowTooltip.vue'
import { vLazySrc } from '@/directives/lazy-src'
import { useAccountStore } from '@/stores/account'
import { usePlantBlacklistStore } from '@/stores/plant-blacklist'
import { useToastStore } from '@/stores/toast'

const props = defineProps<{
  section: 'seeds' | 'fruits' | 'items'
}>()

const toast = useToastStore()

const activeTab = computed(() => props.section)

type ConfigSection = 'seeds' | 'fruits' | 'items'

// ============ 通用状态 ============
const loadingMap = reactive<Record<ConfigSection, boolean>>({ seeds: false, fruits: false, items: false })
const loadErrors = reactive<Record<ConfigSection, string>>({ seeds: '', fruits: '', items: '' })
const loadSeq: Record<ConfigSection, number> = { seeds: 0, fruits: 0, items: 0 }
const loading = computed(() => loadingMap[activeTab.value])
const loadError = computed(() => loadErrors[activeTab.value])
const imageErrors = ref<Record<string | number, boolean>>({})
const searchKeyword = ref('')
const isDesktop = useMediaQuery('(min-width: 768px)')
const currentPage = ref(1)
const pageSize = computed(() => isDesktop.value ? 50 : 30)

// ============ 种子 ============
const seedList = ref<any[]>([])
const seedSort = ref('name')
const seedSeasonFilter = ref('')

const seedSortOptions = [
  { value: 'name', label: '名称' },
  { value: 'seedId', label: '种子ID' },
  { value: 'price', label: '价格' },
  { value: 'requiredLevel', label: '等级' },
  { value: 'growTime', label: '生长时间' },
]

const filteredSeeds = computed(() => {
  let list = seedList.value
  if (searchKeyword.value) {
    const kw = searchKeyword.value.toLowerCase()
    list = list.filter((s: any) =>
      s.name?.toLowerCase().includes(kw)
      || String(s.seedId).includes(kw)
      || String(s.plantId || '').includes(kw),
    )
  }
  if (seedSeasonFilter.value) {
    const seasons = Number(seedSeasonFilter.value)
    list = list.filter((s: any) => s.seasons === seasons)
  }
  const sortKey = seedSort.value
  return list.toSorted((a: any, b: any) => {
    const va = a[sortKey] ?? ''
    const vb = b[sortKey] ?? ''
    if (typeof va === 'number' && typeof vb === 'number')
      return va - vb
    return String(va).localeCompare(String(vb))
  })
})

// ============ 果实 ============
const fruitList = ref<any[]>([])
const fruitSort = ref('name')
const fruitRarityFilter = ref('')

const fruitSortOptions = [
  { value: 'name', label: '名称' },
  { value: 'id', label: '果实ID' },
  { value: 'price', label: '售价' },
]

const filteredFruits = computed(() => {
  let list = fruitList.value
  if (searchKeyword.value) {
    const kw = searchKeyword.value.toLowerCase()
    list = list.filter((f: any) =>
      f.name?.toLowerCase().includes(kw)
      || String(f.id).includes(kw)
      || String(f.plantId || '').includes(kw),
    )
  }
  if (fruitRarityFilter.value !== '') {
    const rarity = Number(fruitRarityFilter.value)
    list = list.filter((f: any) => f.rarity === rarity)
  }
  const sortKey = fruitSort.value
  return list.toSorted((a: any, b: any) => {
    const va = a[sortKey] ?? ''
    const vb = b[sortKey] ?? ''
    if (typeof va === 'number' && typeof vb === 'number')
      return va - vb
    return String(va).localeCompare(String(vb))
  })
})

// ============ 道具 ============
const itemList = ref<any[]>([])
const itemSort = ref('name')
const itemTypeFilter = ref('')
const itemRarityFilter = ref('')

const itemSortOptions = [
  { value: 'name', label: '名称' },
  { value: 'id', label: '物品ID' },
  { value: 'price', label: '价格' },
  { value: 'type', label: '类型' },
]

const itemTypeOptions = [
  { value: '', label: '全部类型' },
  { value: '1', label: '特殊道具' },
  { value: '2', label: '货币' },
  { value: '3', label: '经验' },
  { value: '4', label: '农场工具' },
  { value: '7', label: '化肥' },
  { value: '8', label: '宠物' },
  { value: '9', label: '宠物食品' },
  { value: '10', label: '头像框' },
  { value: '11', label: '礼品盒' },
  { value: '12', label: '收藏点' },
  { value: '13', label: '活跃点' },
  { value: '14', label: '解锁卡' },
  { value: '15', label: '高级货币' },
  { value: '16', label: '自选礼包' },
  { value: '17', label: '变异果实' },
  { value: '18', label: '装饰' },
  { value: '19', label: '印章' },
  { value: '23', label: '特殊' },
]

const itemTypeLabelMap: Record<number, string> = {
  1: '特殊道具',
  2: '货币',
  3: '经验',
  4: '农场工具',
  5: '种子',
  6: '果实',
  7: '化肥',
  8: '宠物',
  9: '宠物食品',
  10: '头像框',
  11: '礼品盒',
  12: '收藏点',
  13: '活跃点',
  14: '解锁卡',
  15: '高级货币',
  16: '自选礼包',
  17: '变异果实',
  18: '装饰',
  19: '印章',
  23: '特殊',
}

const rarityLabelMap: Record<number, string> = {
  0: '普通',
  1: '优秀',
  2: '精良',
  3: '稀有',
  4: '史诗',
  5: '传说',
}

const rarityFilterOptions = [
  { value: '', label: '全部稀有度' },
  { value: '0', label: '普通' },
  { value: '1', label: '优秀' },
  { value: '2', label: '精良' },
  { value: '3', label: '稀有' },
  { value: '4', label: '史诗' },
  { value: '5', label: '传说' },
]

const filteredItems = computed(() => {
  let list = itemList.value
  if (searchKeyword.value) {
    const kw = searchKeyword.value.toLowerCase()
    list = list.filter((i: any) =>
      i.name?.toLowerCase().includes(kw)
      || String(i.id).includes(kw),
    )
  }
  if (itemTypeFilter.value) {
    const t = Number(itemTypeFilter.value)
    list = list.filter((i: any) => i.type === t)
  }
  if (itemRarityFilter.value !== '') {
    const r = Number(itemRarityFilter.value)
    list = list.filter((i: any) => i.rarity === r)
  }
  const sortKey = itemSort.value
  return list.toSorted((a: any, b: any) => {
    const va = a[sortKey] ?? ''
    const vb = b[sortKey] ?? ''
    if (typeof va === 'number' && typeof vb === 'number')
      return va - vb
    return String(va).localeCompare(String(vb))
  })
})

const activeItemCount = computed(() => {
  if (activeTab.value === 'seeds')
    return filteredSeeds.value.length
  if (activeTab.value === 'fruits')
    return filteredFruits.value.length
  return filteredItems.value.length
})
const totalPages = computed(() => Math.max(1, Math.ceil(activeItemCount.value / pageSize.value)))

function paginate<T>(items: T[]) {
  const start = (currentPage.value - 1) * pageSize.value
  return items.slice(start, start + pageSize.value)
}

const paginatedSeeds = computed(() => paginate(filteredSeeds.value))
const paginatedFruits = computed(() => paginate(filteredFruits.value))
const paginatedItems = computed(() => paginate(filteredItems.value))

watch([
  activeTab,
  searchKeyword,
  seedSort,
  seedSeasonFilter,
  fruitSort,
  fruitRarityFilter,
  itemSort,
  itemTypeFilter,
  itemRarityFilter,
  pageSize,
], () => {
  currentPage.value = 1
})

watch(totalPages, (pages) => {
  currentPage.value = Math.min(currentPage.value, pages)
})

// ============ 数据加载 ============
async function loadList(tab: ConfigSection, url: string, target: { value: any[] }, label: string) {
  const seq = ++loadSeq[tab]
  loadingMap[tab] = true
  loadErrors[tab] = ''
  try {
    const { data } = await api.get(url, { skipErrorToast: true } as any)
    if (seq !== loadSeq[tab])
      return
    if (!data?.ok || !Array.isArray(data.data)) {
      loadErrors[tab] = getApiErrorMessage(data, `${label}加载失败`)
      return
    }
    target.value = data.data
  }
  catch (cause) {
    if (seq === loadSeq[tab])
      loadErrors[tab] = getApiErrorMessage(cause, `${label}加载失败，请稍后重试`)
  }
  finally {
    if (seq === loadSeq[tab])
      loadingMap[tab] = false
  }
}

async function loadSeeds() {
  return loadList('seeds', '/api/config/seeds', seedList, '种子数据')
}

async function loadFruits() {
  return loadList('fruits', '/api/config/fruits', fruitList, '果实数据')
}

async function loadItems() {
  return loadList('items', '/api/config/items', itemList, '道具数据')
}

function loadCurrentTab() {
  if (activeTab.value === 'seeds')
    return loadSeeds()
  else if (activeTab.value === 'fruits')
    return loadFruits()
  else
    return loadItems()
}

const currentRawCount = computed(() => {
  if (activeTab.value === 'seeds')
    return seedList.value.length
  if (activeTab.value === 'fruits')
    return fruitList.value.length
  return itemList.value.length
})

const activeFilterLabels = computed(() => {
  const labels: string[] = []
  const keyword = searchKeyword.value.trim()
  if (keyword)
    labels.push(`关键词「${keyword}」`)
  if (activeTab.value === 'seeds') {
    if (seedSeasonFilter.value)
      labels.push(`季节：${seedSeasonFilter.value === '1' ? '单季' : seedSeasonFilter.value === '2' ? '双季' : seedSeasonFilter.value}`)
  }
  else if (activeTab.value === 'fruits') {
    if (fruitRarityFilter.value !== '')
      labels.push(`稀有度：${rarityLabelMap[Number(fruitRarityFilter.value)] ?? fruitRarityFilter.value}`)
  }
  else {
    if (itemTypeFilter.value)
      labels.push(`类型：${itemTypeLabelMap[Number(itemTypeFilter.value)] || itemTypeFilter.value}`)
    if (itemRarityFilter.value !== '')
      labels.push(`稀有度：${rarityLabelMap[Number(itemRarityFilter.value)] ?? itemRarityFilter.value}`)
  }
  return labels
})
const hasActiveFilters = computed(() => activeFilterLabels.value.length > 0)
const emptyFilteredText = computed(() => {
  const noun = activeTab.value === 'seeds' ? '种子' : activeTab.value === 'fruits' ? '果实' : '道具'
  return `筛选后无匹配的${noun}（当前筛选：${activeFilterLabels.value.join('、')}）`
})

function resetFilters() {
  searchKeyword.value = ''
  seedSeasonFilter.value = ''
  fruitRarityFilter.value = ''
  itemTypeFilter.value = ''
  itemRarityFilter.value = ''
}

onMounted(() => {
  loadCurrentTab()
})

watch(() => props.section, () => {
  resetFilters()
  loadCurrentTab()
})

// ============ 操作确认 ============
const confirmVisible = ref(false)
const confirmTitle = ref('')
const confirmMessage = ref('')
const confirmSubmitting = ref(false)
let confirmAction: (() => Promise<boolean | void>) | null = null
let confirmSeq = 0

function showConfirm(title: string, message: string, action: () => Promise<boolean | void>) {
  confirmSeq++
  confirmSubmitting.value = false
  confirmTitle.value = title
  confirmMessage.value = message
  confirmAction = action
  confirmVisible.value = true
}

function cancelConfirm() {
  if (confirmSubmitting.value)
    return
  confirmSeq++
  confirmVisible.value = false
  confirmAction = null
}

async function executeConfirm() {
  if (confirmSubmitting.value || !confirmAction)
    return
  const seq = ++confirmSeq
  const action = confirmAction
  confirmSubmitting.value = true
  try {
    const result = await action()
    if (seq === confirmSeq && result !== false) {
      confirmVisible.value = false
      confirmAction = null
    }
  }
  catch (cause) {
    if (seq === confirmSeq)
      toast.error(getApiErrorMessage(cause, '操作失败，请稍后重试'))
  }
  finally {
    if (seq === confirmSeq)
      confirmSubmitting.value = false
  }
}

// ============ 黑名单 ============
const accountStore = useAccountStore()
const plantBlacklistStore = usePlantBlacklistStore()

watch(() => accountStore.currentAccountId, () => {
  void plantBlacklistStore.fetchBlacklist()
}, { immediate: true })

function handleToggleBlacklist(seedId: number) {
  const seed = seedList.value.find((s: any) => s.seedId === seedId)
  const name = seed?.name || `种子${seedId}`
  const blacklisted = plantBlacklistStore.isBlacklisted(seedId)
  showConfirm(
    blacklisted ? '移出黑名单' : '加入黑名单',
    blacklisted
      ? `确定要将「${name}」移出偷菜黑名单吗？移出后自动偷菜会正常偷取该作物。`
      : `确定要将「${name}」加入偷菜黑名单吗？加入后自动偷菜时会跳过该作物。`,
    async () => {
      const ok = blacklisted
        ? await plantBlacklistStore.removeFromBlacklist(seedId)
        : await plantBlacklistStore.addToBlacklist(seedId)
      if (ok)
        toast.success(blacklisted ? `已将「${name}」移出黑名单` : `已将「${name}」加入黑名单`)
      else if (!plantBlacklistStore.error)
        toast.error('操作失败，请稍后重试')
      return ok
    },
  )
}

// ============ 工具函数 ============
function formatGrowTime(seconds: number): string {
  if (!seconds || seconds <= 0)
    return '-'
  if (seconds < 60)
    return `${seconds}秒`
  if (seconds < 3600)
    return `${Math.floor(seconds / 60)}分`
  const hours = Math.floor(seconds / 3600)
  const mins = Math.floor((seconds % 3600) / 60)
  return mins > 0 ? `${hours}时${mins}分` : `${hours}时`
}

function formatPrice(price: number, priceId?: number): string {
  if (priceId === 1005)
    return `${price} 金豆`
  if (priceId === 1004)
    return `${price} 钻石`
  return `${price} 金币`
}

function itemDescription(item: any): string {
  return String(item.desc || item.effectDesc || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(?:color|outline|size|[biu])\b[^>]*>/gi, '')
    .trim()
}
</script>

<template>
  <div class="space-y-5">
    <div class="border farm-card border-line rounded-2xl bg-surface1 shadow-2">
      <!-- 搜索 + 筛选 -->
      <div class="catalog-toolbar flex flex-wrap items-center gap-2 border-b border-line p-4">
        <NInput
          v-model:value="searchKeyword"
          class="catalog-search"
          clearable
          :placeholder="activeTab === 'seeds' ? '搜索种子…' : activeTab === 'fruits' ? '搜索果实…' : '搜索道具…'"
        >
          <template #prefix>
            <span class="i-carbon-search" />
          </template>
        </NInput>
        <!-- 种子筛选 -->
        <BaseSelect
          v-show="activeTab === 'seeds'"
          v-model="seedSeasonFilter"
          :options="[
            { value: '', label: '全部季节' },
            { value: '1', label: '单季' },
            { value: '2', label: '双季' },
          ]"
          class="w-40"
        />
        <BaseSelect
          v-show="activeTab === 'seeds'"
          v-model="seedSort"
          :options="seedSortOptions"
          class="w-40"
        />
        <!-- 果实筛选 -->
        <BaseSelect
          v-show="activeTab === 'fruits'"
          v-model="fruitRarityFilter"
          :options="rarityFilterOptions"
          class="w-40"
        />
        <BaseSelect
          v-show="activeTab === 'fruits'"
          v-model="fruitSort"
          :options="fruitSortOptions"
          class="w-40"
        />
        <!-- 道具筛选 -->
        <BaseSelect
          v-show="activeTab === 'items'"
          v-model="itemTypeFilter"
          :options="itemTypeOptions"
          class="w-40"
        />
        <BaseSelect
          v-show="activeTab === 'items'"
          v-model="itemRarityFilter"
          :options="rarityFilterOptions"
          class="w-40"
        />
        <BaseSelect
          v-show="activeTab === 'items'"
          v-model="itemSort"
          :options="itemSortOptions"
          class="w-40"
        />
        <span class="shrink-0 text-xs text-ink-3">
          {{ activeTab === 'seeds' ? filteredSeeds.length : activeTab === 'fruits' ? filteredFruits.length : filteredItems.length }} 条
        </span>
      </div>

      <!-- Loading（按当前页签独立状态，已有缓存数据时保留旧列表） -->
      <div v-if="loading && currentRawCount === 0" class="flex justify-center py-16" role="status" aria-label="正在加载">
        <div class="i-svg-spinners-90-ring-with-bg text-4xl text-success" />
      </div>
      <div v-else-if="loadError && currentRawCount === 0" class="space-y-3 py-16 text-center" role="alert">
        <p class="text-base text-ink font-medium">加载失败</p>
        <p class="text-sm text-ink-3">{{ loadError }}</p>
        <NButton size="small" type="primary" :loading="loading" @click="loadCurrentTab">
          重试
        </NButton>
      </div>

      <!-- ============ 种子列表 ============ -->
      <div v-else-if="activeTab === 'seeds'" class="p-4">
        <div v-if="loadError" class="mb-3 flex flex-wrap items-center justify-between gap-2 border border-line rounded-lg bg-surface2 px-3 py-2 text-sm text-danger" role="alert">
          <span>刷新失败：{{ loadError }}（以下为上次加载的数据）</span>
          <NButton size="tiny" secondary :loading="loading" @click="loadCurrentTab">
            重试
          </NButton>
        </div>
        <div v-if="filteredSeeds.length === 0" class="flex flex-col items-center gap-3 py-16 text-center text-ink-3">
          <p>{{ hasActiveFilters ? emptyFilteredText : '暂无种子数据' }}</p>
          <NButton v-if="hasActiveFilters" size="small" secondary @click="resetFilters">
            重置筛选
          </NButton>
        </div>
        <div v-else-if="isDesktop" class="catalog-table-frame">
          <div class="catalog-table-scroll overflow-x-auto">
            <table class="catalog-table w-full whitespace-nowrap text-left text-sm">
              <thead class="border-b bg-surface2 text-xs text-ink-3 uppercase">
                <tr>
                  <th class="sticky left-0 z-2 px-4 py-3 font-medium">
                    种子
                  </th>
                  <th class="px-4 py-3 font-medium">
                    种子ID
                  </th>
                  <th class="px-4 py-3 font-medium">
                    等级
                  </th>
                  <th class="px-4 py-3 font-medium">
                    季节
                  </th>
                  <th class="px-4 py-3 font-medium">
                    生长时间
                  </th>
                  <th class="px-4 py-3 font-medium">
                    收获数
                  </th>
                  <th class="px-4 py-3 font-medium">
                    经验
                  </th>
                  <th class="px-4 py-3 font-medium">
                    价格
                  </th>
                  <th class="sticky right-0 z-10 bg-surface2 px-4 py-3 text-center shadow-[-1px_0_0_0_rgba(0,0,0,0.05)] font-medium">
                    操作
                  </th>
                </tr>
              </thead>
              <tbody class="divide-y divide-gray-100">
                <tr v-for="item in paginatedSeeds" :key="item.seedId" class="group transition-colors hover:bg-surface2 dark:hover:bg-surface3">
                  <td class="sticky left-0 z-1 px-4 py-2">
                    <div class="flex items-center gap-3">
                      <div class="relative h-10 w-10 flex shrink-0 items-center justify-center overflow-hidden border border-line rounded-lg bg-surface2">
                        <img
                          v-if="item.image && !imageErrors[item.seedId]"
                          v-lazy-src="item.image"
                          class="h-8 w-8 object-contain"
                          loading="lazy"
                          decoding="async"
                          @error="imageErrors[item.seedId] = true"
                        >
                        <div v-else class="i-carbon-sprout text-xl text-ink-3" />
                      </div>
                      <span class="text-ink font-bold">{{ item.name }}</span>
                    </div>
                  </td>
                  <td class="px-4 py-2 text-ink-3">
                    {{ item.seedId }}
                  </td>
                  <td class="px-4 py-2 text-ink-3">
                    Lv.{{ item.requiredLevel }}
                  </td>
                  <td class="px-4 py-2">
                    <span
                      class="rounded-full px-2 py-0.5 text-xs font-medium"
                      :class="item.seasons === 2 ? 'bg-accent-soft text-accent ' : 'bg-success-soft text-success '"
                    >
                      {{ item.seasons === 2 ? '双季' : '单季' }}
                    </span>
                  </td>
                  <td class="px-4 py-2 text-ink-3">
                    {{ formatGrowTime(item.growTime) }}
                  </td>
                  <td class="px-4 py-2 text-ink-3">
                    {{ item.harvestCount || '-' }}
                  </td>
                  <td class="px-4 py-2 text-ink-3">
                    {{ item.exp || '-' }}
                  </td>
                  <td class="px-4 py-2 text-warning font-medium">
                    {{ formatPrice(item.price, item.priceId) }}
                  </td>
                  <td class="sticky right-0 bg-surface1 px-4 py-2 text-center shadow-[-1px_0_0_0_rgba(0,0,0,0.05)] group-hover:bg-surface3">
                    <div class="flex items-center justify-center gap-1">
                      <NButton
                        quaternary
                        size="small"
                        :type="plantBlacklistStore.isBlacklisted(item.seedId) ? 'success' : 'warning'"
                        :disabled="plantBlacklistStore.loading"
                        :title="plantBlacklistStore.isBlacklisted(item.seedId) ? '移出黑名单' : '加入黑名单'"
                        :aria-label="plantBlacklistStore.isBlacklisted(item.seedId) ? `将${item.name}移出黑名单` : `将${item.name}加入黑名单`"
                        @click="handleToggleBlacklist(item.seedId)"
                      >
                        {{ plantBlacklistStore.isBlacklisted(item.seedId) ? '移出黑名单' : '加入黑名单' }}
                      </NButton>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
        <!-- 移动端卡片 -->
        <div v-else class="space-y-3">
          <div v-for="item in paginatedSeeds" :key="item.seedId" class="border border-line rounded-xl bg-surface1 p-3">
            <div class="flex items-center gap-3">
              <div class="relative h-12 w-12 flex shrink-0 items-center justify-center overflow-hidden border border-line rounded-lg bg-surface2">
                <img
                  v-if="item.image && !imageErrors[item.seedId]"
                  v-lazy-src="item.image"
                  class="h-10 w-10 object-contain"
                  loading="lazy"
                  decoding="async"
                  @error="imageErrors[item.seedId] = true"
                >
                <div v-else class="i-carbon-sprout text-xl text-ink-3" />
              </div>
              <div class="flex-1">
                <div class="flex items-center gap-2">
                  <span class="text-ink font-bold">{{ item.name }}</span>
                  <span
                    class="rounded-full px-1.5 py-0.5 text-xs"
                    :class="item.seasons === 2 ? 'bg-accent-soft text-accent' : 'bg-success-soft text-success'"
                  >
                    {{ item.seasons === 2 ? '双季' : '单季' }}
                  </span>
                </div>
                <div class="mt-1 flex flex-wrap gap-3 text-xs text-ink-3">
                  <span>ID:{{ item.seedId }}</span>
                  <span>Lv.{{ item.requiredLevel }}</span>
                  <span>{{ formatGrowTime(item.growTime) }}</span>
                  <span class="text-warning">{{ formatPrice(item.price, item.priceId) }}</span>
                </div>
              </div>
            </div>
            <div class="mt-3 flex justify-end border-t border-line pt-2">
              <NButton
                quaternary
                size="small"
                :type="plantBlacklistStore.isBlacklisted(item.seedId) ? 'success' : 'warning'"
                :disabled="plantBlacklistStore.loading"
                :title="plantBlacklistStore.isBlacklisted(item.seedId) ? '移出黑名单' : '加入黑名单'"
                :aria-label="plantBlacklistStore.isBlacklisted(item.seedId) ? `将${item.name}移出黑名单` : `将${item.name}加入黑名单`"
                @click="handleToggleBlacklist(item.seedId)"
              >
                <span class="i-carbon-user-x-ray mr-1" />
                {{ plantBlacklistStore.isBlacklisted(item.seedId) ? '移出黑名单' : '加入黑名单' }}
              </NButton>
            </div>
          </div>
        </div>
      </div>

      <!-- ============ 果实列表 ============ -->
      <div v-else-if="activeTab === 'fruits'" class="p-4">
        <div v-if="loadError" class="mb-3 flex flex-wrap items-center justify-between gap-2 border border-line rounded-lg bg-surface2 px-3 py-2 text-sm text-danger" role="alert">
          <span>刷新失败：{{ loadError }}（以下为上次加载的数据）</span>
          <NButton size="tiny" secondary :loading="loading" @click="loadCurrentTab">
            重试
          </NButton>
        </div>
        <div v-if="filteredFruits.length === 0" class="flex flex-col items-center gap-3 py-16 text-center text-ink-3">
          <p>{{ hasActiveFilters ? emptyFilteredText : '暂无果实数据' }}</p>
          <NButton v-if="hasActiveFilters" size="small" secondary @click="resetFilters">
            重置筛选
          </NButton>
        </div>
        <div v-else-if="isDesktop" class="catalog-table-frame">
          <div class="catalog-table-scroll overflow-x-auto">
            <table class="catalog-table w-full whitespace-nowrap text-left text-sm">
              <thead class="border-b bg-surface2 text-xs text-ink-3 uppercase">
                <tr>
                  <th class="sticky left-0 z-2 px-4 py-3 font-medium">
                    果实
                  </th>
                  <th class="px-4 py-3 font-medium">
                    果实ID
                  </th>
                  <th class="px-4 py-3 font-medium">
                    关联植物
                  </th>
                  <th class="px-4 py-3 font-medium">
                    种子ID
                  </th>
                  <th class="px-4 py-3 font-medium">
                    售价
                  </th>
                  <th class="px-4 py-3 font-medium">
                    等级
                  </th>
                  <th class="px-4 py-3 font-medium">
                    稀有度
                  </th>
                </tr>
              </thead>
              <tbody class="divide-y divide-gray-100">
                <tr v-for="item in paginatedFruits" :key="item.id" class="group transition-colors hover:bg-surface2 dark:hover:bg-surface3">
                  <td class="sticky left-0 z-1 px-4 py-2">
                    <div class="flex items-center gap-3">
                      <div class="relative h-10 w-10 flex shrink-0 items-center justify-center overflow-hidden border border-line rounded-lg bg-surface2">
                        <img
                          v-if="item.image && !imageErrors[item.id]"
                          v-lazy-src="item.image"
                          class="h-8 w-8 object-contain"
                          loading="lazy"
                          decoding="async"
                          @error="imageErrors[item.id] = true"
                        >
                        <div v-else class="i-carbon-crop-growth text-xl text-ink-3" />
                      </div>
                      <span class="text-ink font-bold">{{ item.name }}</span>
                    </div>
                  </td>
                  <td class="px-4 py-2 text-ink-3">
                    {{ item.id }}
                  </td>
                  <td class="px-4 py-2 text-ink-3">
                    {{ item.plantName || '-' }}
                  </td>
                  <td class="px-4 py-2 text-ink-3">
                    {{ item.seedId || '-' }}
                  </td>
                  <td class="px-4 py-2 text-warning font-medium">
                    {{ formatPrice(item.price, item.priceId) }}
                  </td>
                  <td class="px-4 py-2 text-ink-3">
                    Lv.{{ item.level }}
                  </td>
                  <td class="px-4 py-2">
                    <span
                      class="rounded-full px-2 py-0.5 text-xs font-medium"
                      :class="item.rarity >= 3 ? 'bg-accent-soft text-accent' : item.rarity >= 1 ? 'bg-info-soft text-info' : 'bg-surface2 text-ink-3'"
                    >
                      {{ rarityLabelMap[item.rarity] || '普通' }}
                    </span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
        <div v-else class="space-y-3">
          <div v-for="item in paginatedFruits" :key="item.id" class="border border-line rounded-xl bg-surface1 p-3">
            <div class="flex items-center gap-3">
              <div class="relative h-12 w-12 flex shrink-0 items-center justify-center overflow-hidden border border-line rounded-lg bg-surface2">
                <img
                  v-if="item.image && !imageErrors[item.id]"
                  v-lazy-src="item.image"
                  class="h-10 w-10 object-contain"
                  loading="lazy"
                  decoding="async"
                  @error="imageErrors[item.id] = true"
                >
                <div v-else class="i-carbon-crop-growth text-xl text-ink-3" />
              </div>
              <div class="flex-1">
                <div class="flex items-center gap-2">
                  <span class="text-ink font-bold">{{ item.name }}</span>
                  <span
                    class="rounded-full px-1.5 py-0.5 text-xs"
                    :class="item.rarity >= 3 ? 'bg-accent-soft text-accent' : 'bg-surface2 text-ink-3'"
                  >
                    {{ rarityLabelMap[item.rarity] || '普通' }}
                  </span>
                </div>
                <div class="mt-1 flex flex-wrap gap-3 text-xs text-ink-3">
                  <span>ID:{{ item.id }}</span>
                  <span v-if="item.plantName">{{ item.plantName }}</span>
                  <span class="text-warning">{{ formatPrice(item.price, item.priceId) }}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- ============ 道具列表 ============ -->
      <div v-else-if="activeTab === 'items'" class="p-4">
        <div v-if="loadError" class="mb-3 flex flex-wrap items-center justify-between gap-2 border border-line rounded-lg bg-surface2 px-3 py-2 text-sm text-danger" role="alert">
          <span>刷新失败：{{ loadError }}（以下为上次加载的数据）</span>
          <NButton size="tiny" secondary :loading="loading" @click="loadCurrentTab">
            重试
          </NButton>
        </div>
        <div v-if="filteredItems.length === 0" class="flex flex-col items-center gap-3 py-16 text-center text-ink-3">
          <p>{{ hasActiveFilters ? emptyFilteredText : '暂无道具数据' }}</p>
          <NButton v-if="hasActiveFilters" size="small" secondary @click="resetFilters">
            重置筛选
          </NButton>
        </div>
        <div v-else-if="isDesktop" class="catalog-table-frame">
          <div class="catalog-table-scroll overflow-x-auto">
            <table class="catalog-table w-full whitespace-nowrap text-left text-sm">
              <thead class="border-b bg-surface2 text-xs text-ink-3 uppercase">
                <tr>
                  <th class="sticky left-0 z-2 px-4 py-3 font-medium">
                    道具
                  </th>
                  <th class="px-4 py-3 font-medium">
                    物品ID
                  </th>
                  <th class="px-4 py-3 font-medium">
                    类型
                  </th>
                  <th class="px-4 py-3 font-medium">
                    价格
                  </th>
                  <th class="px-4 py-3 font-medium">
                    可使用
                  </th>
                  <th class="px-4 py-3 font-medium">
                    等级
                  </th>
                  <th class="px-4 py-3 font-medium">
                    稀有度
                  </th>
                  <th class="px-4 py-3 font-medium">
                    描述
                  </th>
                </tr>
              </thead>
              <tbody class="divide-y divide-gray-100">
                <tr v-for="item in paginatedItems" :key="item.id" class="group transition-colors hover:bg-surface2 dark:hover:bg-surface3">
                  <td class="sticky left-0 z-1 px-4 py-2">
                    <div class="flex items-center gap-3">
                      <div class="relative h-10 w-10 flex shrink-0 items-center justify-center overflow-hidden border border-line rounded-lg bg-surface2">
                        <img
                          v-if="item.image && !imageErrors[item.id]"
                          v-lazy-src="item.image"
                          class="h-8 w-8 object-contain"
                          loading="lazy"
                          decoding="async"
                          @error="imageErrors[item.id] = true"
                        >
                        <div v-else class="i-carbon-box text-xl text-ink-3" />
                      </div>
                      <span class="text-ink font-bold">{{ item.name }}</span>
                    </div>
                  </td>
                  <td class="px-4 py-2 text-ink-3">
                    {{ item.id }}
                  </td>
                  <td class="px-4 py-2">
                    <BaseBadge tone="info">
                      {{ itemTypeLabelMap[item.type] || `类型${item.type}` }}
                    </BaseBadge>
                  </td>
                  <td class="px-4 py-2 text-warning font-medium">
                    {{ item.price > 0 ? formatPrice(item.price, item.priceId) : '-' }}
                  </td>
                  <td class="px-4 py-2">
                    <span
                      class="rounded-full px-2 py-0.5 text-xs font-medium"
                      :class="item.canUse ? 'bg-success-soft text-success' : 'bg-surface2 text-ink-3'"
                    >
                      {{ item.canUse ? '是' : '否' }}
                    </span>
                  </td>
                  <td class="px-4 py-2 text-ink-3">
                    {{ item.level > 0 ? `Lv.${item.level}` : '-' }}
                  </td>
                  <td class="px-4 py-2">
                    <span
                      class="rounded-full px-2 py-0.5 text-xs font-medium"
                      :class="item.rarity >= 3 ? 'bg-accent-soft text-accent' : item.rarity >= 1 ? 'bg-info-soft text-info' : 'bg-surface2 text-ink-3'"
                    >
                      {{ rarityLabelMap[item.rarity] || '普通' }}
                    </span>
                  </td>
                  <td class="max-w-[240px] px-4 py-2 text-xs text-ink-3">
                    <OverflowTooltip class="w-[240px]" :text="itemDescription(item) || '-'" />
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
        <!-- 移动端卡片 -->
        <div v-else class="space-y-3">
          <div v-for="item in paginatedItems" :key="item.id" class="w-full overflow-hidden border border-line rounded-lg bg-surface1 p-3">
            <div class="flex items-center gap-3">
              <div class="relative h-12 w-12 flex shrink-0 items-center justify-center overflow-hidden border border-line rounded-lg bg-surface2">
                <img
                  v-if="item.image && !imageErrors[item.id]"
                  v-lazy-src="item.image"
                  class="h-10 w-10 object-contain"
                  loading="lazy"
                  decoding="async"
                  @error="imageErrors[item.id] = true"
                >
                <div v-else class="i-carbon-box text-xl text-ink-3" />
              </div>
              <div class="min-w-0 flex-1 overflow-hidden">
                <div class="min-w-0 flex items-center gap-2">
                  <span class="min-w-0 flex-1 truncate text-ink font-bold" :title="item.name">{{ item.name }}</span>
                  <BaseBadge tone="info" size="xs">
                    {{ itemTypeLabelMap[item.type] || `类型${item.type}` }}
                  </BaseBadge>
                </div>
                <div class="mt-1 flex flex-wrap gap-3 text-xs text-ink-3">
                  <span>ID:{{ item.id }}</span>
                  <span v-if="item.price > 0" class="text-warning">{{ formatPrice(item.price, item.priceId) }}</span>
                  <span v-if="item.canUse" class="text-success">可使用</span>
                </div>
                <OverflowTooltip
                  v-if="item.desc || item.effectDesc"
                  class="mt-1 text-xs text-ink-3"
                  :text="itemDescription(item)"
                  :lines="2"
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      <div v-if="!loading && currentRawCount > 0 && activeItemCount > 0 && totalPages > 1" class="flex items-center justify-center border-t border-line px-4 py-3">
        <NPagination v-model:page="currentPage" :page-count="totalPages" :page-slot="5" />
      </div>
    </div>

    <ConfirmModal
      :show="confirmVisible"
      :title="confirmTitle"
      :message="confirmMessage"
      :loading="confirmSubmitting"
      @confirm="executeConfirm"
      @cancel="cancelConfirm"
    />
  </div>
</template>

<style scoped>
.catalog-toolbar {
  background: var(--ui-bg-soft);
}

.catalog-search {
  width: 240px;
  flex: 0 1 240px;
}

.catalog-table-frame {
  overflow: hidden;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  isolation: isolate;
}

.catalog-table-scroll {
  overscroll-behavior-x: contain;
}

.catalog-table {
  border-collapse: separate;
  border-spacing: 0;
}

.catalog-table th {
  height: 42px;
  border-bottom: 1px solid var(--ui-border);
  color: var(--ui-muted);
  background: var(--ui-table-head);
}

.catalog-table td {
  border-bottom: 1px solid var(--ui-border);
}

.catalog-table tbody tr:last-child td {
  border-bottom: 0;
}

.catalog-table td:first-child {
  background: var(--ui-surface-solid);
}

.catalog-table tbody tr:hover td:first-child {
  background: var(--ui-bg-soft);
}

@media (max-width: 639px) {
  .catalog-search {
    width: 100%;
    flex-basis: 100%;
  }
}
</style>
