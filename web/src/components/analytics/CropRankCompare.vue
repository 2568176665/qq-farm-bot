<script setup lang="ts">
import { NButton } from 'naive-ui/es/button'
import { computed, ref } from 'vue'
import CropScatterChart from './CropScatterChart.vue'

interface CropRow {
  id: number | string
  seedId: number | string
  name: string
  seasons?: number
  level: number | null
  growTime?: number
  growTimeStr?: string
  expPerHour?: number
  normalFertilizerExpPerHour?: number
  profitPerHour?: number
  normalFertilizerProfitPerHour?: number
  netProfit?: number
  image?: string
}

const props = defineProps<{
  crops: CropRow[]
  level: number
}>()

const emit = defineEmits<{
  'update:level': [value: number]
}>()

type SortField = 'level' | 'growTime' | 'expPerHour' | 'profitPerHour' | 'normalFertilizerExpPerHour' | 'normalFertilizerProfitPerHour'
const sortField = ref<SortField>('expPerHour')
const sortDir = ref<'asc' | 'desc'>('desc')
const onlyUnlocked = ref(true)
const keyword = ref('')
const selectedIds = ref<string[]>([])
const sortAnnouncement = ref('')
const imageErrors = ref<Record<string, boolean>>({})
const showScatter = ref(true)

const COLUMNS: Array<{ key: SortField, label: string, unit?: string }> = [
  { key: 'level', label: '等级' },
  { key: 'growTime', label: '时长' },
  { key: 'expPerHour', label: '经验/时' },
  { key: 'profitPerHour', label: '利润/时' },
  { key: 'normalFertilizerExpPerHour', label: '普肥经验/时' },
  { key: 'normalFertilizerProfitPerHour', label: '普肥利润/时' },
]

function cropKey(row: CropRow): string {
  return `p${row.id}`
}

function isUnlocked(row: CropRow): boolean {
  if (row.level === null || row.level === undefined)
    return true
  return Number(row.level) <= props.level
}

const filteredCrops = computed(() => {
  const q = keyword.value.trim().toLowerCase()
  const field = sortField.value
  const dir = sortDir.value === 'asc' ? 1 : -1
  return props.crops
    .filter((row) => {
      if (onlyUnlocked.value && !isUnlocked(row))
        return false
      if (q && !String(row.name || '').toLowerCase().includes(q) && !String(row.seedId || '').includes(q))
        return false
      return true
    })
    .slice()
    .sort((a, b) => {
      const av = Number(a[field] ?? (field === 'level' ? -1 : 0))
      const bv = Number(b[field] ?? (field === 'level' ? -1 : 0))
      if (!Number.isFinite(av) && !Number.isFinite(bv))
        return 0
      if (!Number.isFinite(av))
        return 1
      if (!Number.isFinite(bv))
        return -1
      return (av - bv) * dir
    })
})

const selectedCrops = computed(() => {
  const map = new Map(props.crops.map(row => [cropKey(row), row]))
  return selectedIds.value.map(key => map.get(key)).filter((item): item is CropRow => Boolean(item))
})

function toggleSort(field: SortField, label: string) {
  if (sortField.value === field) {
    sortDir.value = sortDir.value === 'asc' ? 'desc' : 'asc'
  }
  else {
    sortField.value = field
    sortDir.value = field === 'level' || field === 'growTime' ? 'asc' : 'desc'
  }
  sortAnnouncement.value = `已按${label}${sortDir.value === 'asc' ? '升序' : '降序'}排列，共 ${filteredCrops.value.length} 种作物`
}

function toggleCompare(row: CropRow) {
  const key = cropKey(row)
  const index = selectedIds.value.indexOf(key)
  if (index >= 0) {
    selectedIds.value.splice(index, 1)
    return
  }
  if (selectedIds.value.length >= 4)
    selectedIds.value.shift()
  selectedIds.value.push(key)
}

function isBest(metric: keyof CropRow, value: unknown): boolean {
  if (selectedCrops.value.length < 2)
    return false
  const num = Number(value)
  if (!Number.isFinite(num))
    return false
  const values = selectedCrops.value.map(item => Number(item[metric])).filter(Number.isFinite)
  if (values.length < 2)
    return false
  return num === Math.max(...values)
}

function formatNum(value: unknown): string {
  const num = Number(value)
  return Number.isFinite(num) ? num.toLocaleString() : '--'
}
</script>

