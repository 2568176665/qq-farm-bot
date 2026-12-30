<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import ConfirmModal from '@/components/ConfirmModal.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useRestaurantStore } from '@/stores/restaurant'
import { useToastStore } from '@/stores/toast'

const props = defineProps<{ kind: 'tasks' | 'mall' }>()
const store = useRestaurantStore()
const toast = useToastStore()
const slot = ref(8)
const rows = ref<any[]>([])
const loading = ref(false)
const error = ref('')
const pending = ref<any>(null)
const busy = computed(() => loading.value || !!store.actionLoading)

watch([() => store.accountId, () => store.overview, slot], async ([account, overview, shelf], previous, onCleanup) => {
  let stale = false
  onCleanup(() => {
    stale = true
  })
  if (account !== previous[0] || shelf !== previous[2]) {
    pending.value = null
    rows.value = []
  }
  if (!account || !overview?.available)
    return
  loading.value = true
  error.value = ''
  try {
    const { data } = await api.get(`/api/restaurant/${props.kind}`, {
      headers: { 'x-account-id': account },
      params: props.kind === 'mall' ? { slot: shelf } : undefined,
      skipErrorToast: true,
    })
    if (stale)
      return
    if (!data?.ok)
      throw new Error(getApiErrorMessage(data, '读取失败'))
    rows.value = data.data
    if (pending.value) {
      const before = pending.value
      pending.value = rows.value.find(row => row.goodsId === before.goodsId && !row.reason
        && row.currency === before.currency && row.price === before.price && row.name === before.name) || null
    }
  }
  catch (err) {
    if (stale)
      return
    rows.value = []
    pending.value = null
    error.value = getApiErrorMessage(err, '读取失败，请刷新餐厅数据')
  }
  finally {
    if (!stale)
      loading.value = false
  }
}, { immediate: true })

const groups = computed(() => props.kind === 'mall'
  ? [{ label: slot.value === 8 ? '礼包商店' : '限时商店', items: rows.value }]
  : [true, false].map(daily => ({
      label: daily ? '每日任务' : '成长任务',
      items: rows.value.filter(row => row.daily === daily).sort((a, b) => Number(b.canClaim) - Number(a.canClaim)),
    })))

function rewards(items: { name: string, count: number }[]) {
  return items.map(item => `${item.name} × ${item.count}`).join('、')
}

function priceLabel(item: any) {
  return item.price ? `${item.price} ${item.currencyName}` : '免费'
}

async function submit(row: any) {
  if (!row || busy.value || !rows.value.includes(row))
    return
  const account = store.accountId
  const mall = props.kind === 'mall'
  const { slot, goodsId, currency, price } = row
  pending.value = null
  const result = mall
    ? await store.runAction(`buy-${goodsId}`, '/api/restaurant/mall/buy', { slot, goodsId, currency, price }, account)
    : await store.runAction(`claim-${row.id}`, '/api/restaurant/tasks/claim', { id: row.id }, account)
  if (result && store.accountId === account)
    toast.success(rewards(result) || (mall ? '购买成功' : '领取成功'))
}
</script>

<template>
  <div class="personal-panel">
    <div v-if="kind === 'mall'" class="flex gap-2">
      <BaseButton v-for="s in [8, 9]" :key="s" size="sm" :variant="slot === s ? 'primary' : 'secondary'" :disabled="!!store.actionLoading" @click="slot = s">
        {{ s === 8 ? '礼包商店' : '限时商店' }}
      </BaseButton>
    </div>
    <p v-if="error" role="alert" class="text-sm text-danger">
      {{ error }}
    </p>
    <p v-else-if="loading && !rows.length" class="text-sm text-ink-3">
      加载中…
    </p>
    <template v-else>
      <section v-for="group in groups" :key="group.label" class="farm-card rounded-2xl px-4 py-2">
        <h3 v-if="kind === 'tasks'" class="py-2 text-sm text-ink font-bold">
          {{ group.label }}
        </h3>
        <p v-if="!group.items.length" class="py-3 text-sm text-ink-3">
          暂无{{ group.label }}内容
        </p>
        <div v-for="row in group.items" :key="row.id || row.goodsId" class="flex flex-wrap items-center justify-between gap-2 py-3">
          <div class="min-w-0 flex-1 text-sm text-ink">
            <div>{{ row.desc || row.name || (kind === 'tasks' ? `任务 ${row.id}` : `商品 ${row.goodsId}`) }}</div>
            <p v-if="row.rewards.length" class="mt-1 text-xs text-ink-3">
              {{ rewards(row.rewards) }}
            </p>
            <p v-if="kind === 'tasks'" class="mt-1 text-xs text-ink-2">
              进度 {{ row.progress }} / {{ row.target }}
            </p>
            <p v-else-if="row.remaining !== null" class="mt-1 text-xs text-ink-2">
              限购剩余 {{ row.remaining }} 件
            </p>
          </div>
          <template v-if="kind === 'tasks'">
            <BaseButton v-if="row.canClaim" size="sm" :disabled="busy" @click="submit(row)">
              领取
            </BaseButton>
            <span v-else class="text-xs text-ink-3">{{ row.claimed ? '已领取' : row.unlocked ? '进行中' : '未解锁' }}</span>
          </template>
          <span v-else-if="row.reason" class="text-xs text-ink-3">{{ row.reason }}</span>
          <BaseButton v-else size="sm" :disabled="busy" @click="pending = row">
            {{ priceLabel(row) }} · 购买
          </BaseButton>
        </div>
      </section>
    </template>
    <ConfirmModal
      v-if="pending" :show="true" title="确认购买"
      :message="`购买 1 件「${pending.name || pending.goodsId}」，价格为${priceLabel(pending)}。确定继续吗？`"
      :loading="busy" @confirm="submit(pending)" @cancel="pending = null"
    />
  </div>
</template>
