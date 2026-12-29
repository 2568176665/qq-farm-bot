<script setup lang="ts">
import { computed, onMounted } from 'vue'
import BaseBadge from '@/components/ui/BaseBadge.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useRestaurantStore } from '@/stores/restaurant'
import { useToastStore } from '@/stores/toast'
import { itemName, stateLabel } from './restaurant-shared'

defineProps<{
  kind: 'open-task' | 'boom-order' | 'reunion'
}>()

const store = useRestaurantStore()
const toast = useToastStore()

onMounted(() => {
  if (store.overview?.available && !store.activity && store.accountId)
    void store.fetchActivity(store.accountId)
})

const openTask = computed(() => store.activity?.openTask || null)
const boomOrder = computed(() => store.activity?.boomOrder || null)
const reunion = computed(() => store.activity?.reunion || null)
const boomFreeTrack = computed(() => (boomOrder.value?.tracks || []).find((t: any) => t.trackId === 1) || null)
const boomPaidTrack = computed(() => (boomOrder.value?.tracks || []).find((t: any) => t.trackId === 2) || null)

const claimableOpenTasks = computed(() => (openTask.value?.tasks || []).filter((t: any) => t.state === 2).length)
const claimableBoomTiers = computed(() => (boomFreeTrack.value?.tiers || []).filter((t: any) => t.state === 2).length)

async function claimOpenTask(taskId = 0) {
  const res = await store.runAction('open-task', '/api/restaurant/activity/open-task/claim', { taskId })
  if (res && !res.claimedTaskIds?.length && !res.awards?.length)
    toast.info('未收到任务领奖确认，请查看最新进度')
  else if (res)
    toast.success(`领取任务 ${res.claimedTaskIds?.join(',') || ''}：${(res.awards || []).map((a: any) => `${a.name || a.id}×${a.count}`).join('、')}`)
  else if (store.actionError)
    toast.error(store.actionError)
}

async function claimBoomTiers() {
  const res = await store.runAction('boom-tier', '/api/restaurant/activity/boom-tier/claim', {})
  if (res && !res.claimedTierIds?.length)
    toast.info(res.awards?.length ? '已收到免费奖励' : '未收到免费档位领奖确认，请查看最新进度')
  else if (res)
    toast.success(`领取免费档位 ${res.claimedTierIds?.join(',') || ''}`)
  else if (store.actionError)
    toast.error(store.actionError)
}
</script>

