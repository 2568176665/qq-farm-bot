<script setup lang="ts">
import type { RareShopSlotDto } from '@/stores/commerce'
import { NButton } from 'naive-ui/es/button'
import { NCard } from 'naive-ui/es/card'
import { NModal } from 'naive-ui/es/modal'
import { storeToRefs } from 'pinia'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import CommerceItemImage from '@/components/commerce/CommerceItemImage.vue'
import CommerceShopBar from '@/components/commerce/CommerceShopBar.vue'
import ConfirmModal from '@/components/ConfirmModal.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { useAccountStore } from '@/stores/account'
import { useCommerceStore } from '@/stores/commerce'
import { useToastStore } from '@/stores/toast'
import { purchaseMaxCount } from '@/utils/purchase-count'

const accountStore = useAccountStore()
const commerceStore = useCommerceStore()
const toast = useToastStore()
const { currentAccountId } = storeToRefs(accountStore)
const { rare, rareLoading, rareRefreshing, rarePurchasingIndex, error, actionError, notice } = storeToRefs(commerceStore)

const selected = ref<RareShopSlotDto | null>(null)
const countInput = ref('1')
const showAdRefreshConfirm = ref(false)
const loadedAt = ref(Date.now())
const tick = ref(Date.now())
let ticker: ReturnType<typeof setInterval> | null = null

function soldOut(slot: RareShopSlotDto) {
  return slot.remaining <= 0
}

/** 整格总价：单颗单价 × 剩余颗数，和游戏内卡面显示一致。 */
function slotTotal(slot: RareShopSlotDto) {
  const unit = Number(slot.price?.count) || 0
  const amount = slot.remaining > 0 ? slot.remaining : 1
  return unit * amount
}

const currencies = computed(() => (rare.value?.currencies || []).map(currency => ({
  id: currency.id,
  name: currency.name,
  image: currency.image,
  amount: currency.balanceKnown ? currency.count : null,
})))

// 轮换时间是服务端下发的绝对时间戳（rotation.next_refresh_time，秒），
// 换算成毫秒后直接用；本地只负责把它显示成本地时钟的日期。
const refreshAt = computed(() => Math.max(0, Number(rare.value?.nextRefreshTime) || 0))
// 用回包里的 serverTime 校正本地时钟偏差，避免本机时间不准导致倒计时错位。
const clockSkew = computed(() => {
  const server = Number(rare.value?.serverTime) || 0
  return server > 0 ? server - loadedAt.value : 0
})
const now = computed(() => tick.value + clockSkew.value)
const remainingMs = computed(() => Math.max(0, refreshAt.value - now.value))
// 服务端常不下发 ad_remaining（protobuf 默认 0），不能用它判断次数是否用完。
// ad_unit_id > 0 才说明账号开放了广告刷新；具体次数交给服务端在点击时判定并回错误。
const adSupported = computed(() => rare.value?.adSupported === true)

