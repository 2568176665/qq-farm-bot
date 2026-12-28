<script setup lang="ts">
import { computed } from 'vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'

interface ShopSeedOption {
  seedId: number
  name: string
  requiredLevel: number
  locked?: boolean
  soldOut?: boolean
}

interface BagSeedOption {
  seedId: number
  name: string
  requiredLevel: number
  count: number
  plantSize?: number
}

interface LandTypeOption {
  label: string
  value: string
}

const props = withDefaults(defineProps<{
  landTypeOptions?: LandTypeOption[]
  availableSeeds?: ShopSeedOption[]
  bagSeeds?: BagSeedOption[]
  loading?: boolean
  error?: string | null
}>(), {
  landTypeOptions: () => [
    { label: '蓝晶土地', value: 'blue-crystal' },
    { label: '紫金土地', value: 'purple-gold' },
    { label: '金土地', value: 'gold' },
    { label: '黑土地', value: 'black' },
    { label: '红土地', value: 'red' },
    { label: '普通土地', value: 'normal' },
  ],
  availableSeeds: () => [],
  bagSeeds: () => [],
  loading: false,
  error: null,
})

const emit = defineEmits<{
  refresh: []
}>()

const overrides = defineModel<Record<string, { seedId: number }>>('overrides', { required: true })

/** 合并商店与背包可用 1x1 种子，并保留已保存但当前不可见的回显项。 */
const seedOptions = computed(() => {
  const multiLandBagIds = new Set<number>()
  for (const seed of props.bagSeeds) {
    if ((seed.plantSize || 1) >= 2)
      multiLandBagIds.add(Number(seed.seedId))
  }

  const merged = new Map<number, { label: string, value: number }>()
  for (const seed of props.availableSeeds) {
    if (seed.locked || seed.soldOut || multiLandBagIds.has(Number(seed.seedId)))
      continue
    merged.set(seed.seedId, { label: `${seed.name} (Lv.${seed.requiredLevel})`, value: seed.seedId })
  }
  for (const seed of props.bagSeeds) {
    if ((seed.plantSize || 1) >= 2 || merged.has(seed.seedId))
      continue
    merged.set(seed.seedId, { label: `${seed.name} (Lv.${seed.requiredLevel}) · 背包`, value: seed.seedId })
  }
  for (const entry of Object.values(overrides.value || {})) {
    const id = Number(entry?.seedId) || 0
    if (id > 0 && !merged.has(id))
      merged.set(id, { label: `种子 #${id} (当前不可用时回退全局)`, value: id })
  }

  return [
    { label: '跟随全局种植策略', value: 0 },
    ...merged.values(),
  ]
})

const configuredCount = computed(() =>
  props.landTypeOptions.filter(option => (Number(overrides.value?.[option.value]?.seedId) || 0) > 0).length,
)

function selectedSeedId(landType: string) {
  return Number(overrides.value?.[landType]?.seedId) || 0
}

function selectSeed(landType: string, value: string | number | undefined) {
  const seedId = Math.floor(Number(value) || 0)
  const next = { ...(overrides.value || {}) }
  if (seedId > 0)
    next[landType] = { seedId }
  else
    delete next[landType]
  overrides.value = next
}
</script>

<template>
  <section class="border border-line rounded-lg bg-surface-inset p-3.5 space-y-3">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="text-sm text-ink font-semibold">
        按土地类型指定种子
      </div>
      <div class="flex items-center gap-2 text-xs text-ink-3">
        <span>已设置 {{ configuredCount }}/{{ landTypeOptions.length }}</span>
        <button
          type="button"
          class="text-success hover:underline disabled:opacity-50"
          :disabled="loading"
          @click="emit('refresh')"
        >
          {{ loading ? '读取中…' : '刷新' }}
        </button>
      </div>
    </div>
    <p class="text-xs text-ink-3">
      指定后，对应等级土地优先消耗背包该种子并从商店按需补齐；不可购买、金币不足或选中多格种子时自动回退上面的全局种植策略。
    </p>
    <p v-if="error" role="alert" class="text-xs text-danger">
      {{ error }}
    </p>
    <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <BaseSelect
        v-for="land in landTypeOptions"
        :key="land.value"
        :model-value="selectedSeedId(land.value)"
        :options="seedOptions"
        :label="land.label"
        @update:model-value="(v: string | number | undefined) => selectSeed(land.value, v)"
      />
    </div>
  </section>
</template>
