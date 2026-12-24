<script setup lang="ts">
import type { YshfFriendShop } from '@/stores/yishuhuanfu'
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import ConfirmModal from '@/components/ConfirmModal.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import { useAccountStore } from '@/stores/account'
import { useToastStore } from '@/stores/toast'
import { useYishuHuanfuStore } from '@/stores/yishuhuanfu'

const emit = defineEmits<{ back: [] }>()

const accountStore = useAccountStore()
const toast = useToastStore()
const store = useYishuHuanfuStore()
const accountId = computed(() => String(accountStore.currentAccount?.id ?? ''))
const activity = computed(() => store.state)

type TabKey = 'shop' | 'store' | 'compare'
const tab = ref<TabKey>('shop')
const tabs: { key: TabKey, label: string }[] = [
  { key: 'shop', label: '红薯小铺' },
  { key: 'store', label: '兑换商店' },
  { key: 'compare', label: '好友比价' },
]

const sellCount = ref('')
const targetGid = ref('')
const manualGid = ref('')
const manualQuote = ref<YshfFriendShop | null>(null)
const manualNote = ref('')
const queryingQuote = ref(false)
// 每个兑换档位独立维护自己的数量，默认 1 份，互不串改。
const exchangeCounts = reactive<Record<number, string>>({})
const sellConfirm = ref<{ count: number | null, message: string } | null>(null)
const exchangeConfirm = ref<{ index: number, name: string, count: number, message: string } | null>(null)
// 好友铺子的分享标识补录：2026-11-28 起 cmd 92/93 都要回传对方当天那串 UUID。
const shareKeyGid = ref('')
const shareKeyText = ref('')
const importingKey = ref(false)
const busy = computed(() => !!store.pending || store.loading || store.loadingCatalog || store.loadingRecords || store.loadingFriends)
const sweetPotatoCount = computed(() => store.sweetPotatoCount)
const luckCoin = computed(() => store.luckCoinBalance)
const price = computed(() => activity.value?.shop.estimatedPrice || activity.value?.shop.price || '0')
const bonus = computed(() => activity.value?.shop.bonus || '0')
const catalog = computed(() => store.catalog)
const canSell = computed(() => !busy.value && !store.needsRefresh && !!activity.value?.actions.sell.enabled && sweetPotatoCount.value > 0)
const canExchange = computed(() => !busy.value && !store.needsRefresh && !!activity.value?.actions.exchange.enabled && catalog.value.length > 0)
const friendOptions = computed(() => {
  const options = [
    { label: '卖给自己的铺子', value: '' },
    ...store.friendShops
      // 缺今日标识的铺子卖不进去（服务端必拒），不放进下拉里免得点完报错。
      .filter((shop: YshfFriendShop) => !shop.own
        && shop.shareKeyKnown !== false
        && shop.canSell !== false
        && Number(shop.quota) > 0)
      .map((shop: YshfFriendShop) => ({
        label: `${shop.name || `铺子 ${shop.gid}`} · 单价 ${shop.totalPrice}`,
        value: shop.gid,
      })),
  ]
  const selected = targetGid.value.trim()
  if (selected && !options.some(option => option.value === selected))
    options.push({ label: `${currentTargetLabel.value} · 手填目标`, value: selected })
  return options
})
const currentTargetLabel = computed(() => {
  const gid = targetGid.value.trim()
  if (!gid)
    return '自己的铺子'
  const shop = store.friendShops.find(s => s.gid === gid)
    || (manualQuote.value?.gid === gid ? manualQuote.value : null)
  return shop?.name ? `${shop.name}（GID ${gid}）` : `GID ${gid}`
})
const manualTargetMismatch = computed(() => {
  const queried = manualQuote.value?.gid || ''
  return !!queried && manualGid.value.trim() === queried && queried !== targetGid.value.trim()
})
const luckCoinBig = computed(() => toBig(activity.value?.luckCoin.balance))