function formatClock(ms: number) {
  const date = new Date(ms)
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  const today = new Date(now.value)
  if (date.toDateString() === today.toDateString())
    return `今天 ${hh}:${mm}`
  if (date.getFullYear() === today.getFullYear())
    return `${date.getMonth() + 1}月${date.getDate()}日 ${hh}:${mm}`
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${hh}:${mm}`
}

/** 倒计时文案：服务端只给绝对时间，所以直接显示「几月几日 几点轮换」，剩余时长作补充。 */
const status = computed(() => {
  if (!rare.value)
    return ''
  if (refreshAt.value <= 0)
    return '稀有货架 · 等待轮换'
  if (remainingMs.value <= 0)
    return `${formatClock(refreshAt.value)} 应已轮换 · 重新读取`
  const totalMinutes = Math.floor(remainingMs.value / 60000)
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  const left = hours >= 48
    ? `剩 ${Math.floor(hours / 24)} 天`
    : hours > 0 ? `剩 ${hours} 小时 ${minutes} 分` : `剩 ${minutes} 分`
  return `${formatClock(refreshAt.value)} 轮换（${left}）`
})

const purchasePending = computed(() => rarePurchasingIndex.value !== null)
const maxCount = computed(() => {
  const slot = selected.value
  if (!slot)
    return 0
  // 上限取剩余库存、余额可负担数与硬上限的较小值；余额未知时不开放提交。
  return purchaseMaxCount({
    limitRemaining: slot.remaining,
    cap: 999,
    costs: slot.price.count > 0 ? [{ id: slot.price.id, count: slot.price.count, balance: slot.price.balance }] : [],
  })
})
const numericInput = computed(() => {
  const value = countInput.value.trim()
  if (!/^\d+$/.test(value))
    return null
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null
})
const countPreview = computed(() => maxCount.value < 1 ? 0 : Math.max(1, Math.min(maxCount.value, numericInput.value ?? 1)))
const purchaseInputError = computed(() => {
  const slot = selected.value
  if (!slot)
    return ''
  if (slot.price.count > 0 && slot.price.balance == null)
    return '货币余额未确认，请刷新稀有商店后再试'
  if (maxCount.value < 1)
    return '该商品已达限购或剩余可购买数量为 0'
  if (numericInput.value === null || numericInput.value > maxCount.value)
    return `请输入 1～${maxCount.value} 之间的整数数量`
  return ''
})
const totalCostPreview = computed(() => (selected.value?.price.count || 0) * (numericInput.value ?? 1))

function load() {
  commerceStore.fetchRare(String(currentAccountId.value || ''))
}

function canBuy(slot: RareShopSlotDto) {
  return slot.available && slot.affordable === true && !soldOut(slot) && rarePurchasingIndex.value === null
}
function choose(slot: RareShopSlotDto) {
  if (!canBuy(slot))
    return
  commerceStore.clearActionError()
  selected.value = slot
  countInput.value = '1'
}
function closePurchase() {
  if (purchasePending.value)
    return
  selected.value = null
  commerceStore.clearActionError()
}
function setCount(value: number) {
  countInput.value = String(Math.max(1, Math.min(Math.max(1, maxCount.value), Math.floor(value) || 1)))
}

function refreshByAd() {
  const id = String(currentAccountId.value || '')
  if (!id || rareRefreshing.value)
    return
  showAdRefreshConfirm.value = true
}

async function confirmAdRefresh() {
  const id = String(currentAccountId.value || '')
  if (!id || rareRefreshing.value)
    return
  const ok = await commerceStore.refreshRare(id)
  showAdRefreshConfirm.value = false
  if (ok)
    toast.success(notice.value || '商品列表已刷新')
  else
    toast.error(actionError.value || '稀有货架刷新失败')
}

async function confirmPurchase() {
  const slot = selected.value
  if (!slot || purchasePending.value || purchaseInputError.value)
    return
  // 提交前兜底夹取到 [1, maxCount] 整数；即使异常输入也绝不把越界数量发给后端。
  const safeCount = Math.max(1, Math.min(maxCount.value, Math.floor(Number(countInput.value) || 1)))
  countInput.value = String(safeCount)
  const ok = await commerceStore.purchaseRare(String(currentAccountId.value || ''), slot, safeCount)
  if (ok) {
    selected.value = null
    toast.success(notice.value || '购买成功')
  }
  else {
    // 失败保留弹窗与数量草稿，具体错误在弹窗内联横幅常驻显示。
    toast.error(actionError.value || '购买失败')
  }
}

watch(currentAccountId, () => {
  selected.value = null
  showAdRefreshConfirm.value = false
  load()
})
watch(rare, () => {
  loadedAt.value = Date.now()
  tick.value = Date.now()
})
onMounted(() => {
  load()
  ticker = setInterval(() => { tick.value = Date.now() }, 30000)
})
onBeforeUnmount(() => {
  if (ticker)
    clearInterval(ticker)
})
</script>

<template>
  <div class="rare-shop">
    <CommerceShopBar
      :status="status"
      status-icon="i-carbon-flash"
      :currencies="currencies"
      :loading="rareLoading"
      :disabled="!currentAccountId"
      refresh-label="重新读取稀有商店"
      @refresh="load"
    />

    <div class="rare-toolbar">
      <div class="rare-toolbar__info">
        <p class="rare-hint">
          每周一、周五 00:00 刷新，上架 4 件；已购买的保留，未购买的随刷新替换。
        </p>
        <p v-if="rare && adSupported" class="rare-hint rare-hint--ad">
          <span class="i-carbon-video" />
          每轮货架可看广告刷新一次，成功后货架补满。
        </p>
      </div>
      <NButton
        v-if="adSupported"
        type="primary"
        secondary
        size="small"
        :loading="rareRefreshing"
        :disabled="!currentAccountId || !rare || rareRefreshing"
        title="看广告刷新稀有货架"
        @click="refreshByAd"
      >
        <template #icon>
          <span class="i-carbon-video" />
        </template>
        {{ rareRefreshing ? '刷新处理中…' : '看广告刷新' }}
      </NButton>
    </div>

    <ul class="rare-notes">
      <li>
        <span class="i-carbon-video" />
        <span>看广告刷新每轮货架<strong>仅一次</strong>，成功后货架重新补满；本周期次数用完不再重试。</span>
      </li>
      <li>
        <span class="i-carbon-information" />
        <span>钻石刷新（30 钻石 1 次）目前没有抓包数据，暂无法实现。</span>
      </li>
      <li>
        <span class="i-carbon-repeat" />
        <span>自动购买会定时检查当前货架，不会自动发起广告刷新。</span>
      </li>
    </ul>

    <div v-if="actionError && !selected" class="shop-message" role="alert">
      <span>{{ actionError }}</span>
      <button type="button" title="关闭错误提示" aria-label="关闭错误提示" @click="commerceStore.clearActionError">
        <span class="i-carbon-close" />
      </button>
    </div>
    <div v-if="(error && rare) || notice" class="shop-message" :class="{ 'is-success': !!notice && !error }" role="status">
      <span>{{ error || notice }}</span>
      <button type="button" title="关闭消息" aria-label="关闭消息" @click="commerceStore.clearMessages">
        <span class="i-carbon-close" />
      </button>
    </div>

    <EmptyState v-if="!currentAccountId" title="请先选择账号" description="稀有货架与余额按当前账号读取" icon="i-carbon-user-avatar" />
    <div v-else-if="rareLoading && !rare" class="shop-loading">
      <span class="i-svg-spinners-90-ring-with-bg" />
    </div>
    <EmptyState v-else-if="!rare && error" tone="error" title="稀有商店读取失败" :description="error" icon="i-carbon-warning-alt">
      <NButton secondary @click="load">
        重新读取
      </NButton>
    </EmptyState>
    <EmptyState
      v-else-if="!rare?.goods.length"
      title="当前没有稀有种子"
      :description="adSupported ? '可点击上方「看广告刷新」换架后再来购买' : '当前平台不支持广告刷新，请等待自然刷新或手动刷新页面'"
      icon="i-carbon-flash"
    />
    <section v-else class="rare-grid" aria-live="polite">
      <article
        v-for="slot in rare.goods"
        :key="slot.index"
        class="rare-card"
        :class="{ 'is-unavailable': !slot.available }"
      >
        <div class="rare-card__visual">
          <CommerceItemImage :src="slot.reward.image" :alt="slot.reward.name" size="md" />
          <span class="rare-stock" :title="`剩余 ${slot.remaining} 颗`">×{{ slot.remaining }}</span>
          <span v-if="slot.discountText" class="rare-tag">{{ slot.discountText }}</span>
        </div>
        <div class="rare-card__main">
          <h3 class="rare-card__name" :title="slot.reward.name">
            {{ slot.reward.name }}
          </h3>
          <p class="rare-card__count">
            每份 ×1
            <span v-if="slot.totalLimit > 0" class="rare-card__limit">限购 {{ slot.boughtCount }}/{{ slot.totalLimit }}</span>
          </p>
          <p class="rare-card__status" :class="{ 'is-warn': !slot.available }">
            {{ slot.status === 'soldout' ? '已售罄' : slot.status === 'insufficient' ? '余额不足' : slot.status === 'unavailable' ? '暂不可购买' : slot.affordable === null ? '余额未确认' : '可购买' }}
          </p>
          <p class="rare-card__total">剩余 {{ slot.remaining }} 份 · 全买需 {{ slotTotal(slot).toLocaleString() }} {{ slot.price.name }}</p>
        </div>
        <div class="rare-card__buy">
          <div class="rare-price" :title="`单价 ${slot.price.count.toLocaleString()} ${slot.price.name}`">
            <span class="rare-price__label">单价</span>
            <CommerceItemImage :src="slot.price.image" :alt="slot.price.name" size="sm" />
            <strong>{{ slot.price.count.toLocaleString() }}</strong>
          </div>
          <NButton
            size="small"
            :type="canBuy(slot) ? 'primary' : 'default'"
            :secondary="!canBuy(slot)"
            :disabled="!canBuy(slot)"
            :loading="rarePurchasingIndex === slot.index"
            @click="choose(slot)"
          >
            {{ soldOut(slot) ? '已售罄' : '购买' }}
          </NButton>
        </div>
      </article>
    </section>

    <NModal
      :show="!!selected"
      :closable="!purchasePending"
      :mask-closable="!purchasePending"
      :close-on-esc="!purchasePending"
      :auto-focus="true"
      @update:show="show => { if (!show) closePurchase() }"
    >
      <NCard
        class="rare-dialog"
        role="dialog"
        aria-modal="true"
        title="购买稀有种子"
        size="medium"
        :bordered="false"
        :closable="!purchasePending"
        @close="closePurchase"
      >
        <template v-if="selected">
          <div class="rare-dialog__item">
            <CommerceItemImage :src="selected.reward.image" :alt="selected.reward.name" size="md" />
            <div>
              <strong>{{ selected.reward.name }}</strong>
              <p>每份 ×1（1 颗种子）· 单价 {{ selected.price.name }} {{ selected.price.count.toLocaleString() }}<span v-if="selected.totalLimit > 0"> · 限购 {{ selected.boughtCount }}/{{ selected.totalLimit }}</span></p>
              <p>本格剩余 {{ selected.remaining }} 份 · 全买需 {{ slotTotal(selected).toLocaleString() }} {{ selected.price.name }}</p>
            </div>
          </div>
          <div class="rare-dialog__count">
            <span>购买数量</span>
            <div class="rare-stepper">
              <button type="button" aria-label="减少数量" :disabled="purchasePending || countPreview <= 1" @click="setCount(countPreview - 1)">−</button>
              <input type="number" min="1" :max="maxCount" :value="countInput" :disabled="purchasePending" aria-label="购买数量" @input="countInput = ($event.target as HTMLInputElement).value">
              <button type="button" aria-label="增加数量" :disabled="purchasePending || maxCount < 1 || countPreview >= maxCount" @click="setCount(countPreview + 1)">+</button>
              <button type="button" class="rare-stepper__max" :disabled="purchasePending || maxCount < 1 || countPreview >= maxCount" @click="setCount(maxCount)">最大</button>
            </div>
          </div>
          <p class="rare-dialog__total">
            合计 {{ totalCostPreview.toLocaleString() }} {{ selected.price.name }}
            <span v-if="selected.price.balance !== null">· 余额 {{ selected.price.balance.toLocaleString() }}</span>
            <span>· 最多可买 {{ maxCount }} 份</span>
          </p>
          <p v-if="purchaseInputError" class="rare-dialog__error" role="alert">{{ purchaseInputError }}</p>
          <p v-if="actionError" class="rare-dialog__error" role="alert">{{ actionError }}</p>
        </template>
        <template #footer>
          <div class="rare-dialog__actions">
            <NButton secondary :disabled="purchasePending" @click="closePurchase">
              取消
            </NButton>
            <NButton type="primary" :loading="purchasePending" :disabled="purchasePending || !!purchaseInputError" @click="confirmPurchase">
              {{ purchasePending ? '购买中…' : '确定购买' }}
            </NButton>
          </div>
        </template>
      </NCard>
    </NModal>

    <ConfirmModal
      :show="showAdRefreshConfirm"
      title="确认看广告刷新"
      message="将消耗本周期 1 次刷新机会并替换当前未购买商品，且需在 30 秒内完成广告校验与换架确认。确认后继续？"
      confirm-text="确认刷新"
      :loading="rareRefreshing"
      @cancel="showAdRefreshConfirm = false"
      @confirm="confirmAdRefresh"
    />
  </div>
</template>

<style scoped>
.rare-shop {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding-bottom: 24px;
}

.rare-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.rare-hint {
  margin: 0;
  color: var(--ui-muted);
  font-size: 12px;
}

.rare-toolbar__info {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.rare-hint--ad {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--ui-primary);
  font-variant-numeric: tabular-nums;
}

.rare-notes {
  display: grid;
  gap: 4px;
  margin: 0;
  padding: 10px 12px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-control);
  background: var(--ui-surface-soft);
  list-style: none;
  color: var(--ui-muted);
  font-size: 12px;
  line-height: 1.55;
}

.rare-notes li {
  display: flex;
  align-items: flex-start;
  gap: 6px;
}

.rare-notes li > span:first-child {
  flex: none;
  margin-top: 1px;
  color: var(--ui-primary);
  font-size: 14px;
}

.rare-notes strong {
  color: var(--ui-ink);
  font-weight: var(--fw-650);
}

.shop-message {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 12px;
  border: 1px solid var(--ui-danger-soft);
  border-radius: var(--ui-radius-control);
  color: var(--ui-danger);
  font-size: 12px;
}

.shop-message.is-success {
  border-color: var(--ui-success-soft, var(--ui-border));
  color: var(--ui-success, var(--ui-ink));
}

.shop-message button {
  border: 0;
  color: inherit;
  background: transparent;
  cursor: pointer;
}

.shop-loading {
  display: grid;
  min-height: 240px;
  place-items: center;
  color: var(--ui-primary);
  font-size: 28px;
}

.rare-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: 12px;
}

.rare-card {
  display: grid;
  min-width: 0;
  grid-template-columns: 66px minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  padding: 14px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface);
  box-shadow: inset 0 1px 0 var(--glass-highlight), var(--ui-shadow-sm);
}

.rare-card.is-unavailable {
  opacity: 0.66;
}

.rare-card__visual {
  position: relative;
}

.rare-card__visual :deep(.item-image) {
  width: 66px;
  height: 66px;
  border: 0;
  border-radius: 16px;
  background: var(--ui-surface-soft);
}

.rare-tag {
  position: absolute;
  top: -6px;
  right: -6px;
  padding: 0 6px;
  border-radius: 6px;
  color: var(--ui-danger);
  background: var(--ui-danger-soft);
  font-size: 11px;
  font-weight: var(--fw-700);
}

.rare-stock {
  position: absolute;
  right: 2px;
  bottom: 2px;
  padding: 0 5px;
  border-radius: 6px;
  color: #fff;
  background: rgb(0 0 0 / 55%);
  font-size: 11px;
  font-weight: var(--fw-700);
  font-variant-numeric: tabular-nums;
  pointer-events: none;
}

.rare-card__main {
  min-width: 0;
}

.rare-card__name {
  margin: 0;
  overflow: hidden;
  color: var(--ui-ink);
  font-size: 14px;
  font-weight: var(--fw-650);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rare-card__count,
.rare-card__status {
  margin: 3px 0 0;
  color: var(--ui-muted);
  font-size: 12px;
}

.rare-card__limit {
  margin-left: 8px;
  color: var(--ui-ink);
  font-variant-numeric: tabular-nums;
}

.rare-card__status.is-warn {
  color: var(--ui-warning);
}

.rare-card__total {
  margin: 3px 0 0;
  color: var(--ui-subtle);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.rare-price__label {
  color: var(--ui-muted);
  font-size: 11px;
}

.rare-dialog__error {
  margin-top: 10px !important;
  padding: 8px 10px;
  border-radius: 8px;
  color: var(--ui-danger) !important;
  background: var(--ui-danger-soft);
}

.rare-card__buy {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
}

.rare-price {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-variant-numeric: tabular-nums;
}

.rare-price :deep(.item-image) {
  width: 20px;
  height: 20px;
  border: 0;
  background: transparent;
}

.rare-price strong {
  color: var(--ui-ink);
  font-size: 13px;
}

.rare-dialog {
  width: min(460px, 92vw);
}

.rare-dialog p {
  margin: 0;
  color: var(--ui-muted);
  font-size: 13px;
  line-height: 1.6;
}

.rare-dialog__item {
  display: flex;
  align-items: center;
  gap: 12px;
}

.rare-dialog__item strong {
  color: var(--ui-ink);
}

.rare-dialog__item p {
  margin-top: 4px;
}

.rare-dialog__count {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 16px;
  color: var(--ui-ink);
  font-size: 13px;
}

.rare-stepper {
  display: inline-flex;
  align-items: center;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-control);
  overflow: hidden;
}

.rare-stepper button {
  min-width: 34px;
  height: 32px;
  padding: 0 6px;
  border: 0;
  color: var(--ui-ink);
  background: var(--ui-surface-soft);
  cursor: pointer;
}

.rare-stepper__max {
  border-left: 1px solid var(--ui-border) !important;
  color: var(--ui-primary) !important;
  font-size: 12px;
}

.rare-stepper button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.rare-stepper input {
  width: 54px;
  height: 32px;
  border: 0;
  outline: 0;
  color: var(--ui-ink);
  background: var(--ui-surface);
  text-align: center;
  font-variant-numeric: tabular-nums;
}

.rare-dialog__total {
  margin-top: 12px !important;
  color: var(--ui-primary) !important;
  font-weight: var(--fw-600);
}

.rare-dialog__actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
