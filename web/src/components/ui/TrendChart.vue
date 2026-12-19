<script setup lang="ts">
import { computed } from 'vue'

export interface TrendPoint {
  label: string
  income?: number
  expense?: number
  count?: number
}

const props = defineProps<{
  points: TrendPoint[]
  mode?: 'currency' | 'count'
  title?: string
}>()

const WIDTH = 640
const HEIGHT = 180
const PAD = { top: 14, right: 16, bottom: 26, left: 48 }

const bars = computed(() => {
  const list = props.points || []
  const maxVal = Math.max(1, ...list.flatMap(p => props.mode === 'currency'
    ? [Math.abs(p.income || 0), Math.abs(p.expense || 0)]
    : [Math.abs(p.count || 0)]))
  const innerW = WIDTH - PAD.left - PAD.right
  const innerH = HEIGHT - PAD.top - PAD.bottom
  const step = list.length ? innerW / list.length : innerW
  return {
    maxVal,
    items: list.map((point, index) => {
      const centerX = PAD.left + index * step + step / 2
      const barW = Math.max(4, Math.min(20, step * (props.mode === 'currency' ? 0.32 : 0.56)))
      const h1 = props.mode === 'currency'
        ? ((point.income || 0) / maxVal) * innerH
        : ((point.count || 0) / maxVal) * innerH
      const h2 = props.mode === 'currency' ? ((point.expense || 0) / maxVal) * innerH : 0
      return { point, centerX, barW, h1, h2, showLabel: list.length <= 14 || index % Math.ceil(list.length / 10) === 0 }
    }),
  }
})
</script>

<template>
  <div class="farm-card rounded-xl p-4 space-y-2">
    <div v-if="title" class="flex items-center justify-between text-sm">
      <strong class="text-ink-2">{{ title }}</strong>
      <div v-if="mode === 'currency'" class="flex items-center gap-3 text-xs text-ink-3">
        <span class="inline-flex items-center gap-1"><span class="h-2.5 w-2.5 rounded-sm bg-success inline-block" />收入</span>
        <span class="inline-flex items-center gap-1"><span class="h-2.5 w-2.5 rounded-sm bg-danger inline-block" />支出</span>
      </div>
    </div>
    <div v-if="!points.length" class="py-6 text-center text-xs text-ink-3">
      暂无趋势数据
    </div>
    <div v-else class="overflow-x-auto">
      <svg :viewBox="`0 0 ${WIDTH} ${HEIGHT}`" class="h-auto w-full min-w-[420px]" role="img" :aria-label="title || '趋势图'">
        <line :x1="PAD.left" :x2="WIDTH - PAD.right" :y1="HEIGHT - PAD.bottom" :y2="HEIGHT - PAD.bottom" stroke="currentColor" class="text-line" />
        <text :x="PAD.left - 6" :y="PAD.top + 8" text-anchor="end" font-size="10" fill="currentColor" class="text-ink-3">{{ Math.round(bars.maxVal).toLocaleString() }}</text>
        <text :x="PAD.left - 6" :y="HEIGHT - PAD.bottom" text-anchor="end" font-size="10" fill="currentColor" class="text-ink-3">0</text>
        <g v-for="(item, idx) in bars.items" :key="idx">
          <rect
            v-if="mode === 'currency'"
            :x="item.centerX - item.barW - 1"
            :y="HEIGHT - PAD.bottom - item.h1"
            :width="item.barW"
            :height="item.h1"
            rx="2"
            fill="var(--ui-success, #18a058)"
          >
            <title>{{ item.point.label }} 收入: {{ (item.point.income || 0).toLocaleString() }}</title>
          </rect>
          <rect
            v-if="mode === 'currency'"
            :x="item.centerX + 1"
            :y="HEIGHT - PAD.bottom - item.h2"
            :width="item.barW"
            :height="item.h2"
            rx="2"
            fill="var(--ui-danger, #d03050)"
          >
            <title>{{ item.point.label }} 支出: {{ (item.point.expense || 0).toLocaleString() }}</title>
          </rect>
          <rect
            v-else
            :x="item.centerX - item.barW / 2"
            :y="HEIGHT - PAD.bottom - item.h1"
            :width="item.barW"
            :height="item.h1"
            rx="2"
            fill="var(--theme-primary, #18a058)"
          >
            <title>{{ item.point.label }}: {{ item.point.count || 0 }} 次</title>
          </rect>
          <text
            v-if="item.showLabel"
            :x="item.centerX"
            :y="HEIGHT - 8"
            text-anchor="middle"
            font-size="10"
            fill="currentColor"
            class="text-ink-3"
          >
            {{ item.point.label }}
          </text>
        </g>
      </svg>
    </div>
  </div>
</template>