function num(value: unknown) {
  const n = Number(value || 0)
  return Number.isFinite(n) ? n : 0
}
function fmt(value: string | number | null | undefined) {
  const n = num(value)
  return n.toLocaleString('zh-CN')
}
function toBig(value: unknown): bigint {
  const s = String(value ?? '').trim()
  return /^\d+$/.test(s) ? BigInt(s) : 0n
}
function fmtBig(value: bigint) {
  return value.toLocaleString('zh-CN')
}
function guardBusy() {
  if (busy.value) {
    toast.info('数据刷新中，请稍后再试')
    return true
  }
  return false
}
function exchangeCountOf(index: number) {
  return exchangeCounts[index] ?? '1'
}
function updateExchangeCount(index: number, value: string | number | null | undefined) {
  exchangeCounts[index] = value === undefined || value === null ? '' : String(value)
}
function entryCount(index: number): number | null {
  const raw = String(exchangeCountOf(index)).trim()
  const n = Number(raw)
  return raw !== '' && Number.isInteger(n) && n > 0 ? n : null
}
function entryTotal(entry: { index: number, price: string }): bigint {
  return toBig(entry.price) * BigInt(entryCount(entry.index) || 0)
}
function entryShortage(entry: { index: number, price: string }): string {
  const short = entryTotal(entry) - luckCoinBig.value
  return short > 0n ? fmtBig(short) : ''
}
function entryCanBuy(entry: { index: number, price: string, exchangeable: boolean }) {
  const count = entryCount(entry.index)
  return !busy.value && !store.needsRefresh && canExchange.value && entry.exchangeable
    && count !== null && activity.value?.luckCoin.balanceKnown !== false
    && entryTotal(entry) <= luckCoinBig.value
}
function time(value: number | null) {
  return value ? new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : '—'
}
function quotaPercent() {
  const used = num(activity.value?.shop.quotaUsed)
  const cap = num(activity.value?.shop.quotaCap)
  return cap > 0 ? Math.min(100, Math.max(0, used / cap * 100)) : 0
}
function recordTime(value: string) {
  const seconds = num(value)
  return seconds ? new Date(seconds * 1000).toLocaleString('zh-CN', { hour12: false }) : '—'
}

