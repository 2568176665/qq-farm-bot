<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useRestaurantStore } from '@/stores/restaurant'
import { useToastStore } from '@/stores/toast'

interface Furniture {
  instanceId: number
  name: string
  itemId: number
  canDrag: boolean
  pos: { gridX: number, gridY: number, areaType: number, rotation: number }
}

const store = useRestaurantStore()
const toast = useToastStore()
const stageRef = ref<HTMLElement | null>(null)
const furniture = computed<Furniture[]>(() => (store.overview?.layout?.furnitures || []).filter((f: Furniture) => f.pos && f.pos.gridX && f.pos.gridY))
const selectedId = ref(0)
const selected = computed(() => furniture.value.find(f => f.instanceId === selectedId.value))
const draft = ref<Furniture['pos'] | null>(null)
const pointer = ref<number | null>(null)
const failedIcons = ref<Record<number, boolean>>({})
const busy = computed(() => !!store.actionLoading)
const dirty = computed(() => {
  const pos = selected.value?.pos
  const edit = draft.value
  return !!pos && !!edit && (pos.gridX !== edit.gridX || pos.gridY !== edit.gridY || pos.rotation !== edit.rotation)
})
const hoverCell = computed(() => draft.value && ({ x: draft.value.gridX, y: draft.value.gridY }))

watch(() => [store.accountId, store.overview?.layout?.version].join(':'), () => {
  selectedId.value = 0
  draft.value = null
  pointer.value = null
})

// 房间投影与网格取自 muyuewang/qq-farm-bot-li@cbefd2d，当前摆放接口支持 14 × 14。
const STAGE_W = 1000
const STAGE_H = 700
const CENTER_X = 500
const CENTER_Y = 390

interface GridMetrics { cols: number, rows: number, mid: number, tw: number, th: number, wallH: number }
const grid = computed<GridMetrics>(() => {
  const cols = 14
  const rows = 14
  const span = Math.max(1, Math.max(cols, rows) - 1)
  const tw = Math.min(34, 440 / span)
  const th = tw / 2
  const mid = (2 + cols + rows) / 2
  const wallH = Math.min(110, th * 6.3)
  return { cols, rows, mid, tw, th, wallH }
})

function proj(x: number, y: number) {
  const g = grid.value
  return {
    x: CENTER_X + (x - y) * g.tw,
    y: CENTER_Y + (x + y - g.mid) * g.th,
  }
}

function pointFromEvent(event: PointerEvent | MouseEvent) {
  const el = stageRef.value
  if (!el)
    return { fx: 0, fy: 0 }
  const rect = el.getBoundingClientRect()
  if (!rect.width || !rect.height)
    return { fx: 0, fy: 0 }
  const sx = (event.clientX - rect.left) / rect.width * STAGE_W
  const sy = (event.clientY - rect.top) / rect.height * STAGE_H
  const g = grid.value
  const a = (sx - CENTER_X) / g.tw
  const b = (sy - CENTER_Y) / g.th
  return {
    fx: (a + b + g.mid) / 2,
    fy: (b - a + g.mid) / 2,
  }
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}

function diamondPoints(x: number, y: number, inset = 0) {
  const g = grid.value
  const p = proj(x, y)
  const tw = g.tw - inset
  const th = g.th - inset / 2
  return `${p.x},${p.y - th} ${p.x + tw},${p.y} ${p.x},${p.y + th} ${p.x - tw},${p.y}`
}

const floorCells = computed(() => {
  const g = grid.value
  const cells: Array<{ x: number, y: number, points: string, shade: boolean }> = []
  for (let y = 3; y <= g.rows; y++) {
    for (let x = 3; x <= g.cols; x++) {
      cells.push({ x, y, points: diamondPoints(x, y), shade: (x + y) % 2 === 0 })
    }
  }
  return cells
})

const walls = computed(() => {
  const g = grid.value
  const start = proj(3, 3)
  const startPoint = { x: start.x, y: start.y - g.th }
  const endRight = proj(g.cols, 3)
  const endLeft = proj(3, g.rows)
  const rightEnd = { x: endRight.x + g.tw, y: endRight.y }
  const leftEnd = { x: endLeft.x - g.tw, y: endLeft.y }
  return {
    right: `${startPoint.x},${startPoint.y - g.wallH} ${rightEnd.x},${rightEnd.y - g.wallH} ${rightEnd.x},${rightEnd.y} ${startPoint.x},${startPoint.y}`,
    left: `${startPoint.x},${startPoint.y - g.wallH} ${leftEnd.x},${leftEnd.y - g.wallH} ${leftEnd.x},${leftEnd.y} ${startPoint.x},${startPoint.y}`,
  }
})

function select(item: Furniture, event?: PointerEvent) {
  if (busy.value || (dirty.value && selectedId.value !== item.instanceId))
    return
  if (item.instanceId !== selectedId.value) {
    selectedId.value = item.instanceId
    draft.value = { ...item.pos }
  }
  if (event && item.canDrag && event.isPrimary && event.button === 0) {
    pointer.value = event.pointerId
    ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  }
}

function move(event: PointerEvent) {
  if (busy.value || pointer.value !== event.pointerId || !draft.value)
    return
  const { fx, fy } = pointFromEvent(event)
  const pos = draft.value
  pos.gridX = pos.areaType === 106 ? 2 : clamp(Math.round(fx), 3, grid.value.cols)
  pos.gridY = pos.areaType === 105 ? 2 : clamp(Math.round(fy), 3, grid.value.rows)
}

