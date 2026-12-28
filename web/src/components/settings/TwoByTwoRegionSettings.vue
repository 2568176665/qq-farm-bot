<script setup lang="ts">
import { computed } from 'vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'

const region = defineModel<{ enabled: boolean, landIds: number[] }>('region', { required: true })

const FARM_COLUMNS = 4
const FARM_ROWS = 6
const TOTAL_LANDS = FARM_COLUMNS * FARM_ROWS

/** 地块 ID 按行递增：第 1 行 1-4，第 2 行 5-8 …… 与 LandConfig grid_x/grid_y 邻接一致。 */
const cells = computed(() => Array.from({ length: TOTAL_LANDS }, (_, index) => ({
  landId: index + 1,
})))

const selectedIds = computed(() => new Set(region.value?.landIds || []))

const groupBlocks = computed(() => {
  const selected = selectedIds.value
  const blocks: number[][] = []
  for (let bottomRow = 1; bottomRow < FARM_ROWS; bottomRow++) {
    for (let column = 0; column < FARM_COLUMNS - 1; column++) {
      const master = bottomRow * FARM_COLUMNS + column + 1
      const landIds = [master, master + 1, master - FARM_COLUMNS, master - FARM_COLUMNS + 1]
      if (landIds.every(id => selected.has(id)))
        blocks.push(landIds)
    }
  }
  return blocks
})

const groupLandIds = computed(() => new Set(groupBlocks.value.flat()))

function isSelected(landId: number) {
  return selectedIds.value.has(landId)
}

function isInGroup(landId: number) {
  return groupLandIds.value.has(landId)
}

function toggleLand(landId: number) {
  const next = new Set(selectedIds.value)
  if (next.has(landId))
    next.delete(landId)
  else
    next.add(landId)
  region.value = { enabled: region.value?.enabled === true, landIds: [...next].sort((a, b) => a - b) }
}

function keepOnlyGroups() {
  const landIds = [...groupLandIds.value].sort((a, b) => a - b)
  region.value = { enabled: region.value?.enabled === true, landIds }
}

function clearAll() {
  region.value = { enabled: region.value?.enabled === true, landIds: [] }
}

function selectAll() {
  region.value = {
    enabled: region.value?.enabled === true,
    landIds: cells.value.map(cell => cell.landId),
  }
}
</script>

<template>
  <section class="border border-line rounded-lg bg-surface-inset p-3.5 space-y-3">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="min-w-0">
        <div class="text-sm text-ink font-semibold">
          2×2 / 多格作物种植区域限定
        </div>
        <p class="mt-1 text-xs text-ink-3">
          开启后，只有选中的地块会用于多格（如 2×2）作物的组块种植或预留；区域外一律仅种单格作物。
        </p>
      </div>
      <BaseSwitch
        :model-value="region?.enabled === true"
        label="限定区域"
        @update:model-value="(v: boolean | undefined) => {
          region = { enabled: !!v, landIds: region?.landIds || [] }
        }"
      />
    </div>

    <div v-if="region?.enabled" class="space-y-3">
      <div class="flex flex-wrap items-center gap-2 text-xs text-ink-3">
        <span>已选 {{ region.landIds.length }} 块</span>
        <span>可成组 {{ groupBlocks.length }} 个 2×2</span>
        <div class="ml-auto flex flex-wrap gap-2">
          <button type="button" class="border border-line rounded px-2 py-1 text-ink-2 hover:text-ink" @click="selectAll">
            全选
          </button>
          <button type="button" class="border border-line rounded px-2 py-1 text-ink-2 hover:text-ink disabled:opacity-50" :disabled="groupBlocks.length === 0" @click="keepOnlyGroups">
            只留成组
          </button>
          <button type="button" class="border border-line rounded px-2 py-1 text-ink-2 hover:text-ink disabled:opacity-50" :disabled="region.landIds.length === 0" @click="clearAll">
            清空
          </button>
        </div>
      </div>

      <div class="grid grid-cols-4 w-fit gap-1.5">
        <button
          v-for="cell in cells"
          :key="cell.landId"
          type="button"
          class="grid h-10 w-10 place-items-center border rounded text-xs tabular-nums transition"
          :class="[
            isInGroup(cell.landId)
              ? 'border-success bg-success-soft font-semibold text-ink'
              : isSelected(cell.landId)
                ? 'border-warning-border bg-warning-soft text-warning'
                : 'border-line bg-surface1 text-ink-3 hover:border-line-strong',
          ]"
          :aria-pressed="isSelected(cell.landId)"
          :title="`地块 #${cell.landId}${isInGroup(cell.landId) ? '（可成组 2×2）' : ''}`"
          @click="toggleLand(cell.landId)"
        >
          {{ cell.landId }}
        </button>
      </div>

      <p class="text-xs text-ink-3">
        深色为可成组的 2×2 区块，浅色为已选但凑不成整块的地块——这些地只会种单格作物。
      </p>
    </div>

    <p v-else class="text-xs text-ink-3">
      未限定区域时，背包或商店多格作物在全农场寻找合法连续布局；开启并圈选后，多格作物只会在所选区域内种植和预留。
    </p>
  </section>
</template>