async function refresh() {
  if (guardBusy())
    return
  if (!accountId.value)
    return
  const ok = await store.load(accountId.value, true)
  if (!ok)
    toast.error(store.error || '刷新失败')
}
async function claimSeed() {
  if (guardBusy())
    return
  const ok = await store.operate('seed/claim', {}, accountId.value)
  toast[ok ? 'success' : 'error'](ok ? '红薯种子已领取' : (store.error || '领取失败'))
}
async function share() {
  if (guardBusy())
    return
  const ok = await store.operate('share', {}, accountId.value)
  toast[ok ? 'success' : 'error'](ok ? '铺子分享完成' : (store.error || '分享失败'))
}
function sell() {
  if (guardBusy())
    return
  if (store.needsRefresh) {
    toast.warning('请先刷新核对最新余额与额度')
    return
  }
  if (!canSell.value)
    return
  // v-model 绑在 type=number 的输入框上时值可能是 number，直接 .trim() 会抛
  // “trim is not a function”，所以先转字符串再判空。
  const countText = String(sellCount.value ?? '').trim()
  const count = countText === '' ? null : Number(countText)
  if (count !== null && (!Number.isInteger(count) || count <= 0)) {
    toast.error('出售数量必须是正整数')
    return
  }
  const target = currentTargetLabel.value
  const message = count === null
    ? `未填写数量将卖出背包全部蜜薯（当前约 ${sweetPotatoCount.value} 个）给【${target}】，确定全部出售？`
    : `将出售 ${count} 个蜜薯给【${target}】，确定出售？`
  sellConfirm.value = { count, message }
}
async function confirmSell() {
  if (!sellConfirm.value || guardBusy() || store.needsRefresh)
    return
  const count = sellConfirm.value.count
  const payload: Record<string, unknown> = {}
  if (targetGid.value)
    payload.friendGid = targetGid.value
  if (count !== null)
    payload.count = count
  const ok = await store.operate('sell', payload, accountId.value)
  toast[ok ? 'success' : 'error'](ok ? '蜜薯已出售' : (store.error || '出售失败'))
  if (ok) {
    sellConfirm.value = null
    sellCount.value = ''
    if (/^\d+$/.test(manualGid.value.trim()))
      void queryManualQuote()
  }
}
function exchange(index: number) {
  if (guardBusy())
    return
  if (store.needsRefresh) {
    toast.warning('请先刷新核对最新余额与额度')
    return
  }
  const entry = catalog.value.find(item => item.index === index)
  if (!canExchange.value || !entry)
    return
  const count = entryCount(index)
  if (count === null) {
    toast.error('兑换数量必须是正整数')
    return
  }
  const total = entryTotal(entry)
  if (total > luckCoinBig.value) {
    toast.error(`福气币不足，还差 ${fmtBig(total - luckCoinBig.value)}`)
    return
  }
  const name = entry.name || `第 ${entry.index} 档`
  exchangeConfirm.value = {
    index,
    name,
    count,
    message: `确定用 ${fmtBig(total)} 福气币兑换「${name}」× ${count} 份吗？`,
  }
}
async function confirmExchange() {
  if (!exchangeConfirm.value || guardBusy() || store.needsRefresh)
    return
  const { index, count } = exchangeConfirm.value
  const ok = await store.operate('exchange', { index, count }, accountId.value)
  toast[ok ? 'success' : 'error'](ok ? '兑换成功' : (store.error || '兑换失败'))
  if (ok) {
    exchangeConfirm.value = null
    // 兑换会消耗本档剩余次数（limit − 已兑），目录是独立命令，必须重新拉一次
    // 才能把「限购 15/28」改成「限购 12/28」，否则界面一直显示旧额度。
    void store.loadCatalog(accountId.value)
  }
}
/** 补录好友铺子的分享标识：接受整条分享链接、卡片文本、32 位十六进制或 UUID。 */
async function importKey() {
  if (guardBusy() || importingKey.value)
    return
  const gid = shareKeyGid.value.trim()
  const raw = String(shareKeyText.value ?? '').trim()
  if (!/^\d+$/.test(gid)) {
    toast.error('先填铺子主人的 GID')
    return
  }
  if (!raw) {
    toast.error('把对方分享的链接或标识贴进来')
    return
  }
  importingKey.value = true
  try {
    const ok = await store.importShareKey(accountId.value, gid, raw)
    if (ok) {
      toast.success('分享标识已记录，这家铺子可以比价和出售了')
      shareKeyGid.value = ''
      shareKeyText.value = ''
    }
    else {
      toast.error(store.error || '导入分享标识失败')
    }
  }
  finally {
    importingKey.value = false
  }
}
async function forgetKey(gid: string) {
  if (guardBusy())
    return
  if (!window.confirm(`把 ${gid} 移出比价列表？对方下次分享会自动回来。`))
    return
  const ok = await store.forgetShareKey(accountId.value, gid)
  toast[ok ? 'success' : 'error'](ok ? '已移出比价列表' : (store.error || '移出失败'))
}
async function claimCommission() {
  if (guardBusy())
    return
  const ok = await store.operate('commission/claim', {}, accountId.value)
  toast[ok ? 'success' : 'error'](ok ? '提成已领取' : (store.error || '领取失败'))
}
/** 仅查行情，不修改当前出售目标。 */
async function queryManualQuote() {
  if (guardBusy())
    return
  const gid = manualGid.value.trim()
  manualQuote.value = null
  manualNote.value = ''
  if (!/^\d+$/.test(gid)) {
    toast.error('请填写有效的铺子主人 GID')
    return
  }
  if (!accountId.value || queryingQuote.value)
    return
  queryingQuote.value = true
  try {
    const quote = await store.queryShopQuote(accountId.value, gid)
    if (!quote || manualGid.value.trim() !== gid) {
      manualNote.value = '查不到这个铺子的行情，请确认 GID'
      return
    }
    manualQuote.value = quote
    manualNote.value = `可收 ${quote.unlimited ? '不限' : fmt(quote.quota)}，单价 ${fmt(quote.totalPrice)}`
  }
  finally { queryingQuote.value = false }
}
function applyManualTarget() {
  if (guardBusy())
    return
  const gid = manualQuote.value?.gid || manualGid.value.trim()
  if (!/^\d+$/.test(gid))
    return
  targetGid.value = gid
}
async function setTargetAndQuery() {
  if (guardBusy())
    return
  const gid = manualGid.value.trim()
  if (!/^\d+$/.test(gid)) {
    toast.error('请填写有效的铺子主人 GID')
    return
  }
  targetGid.value = gid
  await queryManualQuote()
}

async function scan(force = false) {
  if (guardBusy())
    return
  if (!accountId.value)
    return
  const ok = await store.scanFriendShops(accountId.value, force)
  if (!ok)
    toast.error(store.notes.friends || '好友比价失败')
}

watch(accountId, (id) => {
  manualQuote.value = null
  manualNote.value = ''
  manualGid.value = ''
  targetGid.value = ''
  sellConfirm.value = null
  exchangeConfirm.value = null
  for (const key of Object.keys(exchangeCounts))
    delete exchangeCounts[Number(key)]
  if (id) {
    void store.load(id)
  }
  else {
    store.clear()
  }
}, { immediate: true })