function position(item: Furniture) {
  const pos = selectedId.value === item.instanceId && draft.value ? draft.value : item.pos
  const p = proj(pos.gridX, pos.gridY)
  return { left: `${p.x / 10}%`, top: `${p.y / 7}%`, zIndex: selectedId.value === item.instanceId ? 100 : pos.gridX + pos.gridY }
}

async function save() {
  const item = selected.value
  if (!item?.canDrag || !draft.value || !dirty.value || busy.value)
    return
  const account = store.accountId
  const result = await store.runAction('layout', '/api/restaurant/furniture/place', {
    instanceId: item.instanceId,
    ...draft.value,
  }, account)
  if (!result || store.accountId !== account)
    return
  if (!result.placed) {
    toast.info('已提交，请刷新核对家具位置')
    return
  }
  toast.success('家具布局已保存')
  selectedId.value = 0
  draft.value = null
}
</script>

<template>
  <section class="farm-card rounded-2xl p-4">
    <h3 class="text-sm text-ink font-bold">
      餐厅装修（{{ furniture.length }} 件）
    </h3>
    <p v-if="!furniture.length" class="mt-3 text-sm text-ink-3">
      当前布局暂无可展示的家具。
    </p>
    <template v-else>
      <p class="mt-2 text-xs text-ink-3">
        拖动家具调整位置，每次保存一件。保存前会先检查占格。
      </p>
      <div ref="stageRef" class="room">
        <svg class="decor-stage__svg" viewBox="0 0 1000 700" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
          <defs>
            <linearGradient id="decor-wall-left" x1="0" y1="0" x2="0.2" y2="1">
              <stop offset="0" stop-color="#b8c9a5" />
              <stop offset="1" stop-color="#8fa77f" />
            </linearGradient>
            <linearGradient id="decor-wall-right" x1="0" y1="0" x2="0.2" y2="1">
              <stop offset="0" stop-color="#9fb68d" />
              <stop offset="1" stop-color="#7d986f" />
            </linearGradient>
          </defs>
          <polygon :points="walls.left" fill="url(#decor-wall-left)" stroke="#6f8a63" stroke-width="3" />
          <polygon :points="walls.right" fill="url(#decor-wall-right)" stroke="#6f8a63" stroke-width="3" />
          <polygon
            v-for="cell in floorCells"
            :key="`${cell.x}:${cell.y}`"
            :points="cell.points"
            :fill="cell.shade ? '#f8e8c6' : '#f3dfb6'"
            stroke="rgba(137, 95, 55, 0.22)"
            stroke-width="1"
          />
          <polygon
            v-if="hoverCell"
            :points="diamondPoints(hoverCell.x, hoverCell.y, -1)"
            fill="rgba(63, 143, 91, 0.24)"
            stroke="#3f8f5b"
            stroke-width="2.5"
          />
        </svg>
        <button
          v-for="item in furniture" :key="item.instanceId" type="button"
          class="piece" :class="{ movable: item.canDrag }" :style="position(item)"
          :aria-pressed="selectedId === item.instanceId"
          :disabled="busy || (dirty && selectedId !== item.instanceId)"
          :title="`${item.name} · ${item.pos.gridX}, ${item.pos.gridY}`"
          @pointerdown="select(item, $event)" @pointermove="move" @lostpointercapture="pointer = null"
          @click="select(item)"
        >
          <img
            v-if="!failedIcons[item.itemId]" :src="`/restaurant-assets/furniture/${item.itemId}.png`"
            :alt="item.name || String(item.itemId)" draggable="false"
            @error="failedIcons[item.itemId] = true"
          >
          <span v-else>{{ item.name || item.itemId }}</span>
        </button>
      </div>
      <div v-if="selected && draft" class="flex flex-wrap items-center gap-3 text-sm text-ink">
        <b>{{ selected.name || selected.itemId }}（{{ draft.gridX }}, {{ draft.gridY }}）</b>
        <span v-if="!selected.canDrag">固定家具</span>
        <template v-else>
          <BaseButton size="sm" :disabled="busy" @click="draft.rotation = draft.rotation % 4 + 1">
            旋转 · {{ draft.rotation }}
          </BaseButton>
          <BaseButton size="sm" :disabled="busy || !dirty" @click="draft = { ...selected.pos }">
            还原
          </BaseButton>
          <BaseButton size="sm" variant="primary" :disabled="busy || !dirty" :loading="store.actionLoading === 'layout'" @click="save">
            保存布局
          </BaseButton>
        </template>
      </div>
    </template>
  </section>
</template>

<style scoped>
.room {
  position: relative;
  aspect-ratio: 10 / 7;
  max-width: 900px;
  margin: auto;
}
.decor-stage__svg {
  width: 100%;
  height: 100%;
}
.piece {
  position: absolute;
  transform: translate(-50%, -75%);
  width: 6%;
  min-width: 24px;
  max-width: 66px;
  border-radius: 6px;
  background: transparent;
  color: #50381e;
  font-size: clamp(10px, 1.2vw, 14px);
  user-select: none;
}
.piece img {
  display: block;
  width: 100%;
  pointer-events: none;
}
.movable {
  touch-action: none;
  cursor: grab;
}
.piece[aria-pressed='true'] {
  background: #ffffff80;
  outline: 2px solid #326746;
}
</style>
