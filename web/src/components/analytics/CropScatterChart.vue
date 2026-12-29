<script setup lang="ts">
import { computed, ref } from 'vue'

interface CropPoint {
  id: number | string
  name: string
  level: number | null
  expPerHour?: number
  profitPerHour?: number
  normalFertilizerExpPerHour?: number
  normalFertilizerProfitPerHour?: number
}

const props = defineProps<{
  crops: CropPoint[]
  level: number
  selectedIds: string[]
}>()

const emit = defineEmits<{
  toggle: [crop: CropPoint]
}>()

const mode = ref<'normal' | 'fertilizer'>('normal')
const hovered = ref<CropPoint | null>(null)

const WIDTH = 640
const HEIGHT = 260
const PAD = { top: 18, right: 20, bottom: 34, left: 56 }

function isUnlocked(crop: CropPoint) {
  return crop.level === null || crop.level === undefined || Number(crop.level) <= props.level
}

const xKey = computed(() => mode.value === 'fertilizer' ? 'normalFertilizerExpPerHour' : 'expPerHour')
const yKey = computed(() => mode.value === 'fertilizer' ? 'normalFertilizerProfitPerHour' : 'profitPerHour')

const points = computed(() => {
  const rows = props.crops.filter(row => Number.isFinite(Number(row[xKey.value])) && Number.isFinite(Number(row[yKey.value])))
  const xs = rows.map(row => Number(row[xKey.value]))
  const ys = rows.map(row => Number(row[yKey.value]))
  const minX = Math.min(0, ...xs)
  const maxX = Math.max(1, ...xs)
  const minY = Math.min(0, ...ys)
  const maxY = Math.max(1, ...ys)
  const spanX = maxX - minX || 1
  const spanY = maxY - minY || 1
  const innerW = WIDTH - PAD.left - PAD.right
  const innerH = HEIGHT - PAD.top - PAD.bottom
  return {
    minX,
    maxX,
    minY,
    maxY,
    zeroY: PAD.top + (1 - (0 - minY) / spanY) * innerH,
    items: rows.map(row => ({
      row,
      key: `p${row.id}`,
      x: PAD.left + ((Number(row[xKey.value]) - minX) / spanX) * innerW,
      y: PAD.top + (1 - (Number(row[yKey.value]) - minY) / spanY) * innerH,
      unlocked: isUnlocked(row),
      selected: props.selectedIds.includes(`p${row.id}`),
    })),
  }
})
</script>

<template>
  <div class="border-t border-line bg-surface1 p-4 space-y-2">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="text-xs font-medium text-ink-2">
        经验 × 利润分布散点图（点击点位加入/移出对比）
      </div>
      <div class="inline-flex border border-line rounded-lg bg-surface2 p-0.5 text-xs">
        <button
          type="button"
          class="segmented-item !h-7 !px-2.5"
          :class="mode === 'normal' ? 'is-active' : ''"
          @click="mode = 'normal'"
        >
          无肥
        </button>
        <button
          type="button"
          class="segmented-item !h-7 !px-2.5"
          :class="mode === 'fertilizer' ? 'is-active' : ''"
          @click="mode = 'fertilizer'"
        >
          普肥
        </button>
      </div>
    </div>

    <div class="overflow-x-auto">
      <svg :viewBox="`0 0 ${WIDTH} ${HEIGHT}`" class="h-auto w-full min-w-[460px]" role="img" aria-label="作物经验与利润散点图">
        <line :x1="PAD.left" :x2="WIDTH - PAD.right" :y1="points.zeroY" :y2="points.zeroY" stroke="currentColor" stroke-dasharray="3 3" class="text-line" />
        <line :x1="PAD.left" :x2="PAD.left" :y1="PAD.top" :y2="HEIGHT - PAD.bottom" stroke="currentColor" class="text-line" />
        <line :x1="PAD.left" :x2="WIDTH - PAD.right" :y1="HEIGHT - PAD.bottom" :y2="HEIGHT - PAD.bottom" stroke="currentColor" class="text-line" />
        <text :x="PAD.left - 6" :y="PAD.top + 8" text-anchor="end" font-size="10" fill="currentColor" class="text-ink-3">{{ Math.round(points.maxY) }}</text>
        <text :x="PAD.left - 6" :y="HEIGHT - PAD.bottom" text-anchor="end" font-size="10" fill="currentColor" class="text-ink-3">{{ Math.round(points.minY) }}</text>
        <text :x="PAD.left" :y="HEIGHT - 10" text-anchor="start" font-size="10" fill="currentColor" class="text-ink-3">{{ Math.round(points.minX) }}</text>
        <text :x="WIDTH - PAD.right" :y="HEIGHT - 10" text-anchor="end" font-size="10" fill="currentColor" class="text-ink-3">{{ Math.round(points.maxX) }} 经验/时</text>

        <circle
          v-for="pt in points.items"
          :key="pt.key"
          :cx="pt.x"
          :cy="pt.y"
          :r="pt.selected ? 6 : (pt.unlocked ? 4 : 3.2)"
          :fill="pt.unlocked ? (pt.selected ? 'var(--ui-warning, #e6a23c)' : 'var(--theme-primary, #18a058)') : 'transparent'"
          :fill-opacity="pt.unlocked ? 0.8 : 1"
          :stroke="pt.selected ? 'var(--ui-ink, #222)' : (pt.unlocked ? 'var(--theme-primary, #18a058)' : 'var(--ui-subtle, #9ca3af)')"
          :stroke-width="pt.selected ? 2 : 1.2"
          class="cursor-pointer transition-[r,fill,fill-opacity,stroke,stroke-width]"
          @mouseenter="hovered = pt.row"
          @mouseleave="hovered = null"
          @click="emit('toggle', pt.row)"
        >
          <title>{{ pt.row.name }} Lv{{ pt.row.level ?? '?' }}｜经验/时 {{ pt.row[xKey] }}｜利润/时 {{ pt.row[yKey] }}</title>
        </circle>
      </svg>
    </div>

    <div class="flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-3">
      <div class="flex items-center gap-3">
        <span class="inline-flex items-center gap-1"><span class="h-2.5 w-2.5 rounded-full inline-block" style="background-color: var(--theme-primary)" />已解锁</span>
        <span class="inline-flex items-center gap-1"><span class="h-2.5 w-2.5 border border-ink-3 rounded-full inline-block" />未解锁</span>
        <span class="inline-flex items-center gap-1"><span class="h-2.5 w-2.5 rounded-full bg-warning inline-block" />对比中</span>
      </div>
      <div v-if="hovered" class="text-ink-2">
        {{ hovered.name }}（Lv{{ hovered.level ?? '?' }}）：经验/时 {{ hovered[xKey] }} · 利润/时 {{ hovered[yKey] }}
      </div>
    </div>
  </div>
</template>