let timer: ReturnType<typeof setInterval> | null = null
function visibilityChanged() {
  if (document.visibilityState === 'visible' && accountId.value && activity.value?.active !== false)
    void store.load(accountId.value)
}
onMounted(() => {
  document.addEventListener('visibilitychange', visibilityChanged)
  timer = setInterval(() => {
    visibilityChanged()
  }, 60_000)
})
onUnmounted(() => {
  document.removeEventListener('visibilitychange', visibilityChanged)
  if (timer)
    clearInterval(timer)
})
</script>

<template>
  <section class="space-y-4">
    <div class="relative isolate overflow-hidden rounded-xl bg-[#4d2b1f] p-4 text-white shadow-1 sm:p-6">
      <img
        src="/activity/yishuhuanfu/stall.png"
        alt=""
        class="pointer-events-none absolute right-0 top-0 h-full w-2/3 object-cover object-top -z-20"
      >
      <div class="pointer-events-none absolute inset-0 from-[#3f271d] via-[#3f271d]/90 to-[#3f271d]/55 bg-gradient-to-r -z-10" />
      <div class="flex items-start justify-between gap-4">
        <div class="min-w-0 flex flex-1 items-center gap-3">
          <button class="shrink-0 rounded-lg bg-white/20 px-3 py-2 text-sm transition hover:bg-white/30" @click="emit('back')">
            <span class="i-carbon-arrow-left" />返回
          </button>
          <div class="min-w-0">
            <p class="text-sm text-white/75">
              QQ 农场限时活动
            </p>
            <h1 class="mt-1">
              <img
                src="/activity/yishuhuanfu/title.png"
                :alt="activity?.name || '以薯换福'"
                width="456"
                height="153"
                class="h-auto max-w-full w-44 sm:w-56"
              >
            </h1>
            <p class="mt-1 text-xs text-white/80 sm:text-sm">
              {{ time(activity?.startTime ?? null) }} — {{ time(activity?.endTime ?? null) }}
            </p>
          </div>
        </div>
        <BaseButton variant="secondary" size="sm" class="shrink-0" :disabled="busy" :loading="store.loading" @click="refresh">
          刷新
        </BaseButton>
      </div>
      <div class="grid grid-cols-2 mt-6 gap-3 text-center sm:grid-cols-4">
        <div class="rounded-lg bg-[#2e1b14]/65 p-3">
          <div class="text-xs text-white/70">
            今日收购价
          </div>
          <div class="mt-1 text-xl font-semibold">
            {{ fmt(price) }}
          </div>
          <div class="text-xs text-white/70">
            基础 {{ fmt(activity?.shop.price) }} + 暴击 {{ fmt(bonus) }}
          </div>
        </div>
        <div class="rounded-lg bg-[#2e1b14]/65 p-3">
          <div class="text-xs text-white/70">
            福气币
          </div>
          <div class="mt-1 text-xl font-semibold">
            {{ activity?.luckCoin.balanceKnown ? fmt(luckCoin) : '—' }}
          </div>
          <div v-if="activity?.balanceError" class="text-xs text-danger" :title="activity.balanceError">
            读取失败
          </div>
        </div>
        <div class="rounded-lg bg-[#2e1b14]/65 p-3">
          <div class="text-xs text-white/70">
            背包蜜薯
          </div>
          <div class="mt-1 text-xl font-semibold">
            {{ activity?.sweetPotato.balanceKnown ? fmt(sweetPotatoCount) : '—' }}
          </div>
          <div v-if="!activity?.actions.sell.enabled" class="text-xs text-white/70">
            暂不可出售
          </div>
        </div>
        <div class="rounded-lg bg-[#2e1b14]/65 p-3">
          <div class="text-xs text-white/70">
            可领提成
          </div>
          <div class="mt-1 text-xl font-semibold">
            {{ fmt(activity?.commission.pending) }}
          </div>
          <BaseButton v-if="activity?.commission.claimable" variant="secondary" size="sm" class="mt-1" :disabled="busy" :loading="store.pending === 'commission/claim'" @click="claimCommission">
            领取
          </BaseButton>
        </div>
      </div>
    </div>

    <div v-if="accountId && store.needsRefresh" class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning bg-warning-soft p-4 text-sm font-semibold text-warning shadow-1" role="alert">
      <span>上一次操作结果未确认，为避免重复扣币/重复出售，请先刷新核对最新余额与额度</span>
      <BaseButton variant="primary" size="sm" :disabled="busy" :loading="store.loading" @click="refresh">
        立即刷新核对
      </BaseButton>
    </div>
    <div v-if="!accountId" class="rounded-xl bg-surface1 p-10 text-center text-sm text-ink-3 shadow-1">
      请先选择账号，再查看活动数据。
    </div>
    <div v-else-if="store.loading && !activity" class="rounded-xl bg-surface1 p-10 text-center text-sm text-ink-3 shadow-1">
      正在读取活动状态…
    </div>
    <div v-else-if="store.error && !activity && !store.needsRefresh" class="rounded-xl bg-surface1 p-10 text-center text-sm text-danger shadow-1">
      {{ store.error }}
      <div class="mt-3">
        <BaseButton variant="secondary" size="sm" :disabled="busy" @click="refresh">重试</BaseButton>
      </div>
    </div>
    <template v-else-if="activity">
      <div v-if="activity.balanceStale" class="rounded-lg bg-warning-soft p-3 text-xs text-warning">
        背包余额暂时读不到，展示的是上次成功读取的数值，请勿据此重复提交。
      </div>

      <div class="flex gap-2 rounded-xl bg-surface1 p-1.5 shadow-1">
        <button
          v-for="item in tabs" :key="item.key"
          class="flex-1 rounded-lg px-3 py-2 text-sm transition"
          :class="tab === item.key ? 'bg-[var(--theme-primary)] text-white' : 'text-ink-2 hover:bg-surface2 '"
          @click="tab = item.key"
        >
          {{ item.label }}
        </button>
      </div>

      <!-- 红薯小铺 -->
      <div v-if="tab === 'shop'" class="space-y-4">
        <section class="rounded-xl bg-surface1 p-5 shadow-1">
          <h2 class="text-base font-semibold">
            今日小铺
          </h2>
          <div class="grid mt-4 gap-4 sm:grid-cols-2">
            <div class="border border-line rounded-lg p-4">
              <p class="text-xs text-ink-3">
                今日蜜薯收购价
              </p>
              <p class="mt-1 text-2xl text-warning font-semibold">
                {{ fmt(price) }}
              </p>
              <p class="mt-1 text-xs text-ink-3">
                基础 {{ fmt(activity.shop.price) }} + 分享暴击 {{ fmt(bonus) }}
              </p>
            </div>
            <div class="border border-line rounded-lg p-4">
              <p class="text-xs text-ink-3">
                小铺今日接收额度
              </p>
              <div class="mt-2 h-3 overflow-hidden rounded-full bg-warning-soft">
                <div class="h-full rounded-full bg-warning-soft0" :style="{ width: `${quotaPercent()}%` }" />
              </div>
              <p class="mt-2 text-xs text-ink-3">
                已收 {{ fmt(activity.shop.quotaUsed) }} / {{ fmt(activity.shop.quotaCap) }}
                <span v-if="activity.shop.quota !== null"> · 还可收 {{ fmt(activity.shop.quota) }}</span>
              </p>
            </div>
          </div>
          <div class="mt-4 flex flex-wrap gap-2">
            <BaseButton variant="primary" size="sm" :disabled="busy || activity.daily.seedClaimed || !activity.actions.claimSeed.enabled" :loading="store.pending === 'seed/claim'" @click="claimSeed">
              <template v-if="activity.seed.image" #icon>
                <img :src="activity.seed.image" alt="" class="h-4 w-4 object-contain">
              </template>
              {{ activity.daily.seedClaimed ? '今日种子已领' : '领取红薯种子' }}
            </BaseButton>
            <BaseButton
              variant="secondary" size="sm"
              :disabled="busy || !activity.actions.share.enabled"
              :loading="store.pending === 'share'"
              @click="share"
            >
              {{ !activity.daily.shared ? '分享铺子拿暴击'
                : (activity.daily.shareKeySaved ? '今日已分享' : '补回分享标识') }}
            </BaseButton>
          </div>
          <p class="mt-3 text-xs text-[var(--ui-muted)]">
            <template v-if="!activity.daily.shareKeySaved">
              今天还没有落盘的分享标识：别人点你的分享卡片才能把薯卖进你的铺子，点「分享铺子」补一条即可（当天标识固定，不会重复领奖励）。
            </template>
            <template v-else>
              今天的分享标识已记录，好友卖薯时要用它；对方重新分享一次，旧标识会作废。
            </template>
          </p>
        </section>

        <section class="rounded-xl bg-surface1 p-5 shadow-1">
          <h2 class="text-base font-semibold">
            出售蜜薯
          </h2>
          <p class="mt-1 text-xs text-ink-3">
            不填数量将卖出背包全部（出售前会再次确认）；卖给好友会占用对方今日额度，自家铺子不限额。
          </p>
          <div class="mt-3 rounded-lg bg-warning-soft px-4 py-3 text-sm text-ink-2">
            当前出售给：<strong class="ml-1 text-lg text-warning font-semibold">{{ currentTargetLabel }}</strong>
            <span v-if="targetGid" class="ml-2 text-xs text-ink-3">（GID {{ targetGid }}）</span>
          </div>
          <div class="grid mt-4 gap-3 sm:grid-cols-3">
            <BaseSelect v-model="targetGid" label="收购铺子（出售目标）" :options="friendOptions" placeholder="卖给自己的铺子" :disabled="busy" />
            <BaseInput v-model="sellCount" label="出售数量" placeholder="留空为全部" type="number" min="1" :disabled="busy || store.needsRefresh" />
            <div class="flex items-end">
              <BaseButton variant="primary" :disabled="!canSell || busy || store.needsRefresh" :loading="store.pending === 'sell'" block @click="sell">
                卖出蜜薯
              </BaseButton>
            </div>
          </div>
          <div class="mt-4 flex flex-wrap items-end gap-2 border-t border-line pt-4">
            <BaseInput v-model="manualGid" label="手动查询 GID（与上方出售目标相互独立）" placeholder="填铺子主人 QQ 号" type="number" class="min-w-48 flex-1" :disabled="busy" />
            <BaseButton variant="primary" size="sm" :disabled="busy || queryingQuote" :loading="queryingQuote" @click="setTargetAndQuery">
              设为目标并查价
            </BaseButton>
            <BaseButton variant="secondary" size="sm" :disabled="busy || queryingQuote" :loading="queryingQuote" @click="queryManualQuote()">
              仅查行情
            </BaseButton>
          </div>
          <p class="mt-2 text-xs text-ink-3">
            「设为目标并查价」会直接把上方出售对象改为该 GID；「仅查行情」只查价、不改变出售目标。
          </p>
          <p v-if="manualNote" class="mt-2 text-xs text-ink-3">
            {{ manualNote }}
          </p>
          <div v-if="manualQuote" class="mt-3 flex flex-wrap items-center gap-3 rounded-lg border border-line p-3">
            <span class="text-sm font-medium">
              已查到：{{ manualQuote.name || `铺子 ${manualQuote.gid}` }}（GID {{ manualQuote.gid }}）
            </span>
            <BaseButton v-if="manualQuote.gid !== targetGid" variant="secondary" size="sm" :disabled="busy" @click="applyManualTarget">
              将出售目标设为该铺子
            </BaseButton>
            <span v-else class="text-xs text-success">已设为当前出售目标</span>
          </div>
          <div v-if="manualTargetMismatch" class="mt-2 flex flex-wrap items-center gap-2 text-xs text-warning" role="status">
            <span>你刚查询的是 GID {{ manualGid }}，当前出售目标仍是 {{ targetGid || '自家铺子' }}</span>
            <BaseButton variant="secondary" size="sm" :disabled="busy" @click="applyManualTarget">
              改为刚查询的铺子
            </BaseButton>
          </div>
          <p v-if="activity.actions.sell.reason" class="mt-2 text-xs text-ink-3">
            {{ activity.actions.sell.reason }}
          </p>
        </section>

        <section class="rounded-xl bg-surface1 p-5 shadow-1">
          <div class="flex items-center justify-between">
            <h2 class="text-base font-semibold">
              小铺收购记录
            </h2>
            <BaseButton variant="text" size="sm" :disabled="busy" :loading="store.loadingRecords" @click="store.loadRecords(accountId, true)">
              刷新记录
            </BaseButton>
          </div>
          <div v-if="!store.recordsList.length" class="mt-4 rounded-lg bg-surface2 p-6 text-center text-sm text-ink-3">
            暂无收购记录，好友把蜜薯卖进你的铺子后会产生提成。
          </div>
          <div v-else class="mt-4 overflow-x-auto">
            <table class="w-full text-left text-sm">
              <thead class="text-xs text-ink-3">
                <tr>
                  <th class="py-2">
                    时间
                  </th><th>好友</th><th>数量</th><th>成交额</th><th>我的提成</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(row, index) in store.recordsList" :key="`${row.timestamp}-${row.gid}-${index}`" class="border-t border-line">
                  <td class="py-2 text-xs">
                    {{ recordTime(row.timestamp) }}
                  </td>
                  <td>{{ row.name || `GID ${row.gid}` }}</td>
                  <td>{{ fmt(row.count) }}</td>
                  <td>{{ fmt(row.total) }}</td>
                  <td class="text-warning font-medium">
                    +{{ fmt(row.commission) }}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <p v-if="store.notes.records" class="mt-2 text-xs text-ink-3">
            {{ store.notes.records }}
          </p>
        </section>
      </div>

      <!-- 兑换商店 -->
      <section v-else-if="tab === 'store'" class="rounded-xl bg-surface1 p-5 shadow-1">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 class="text-base font-semibold">
              福气兑换
            </h2>
            <p class="mt-1 text-xs text-ink-3">
              当前福气币 {{ activity.luckCoin.balanceKnown ? fmt(luckCoin) : '—' }} · 每个商品可单独填写兑换份数
            </p>
          </div>
        </div>
        <div v-if="!catalog.length" class="mt-4 rounded-lg bg-surface2 p-8 text-center text-sm text-ink-3">
          {{ store.loadingCatalog ? '正在读取兑换目录…' : (store.notes.catalog || '兑换目录暂不可用') }}
        </div>
        <div v-else class="grid mt-4 gap-3 lg:grid-cols-3 sm:grid-cols-2">
          <div v-for="entry in catalog" :key="entry.index" class="flex flex-col border border-line rounded-lg p-4">
            <div class="text-sm font-medium">
              {{ entry.name || `第 ${entry.index} 档` }}
            </div>
            <div class="mt-2 text-xs text-[var(--ui-muted)]">
              单价 {{ fmt(entry.price) }} 福气币 · 限购 {{ fmt(entry.remaining) }}/{{ fmt(entry.limit) }}
            </div>
            <label class="mt-3 flex items-center justify-between gap-2 text-xs text-ink-3">
              <span>兑换份数</span>
              <BaseInput
                :model-value="exchangeCountOf(entry.index)"
                type="number" min="1" class="w-24"
                :disabled="busy || store.needsRefresh"
                @update:model-value="updateExchangeCount(entry.index, $event)"
              />
            </label>
            <p class="mt-2 text-sm font-medium">
              本次合计 {{ fmtBig(entryTotal(entry)) }} 福气币（{{ entryCount(entry.index) || 0 }} 份）
            </p>
            <div class="mt-1 flex-1 text-xs" :class="entry.exchangeable ? 'text-success ' : 'text-ink-3'">
              {{ entry.exchangeable ? '可兑换' : '暂不可兑' }}
            </div>
            <BaseButton
              variant="primary" size="sm" class="mt-3"
              :disabled="!entryCanBuy(entry)"
              :loading="store.pending === 'exchange'"
              @click="exchange(entry.index)"
            >
              兑换
            </BaseButton>
            <p v-if="entryShortage(entry)" class="mt-2 text-xs text-danger">
              福气币不足，还差 {{ entryShortage(entry) }}
            </p>
          </div>
        </div>
        <p v-if="activity.actions.exchange.reason" class="mt-3 text-xs text-ink-3">
          {{ activity.actions.exchange.reason }}
        </p>
      </section>

      <!-- 好友比价 -->
      <section v-else class="space-y-4">
        <div class="rounded-xl bg-surface1 p-5 shadow-1">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 class="text-base font-semibold">
                好友铺子比价
              </h2>
              <p class="mt-1 text-xs text-ink-3">
                按今日收购价从高到低排列，只查询不成交。
              </p>
            </div>
            <BaseButton variant="primary" size="sm" :disabled="busy" :loading="store.loadingFriends" @click="scan(true)">
              {{ store.friendScanAt ? '重新比价' : '开始比价' }}
            </BaseButton>
          </div>
          <p v-if="store.notes.friends" class="mt-2 text-xs text-[var(--ui-muted)]">
            {{ store.notes.friends }}
          </p>
          <!-- 2026-11-28 起卖薯必须回传对方当天的分享标识，服务端没有反查接口，
               面板外的好友只能把对方发来的链接/标识贴进来一次。 -->
          <div class="mt-4 border-t border-[var(--ui-border)] pt-4">
            <p class="text-xs text-[var(--ui-muted)]">
              比价只列「有今日分享标识」的铺子。好友把铺子分享给你后，把他的 GID 和链接贴在这里就能加进来。
            </p>
            <div class="grid mt-2 gap-2 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)_auto]">
              <BaseInput v-model="shareKeyGid" label="铺主 GID" placeholder="例如 1006086548" class="min-w-0" />
              <BaseInput v-model="shareKeyText" label="分享链接 / 标识" placeholder="粘贴整条链接或 32 位标识 / UUID" class="min-w-0" />
              <div class="flex items-end">
                <BaseButton variant="secondary" size="sm" :disabled="busy || importingKey" :loading="importingKey" block @click="importKey">
                  记录标识
                </BaseButton>
              </div>
            </div>
          </div>
        </div>
        <div v-if="!store.friendShops.length" class="rounded-xl bg-surface1 p-10 text-center text-sm text-ink-3 shadow-1">
          还没有好友铺子行情，点「开始比价」查询。
        </div>
        <div v-else class="grid gap-3 lg:grid-cols-3 sm:grid-cols-2">
          <div
            v-for="shop in store.friendShops" :key="shop.gid"
            class="border border-line rounded-xl bg-surface1 p-4 shadow-1"
            :class="shop.own ? 'ring-1 ring-warning ' : ''"
          >
            <div class="flex items-center justify-between">
              <div class="text-sm font-medium">
                {{ shop.name || `GID ${shop.gid}` }}
                <span v-if="shop.own" class="ml-1 text-xs text-warning">自家</span>
                <span v-else-if="shop.via === 'panel'" class="ml-1 text-xs text-accent">其它号好友</span>
              </div>
              <span class="text-xs text-ink-3">Lv.{{ fmt(shop.level) }}</span>
            </div>
            <div class="mt-3 text-2xl text-warning font-semibold">
              {{ fmt(shop.totalPrice) }}
            </div>
            <div class="mt-1 text-xs text-ink-3">
              基础 {{ fmt(shop.price) }} + 暴击 {{ fmt(shop.bonus) }}
            </div>
            <div class="mt-3 text-xs" :class="shop.canSell === false ? 'text-danger' : 'text-ink-3'">
              {{ shop.unlimited ? '还可收 不限' : shop.canSell === false ? '当前不收薯' : `还可收 ${fmt(shop.quota)} / ${fmt(shop.quotaCap)}` }}
            </div>
            <div class="mt-1 text-xs">
              <span v-if="shop.own" class="text-[var(--ui-subtle)]">自家铺子不需要分享标识</span>
              <span v-else-if="shop.shareKeyKnown === false" class="text-warning">缺今日分享标识，无法交易</span>
              <span v-else class="text-[var(--ui-muted)]">
                标识{{ shop.shareKeySource === 'manual' ? '（手填）' : '（对方分享）' }} · {{ (shop.shareKey || '').slice(0, 8) }}…
              </span>
            </div>
            <div class="mt-auto flex items-center gap-2 pt-3">
              <div class="flex-1">
                <BaseButton
                  variant="secondary" size="sm" block
                  :disabled="busy || shop.shareKeyKnown === false || shop.canSell === false || (!shop.unlimited && num(shop.quota) <= 0)"
                  @click="targetGid = shop.gid; tab = 'shop'"
                >
                  选它出售
                </BaseButton>
              </div>
              <BaseButton v-if="!shop.own" variant="text" size="sm" :disabled="busy" @click="forgetKey(shop.gid)">
                移出
              </BaseButton>
            </div>
          </div>
        </div>
      </section>

      <section v-if="activity.rules.length" class="rounded-xl bg-surface1 p-5 shadow-1">
        <h2 class="text-base font-semibold">
          活动规则
        </h2>
        <ul class="mt-3 text-xs text-ink-2 space-y-1">
          <li v-for="(rule, index) in activity.rules" :key="index">
            · {{ rule }}
          </li>
        </ul>
      </section>
    </template>

    <ConfirmModal
      :show="!!sellConfirm"
      title="确认出售蜜薯"
      :message="sellConfirm?.message"
      confirm-text="确认出售"
      type="primary"
      :loading="store.pending === 'sell'"
      @confirm="confirmSell"
      @cancel="sellConfirm = null"
    >
      <p v-if="store.error" class="mt-3 text-sm text-danger" role="alert">
        {{ store.error }}
      </p>
    </ConfirmModal>
    <ConfirmModal
      :show="!!exchangeConfirm"
      title="确认兑换"
      :message="exchangeConfirm?.message"
      confirm-text="确认兑换"
      type="primary"
      :loading="store.pending === 'exchange'"
      @confirm="confirmExchange"
      @cancel="exchangeConfirm = null"
    >
      <p v-if="store.error" class="mt-3 text-sm text-danger" role="alert">
        {{ store.error }}
      </p>
    </ConfirmModal>
  </section>
</template>