<template>
  <section class="overflow-hidden border farm-card border-line rounded-2xl bg-surface1 shadow-2">
    <div class="border-b border-line bg-surface2 p-4 space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 class="text-ink-2 font-semibold">
            作物收益排行与对比
          </h3>
          <p class="text-xs text-ink-3">
            拖动等级联动上方最优推荐；同名作物按 plant.id 区分，最多选 4 种并排对比
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-3">
          <label class="flex items-center gap-2 text-xs text-ink-2">
            <span>Lv {{ level }}</span>
            <input
              type="range"
              min="1"
              max="220"
              :value="level"
              aria-label="参考等级滑块"
              class="w-32 accent-[var(--theme-primary)]"
              @input="emit('update:level', Number(($event.target as HTMLInputElement).value) || 1)"
            >
          </label>
          <label class="flex cursor-pointer items-center gap-1.5 text-xs text-ink-2">
            <input v-model="onlyUnlocked" type="checkbox" class="accent-[var(--theme-primary)]">
            只看可种
          </label>
          <input
            v-model="keyword"
            type="search"
            placeholder="搜索名称 / 种子ID"
            aria-label="搜索作物"
            class="w-40 border border-line rounded-lg bg-surface1 px-2.5 py-1 text-xs text-ink outline-none focus:border-info"
          >
          <NButton size="tiny" secondary @click="showScatter = !showScatter">
            {{ showScatter ? '隐藏散点图' : '散点图' }}
          </NButton>
        </div>
      </div>

      <div v-if="selectedCrops.length" class="border border-info-border rounded-xl bg-surface1 p-3 space-y-2">
        <div class="flex items-center justify-between gap-2">
          <strong class="text-xs text-ink-2">对比栏（{{ selectedCrops.length }}/4）</strong>
          <NButton size="tiny" quaternary @click="selectedIds = []">
            清空对比
          </NButton>
        </div>
        <div tabindex="0" role="region" aria-label="多作物对比表" class="overflow-x-auto">
          <table class="w-full min-w-[520px] border-collapse text-xs">
            <thead>
              <tr class="border-b border-line text-left text-ink-3">
                <th scope="col" class="py-1.5 pr-3">指标</th>
                <th v-for="crop in selectedCrops" :key="cropKey(crop)" scope="col" class="px-2 py-1.5">
                  <div class="flex items-center justify-between gap-2">
                    <span class="font-semibold text-ink">{{ crop.name }} <small class="text-ink-3">Lv{{ crop.level ?? '?' }}</small></span>
                    <button type="button" class="text-ink-3 hover:text-danger" :aria-label="`移出对比 ${crop.name}`" @click="toggleCompare(crop)">
                      ×
                    </button>
                  </div>
                </th>
              </tr>
            </thead>
            <tbody class="divide-y divide-line tabular-nums">
              <tr>
                <th scope="row" class="py-1.5 pr-3 text-left font-normal text-ink-3">生长时长 / 季数</th>
                <td v-for="crop in selectedCrops" :key="cropKey(crop)" class="px-2 py-1.5">{{ crop.growTimeStr || '--' }} · {{ crop.seasons || 1 }}季</td>
              </tr>
              <tr>
                <th scope="row" class="py-1.5 pr-3 text-left font-normal text-ink-3">经验 / 时</th>
                <td v-for="crop in selectedCrops" :key="cropKey(crop)" class="px-2 py-1.5" :class="{ 'font-bold text-accent': isBest('expPerHour', crop.expPerHour) }">{{ formatNum(crop.expPerHour) }}</td>
              </tr>
              <tr>
                <th scope="row" class="py-1.5 pr-3 text-left font-normal text-ink-3">净利润 / 时</th>
                <td v-for="crop in selectedCrops" :key="cropKey(crop)" class="px-2 py-1.5" :class="{ 'font-bold text-warning': isBest('profitPerHour', crop.profitPerHour) }">{{ formatNum(crop.profitPerHour) }}</td>
              </tr>
              <tr>
                <th scope="row" class="py-1.5 pr-3 text-left font-normal text-ink-3">普肥经验 / 时</th>
                <td v-for="crop in selectedCrops" :key="cropKey(crop)" class="px-2 py-1.5" :class="{ 'font-bold text-info': isBest('normalFertilizerExpPerHour', crop.normalFertilizerExpPerHour) }">{{ formatNum(crop.normalFertilizerExpPerHour) }}</td>
              </tr>
              <tr>
                <th scope="row" class="py-1.5 pr-3 text-left font-normal text-ink-3">普肥利润 / 时</th>
                <td v-for="crop in selectedCrops" :key="cropKey(crop)" class="px-2 py-1.5" :class="{ 'font-bold text-success': isBest('normalFertilizerProfitPerHour', crop.normalFertilizerProfitPerHour) }">{{ formatNum(crop.normalFertilizerProfitPerHour) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <CropScatterChart
      v-if="showScatter && props.crops.length"
      :crops="filteredCrops"
      :level="props.level"
      :selected-ids="selectedIds"
      class="border-b border-line"
      @toggle="row => toggleCompare(row as CropRow)"
    />

    <div role="status" class="sr-only">
      {{ sortAnnouncement }}
    </div>

    <div tabindex="0" role="region" aria-labelledby="crop-ranking-caption" class="crop-table-wrap">
      <table class="crop-table w-full min-w-[680px] border-separate border-spacing-0 text-xs">
        <caption id="crop-ranking-caption" class="sr-only">
          作物收益排行榜
        </caption>
        <thead>
          <tr class="bg-surface2 text-left text-ink-3">
            <th scope="col" class="sticky-col px-3 py-2 font-medium">作物</th>
            <th
              v-for="col in COLUMNS"
              :key="col.key"
              scope="col"
              :aria-sort="sortField === col.key ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined"
              class="p-0 font-medium"
            >
              <button
                type="button"
                aria-description="点击排序"
                class="w-full flex items-center gap-1 whitespace-nowrap px-3 py-2 text-left transition hover:text-ink focus-visible:outline-2 focus-visible:outline-info"
                @click="toggleSort(col.key, col.label)"
              >
                <span>{{ col.label }}</span>
                <span aria-hidden="true" class="text-[10px] opacity-60">
                  {{ sortField === col.key ? (sortDir === 'asc' ? '▲' : '▼') : '↕' }}
                </span>
              </button>
            </th>
            <th scope="col" class="px-3 py-2 text-right font-medium">对比</th>
          </tr>
        </thead>
        <tbody class="tabular-nums">
          <tr
            v-for="row in filteredCrops"
            :key="cropKey(row)"
            class="border-b border-line transition hover:bg-surface2/60"
            :class="{ 'opacity-50': !isUnlocked(row) }"
          >
            <th scope="row" class="sticky-col bg-surface1 px-3 py-2 text-left font-normal">
              <div class="flex items-center gap-2">
                <img
                  v-if="row.image && !imageErrors[cropKey(row)]"
                  :src="row.image"
                  :alt="row.name"
                  class="h-6 w-6 shrink-0 object-contain"
                  loading="lazy"
                  @error="imageErrors[cropKey(row)] = true"
                >
                <div class="min-w-0">
                  <div class="truncate font-medium text-ink">
                    {{ row.name }}
                    <span v-if="!isUnlocked(row)" class="ml-1 text-[10px] text-ink-3">未解锁</span>
                  </div>
                  <div class="text-[10px] text-ink-3">#{{ row.seedId }} · {{ row.seasons || 1 }}季</div>
                </div>
              </div>
            </th>
            <td class="border-b border-line px-3 py-2">Lv{{ row.level ?? '?' }}</td>
            <td class="border-b border-line whitespace-nowrap px-3 py-2">{{ row.growTimeStr || '--' }}</td>
            <td class="border-b border-line px-3 py-2">{{ formatNum(row.expPerHour) }}</td>
            <td class="border-b border-line px-3 py-2">{{ formatNum(row.profitPerHour) }}</td>
            <td class="border-b border-line px-3 py-2">{{ formatNum(row.normalFertilizerExpPerHour) }}</td>
            <td class="border-b border-line px-3 py-2">{{ formatNum(row.normalFertilizerProfitPerHour) }}</td>
            <td class="border-b border-line px-3 py-2 text-right">
              <NButton
                size="tiny"
                :type="selectedIds.includes(cropKey(row)) ? 'primary' : 'default'"
                secondary
                @click="toggleCompare(row)"
              >
                {{ selectedIds.includes(cropKey(row)) ? '已选' : '对比' }}
              </NButton>
            </td>
          </tr>
          <tr v-if="!filteredCrops.length">
            <td colspan="8" class="px-4 py-8 text-center text-ink-3">
              没有符合条件的作物
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<style scoped>
.crop-table-wrap {
  max-block-size: min(460px, 65vh);
  overflow: auto;
}

.crop-table thead {
  position: sticky;
  inset-block-start: 0;
  z-index: 2;
}

.sticky-col {
  position: sticky;
  inset-inline-start: 0;
  z-index: 1;
  border-bottom: 1px solid var(--ui-border, rgba(128, 128, 128, 0.2));
}

.crop-table thead .sticky-col {
  z-index: 3;
  background: var(--ui-surface-soft, var(--bg-surface2));
}
</style>