<template>
  <div class="personal-panel">
    <section v-if="kind === 'open-task'" class="farm-card rounded-2xl p-4">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div class="flex flex-wrap items-center gap-1.5 text-sm text-ink font-semibold">
            <span>开业大吉</span>
            <BaseBadge v-if="openTask?.available" tone="success">
              任务 {{ openTask.tasks?.length || 0 }} · 可领 {{ claimableOpenTasks }}
            </BaseBadge>
            <BaseBadge v-else tone="neutral">
              未开放/不可见
            </BaseBadge>
          </div>
          <p class="mt-1 text-xs text-ink-3">
            当前活动点数 {{ openTask?.points ?? 0 }}（每领取 1 个任务奖励 +10 点）
          </p>
        </div>
        <div class="flex flex-wrap gap-2">
          <BaseButton size="sm" variant="secondary" :loading="store.activityLoading" @click="store.fetchActivity(store.accountId)">
            刷新活动
          </BaseButton>
          <BaseButton
            v-if="openTask?.available"
            size="sm"
            variant="primary"
            :disabled="claimableOpenTasks === 0"
            :loading="store.actionLoading === 'open-task'"
            @click="claimOpenTask(0)"
          >
            一键领取可领任务
          </BaseButton>
        </div>
      </div>

      <div v-if="openTask?.tasks?.length" class="grid grid-cols-1 mt-3 gap-2 sm:grid-cols-2">
        <div v-for="t in openTask.tasks" :key="t.taskId" class="flex items-center justify-between gap-2 border border-info-border rounded-xl px-3 py-2 text-xs">
          <div class="min-w-0">
            <div class="truncate text-ink font-medium">
              #{{ t.taskId }} {{ t.desc }}
            </div>
            <div class="text-ink-3">
              进度 {{ t.currentValue }}/{{ t.targetValue }} · 第 {{ t.dayGroup }} 天 · {{ stateLabel(t.state) }}
            </div>
            <div class="text-ink-2">
              奖励：{{ t.reward ? itemName(t.reward.id) : '-' }} × {{ t.reward?.count || 0 }}
            </div>
          </div>
          <BaseButton
            v-if="t.state === 2"
            size="sm"
            variant="ghost"
            :loading="store.actionLoading === 'open-task'"
            @click="claimOpenTask(t.taskId)"
          >
            领取
          </BaseButton>
        </div>
      </div>
    </section>

    <section v-else-if="kind === 'boom-order'" class="farm-card rounded-2xl p-4">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div class="flex flex-wrap items-center gap-1.5 text-sm text-ink font-semibold">
            <span>爆单计划</span>
            <BaseBadge v-if="boomOrder?.available" tone="success">
              积分 {{ boomOrder.points }} · 免费轨 Lv.{{ boomFreeTrack?.level ?? 0 }} · 可领 {{ claimableBoomTiers }}
            </BaseBadge>
            <BaseBadge v-else tone="neutral">
              未开放/不可见
            </BaseBadge>
          </div>
          <p class="mt-1 text-xs text-ink-3">
            按累计积分解锁免费轨档位奖励；未解锁的进阶轨不会自动领取。
          </p>
        </div>
        <div class="flex flex-wrap gap-2">
          <BaseButton size="sm" variant="secondary" :loading="store.activityLoading" @click="store.fetchActivity(store.accountId)">
            刷新活动
          </BaseButton>
          <BaseButton
            v-if="boomOrder?.available"
            size="sm"
            variant="primary"
            :disabled="claimableBoomTiers === 0"
            :loading="store.actionLoading === 'boom-tier'"
            @click="claimBoomTiers"
          >
            领取免费轨奖励
          </BaseButton>
        </div>
      </div>

      <div v-if="boomFreeTrack" class="mt-3 overflow-x-auto">
        <table class="w-full text-left text-xs">
          <thead class="text-ink-3">
            <tr>
              <th class="py-1 pr-2">
                档位
              </th>
              <th class="py-1 pr-2">
                目标积分
              </th>
              <th class="py-1 pr-2">
                状态
              </th>
              <th class="py-1 pr-2">
                免费奖励
              </th>
              <th class="py-1 pr-2">
                进阶奖励
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="tier in boomFreeTrack.tiers" :key="tier.tierId" class="border-t border-info-border">
              <td class="py-1.5 pr-2">
                {{ tier.tierId }}
              </td>
              <td class="py-1.5 pr-2 tabular-nums">
                {{ tier.targetValue }}
              </td>
              <td class="py-1.5 pr-2">
                {{ stateLabel(tier.state) }}
              </td>
              <td class="py-1.5 pr-2">
                {{ (tier.rewards || []).map((r: any) => `${itemName(r.id)}×${r.count}`).join('、') || '-' }}
              </td>
              <td class="py-1.5 pr-2">
                {{ (boomPaidTrack?.tiers?.find((x: any) => x.tierId === tier.tierId)?.rewards || []).map((r: any) => `${itemName(r.id)}×${r.count}`).join('、') || '-' }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section v-else class="farm-card rounded-2xl p-4">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex flex-wrap items-center gap-1.5 text-sm text-ink font-semibold">
          <span>餐厅相聚</span>
          <BaseBadge v-if="reunion?.available" tone="info">
            档位 {{ reunion.tiers?.length || 0 }} · 身份礼包 {{ reunion.groupGifts?.length || 0 }}
          </BaseBadge>
          <BaseBadge v-else tone="neutral">
            未开放/不可见
          </BaseBadge>
        </div>
        <BaseButton size="sm" variant="secondary" :loading="store.activityLoading" @click="store.fetchActivity(store.accountId)">
          刷新活动
        </BaseButton>
      </div>
      <p class="mt-1 text-xs text-ink-3">
        已邀请 {{ reunion?.invited ?? '—' }} 人。请在官方客户端确认领取状态。
      </p>
      <details v-if="reunion?.tiers?.length" class="mt-3 text-xs text-ink-2">
        <summary class="cursor-pointer">
          查看各档邀请条件和奖励
        </summary>
        <ul class="mt-2 space-y-1">
          <li v-for="tier in reunion.tiers" :key="tier.tierId">
            档位 {{ tier.tierId }} · {{ tier.threshold > 0 ? `邀请 ${tier.threshold} 人` : '条件未提供' }}
            · {{ tier.reward?.id && tier.reward.count > 0 ? `${itemName(tier.reward.id)} × ${tier.reward.count}` : '奖励详情未提供' }}
          </li>
        </ul>
      </details>
      <p v-if="reunion?.groupGifts?.length" class="mt-2 text-xs text-ink-2">
        身份礼包：{{ reunion.groupGifts.map((g: any) => `组${g.groupId}→${itemName(g.reward?.id || 0)}×${g.reward?.count || 0}（${Math.round((g.durationSec || 0) / 86400)}天）`).join('；') }}
      </p>
    </section>
  </div>
</template>
