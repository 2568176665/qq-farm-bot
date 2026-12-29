<script setup lang="ts">
import { computed } from 'vue'
import { useRestaurantStore } from '@/stores/restaurant'
import { buildDishNameMap, formatDishName, formatTime, useRestaurantNow } from './restaurant-shared'

const store = useRestaurantStore()
const now = useRestaurantNow()
const dishNames = computed(() => buildDishNameMap({ dishes: store.overview?.dishCatalog }))
const staff = computed<any[]>(() => store.overview?.staff || [])
const maxStaffCount = computed(() => store.overview?.maxStaffCount || 3)
const studyDispatches = computed<any[]>(() => store.overview?.studyDispatches || [])
</script>

<template>
  <div class="personal-panel">
    <section class="farm-card rounded-2xl p-4">
      <h3 class="text-sm text-ink font-bold">
        在职员工（{{ staff.length }} / {{ maxStaffCount }}）
      </h3>
      <div v-if="staff.length" class="grid grid-cols-1 mt-3 gap-2 sm:grid-cols-2">
        <div v-for="s in staff" :key="s.slotIndex" class="border border-info-border rounded-xl px-3 py-2 text-xs">
          <div class="text-ink font-medium">
            槽位 {{ s.slotIndex }} · {{ s.name || '未知' }}
          </div>
          <div class="mt-1 text-ink-3">
            岗位 {{ s.postType }}{{ s.expireTime ? ` · 到期 ${formatTime(s.expireTime * 1000)}` : (s.isNpc ? ' · 常驻' : '') }}
          </div>
        </div>
      </div>
      <p v-else class="mt-2 text-xs text-ink-3">
        当前无在职员工。
      </p>
    </section>

    <section class="farm-card rounded-2xl p-4">
      <h3 class="text-sm text-ink font-bold">
        外派学艺（{{ studyDispatches.length }}）
      </h3>
      <div v-if="studyDispatches.length" class="mt-3 space-y-2">
        <div v-for="d in studyDispatches" :key="d.dispatchId" class="border border-info-border rounded-xl px-3 py-2 text-xs text-ink-2">
          {{ d.courseId ? formatDishName(d.courseId, dishNames) : '未知课程' }} · 好友 {{ d.hostGid }}
          <p v-if="d.endTimeMs" class="mt-1">
            {{ d.endTimeMs <= now ? '已到期，仍在外派列表' : '预计结束' }} · {{ formatTime(d.endTimeMs) }}
          </p>
          <p v-if="d.totalValue > 0">
            进度 {{ d.progressValue }} / {{ d.totalValue }}
          </p>
        </div>
      </div>
      <p v-else class="mt-2 text-xs text-ink-3">
        当前没有进行中的学艺。
      </p>
      <p class="mt-3 text-xs text-ink-3">
        提示：雇工与发起学艺会消耗餐厅金币，属于手动操作项，自动经营循环不会擅自执行。
      </p>
    </section>
  </div>
</template>
