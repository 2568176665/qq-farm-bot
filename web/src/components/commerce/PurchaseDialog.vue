<script setup lang="ts">
import type { MallGoodsDto } from '@/stores/commerce'
import { NButton } from 'naive-ui/es/button'
import { computed, ref, watch } from 'vue'
import { useModalA11y } from '@/composables/use-modal-a11y'
import { purchaseMaxCount } from '@/utils/purchase-count'
import CommerceItemImage from './CommerceItemImage.vue'

const props = defineProps<{
  open: boolean
  goods: MallGoodsDto | null
  limitLabel?: string
  pending?: boolean
  verb?: string
  error?: string
}>()

const emit = defineEmits<{
  close: []
  confirm: [count: number]
}>()

const dialog = ref<HTMLElement | null>(null)
const { onKeydown } = useModalA11y(dialog, () => props.open && !!props.goods, () => {
  if (!props.pending)
    emit('close')
})

const actionVerb = computed(() => props.verb || '购买')
const goodsDescription = computed(() => props.goods?.description || (props.goods?.rewards.length === 1 ? props.goods.rewards[0]?.description : '') || '')
// 输入期间只改 rawInput 字符串，不逐字夹取改写；失焦/确认时才归一化为合法整数。
const rawInput = ref('1')
const priceCosts = computed(() => props.goods?.isFree
  ? []
  : [{ id: props.goods?.price?.id, count: props.goods?.price?.count, balance: props.goods?.price?.balance }])
const maxCount = computed(() => purchaseMaxCount({
  limitRemaining: props.goods?.limit ? props.goods.limit.remaining : null,
  costs: priceCosts.value,
}))
const balanceMaxCount = computed(() => props.goods?.isFree
  ? null
  : purchaseMaxCount({ limitRemaining: null, costs: priceCosts.value }))
const parsedInput = computed(() => {
  const value = rawInput.value.trim()
  if (!/^\d+$/.test(value))
    return null
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null
})
// count 仅用于合计预览与步进按钮，不反写输入框。
const count = computed(() => {
  const upper = Math.max(1, maxCount.value)
  return Math.max(1, Math.min(upper, parsedInput.value ?? 1))
})
const totalCost = computed(() => (props.goods?.price.count || 0) * count.value)
const balanceUnknown = computed(() => !props.goods?.isFree && props.goods?.price.balance == null)
const insufficient = computed(() => {
  const balance = props.goods?.price.balance
  return !props.goods?.isFree && balance !== null && balance !== undefined && totalCost.value > balance
})
const inputHint = computed(() => {
  if (maxCount.value < 1 || (parsedInput.value !== null && parsedInput.value <= maxCount.value))
    return ''
  if (!rawInput.value.trim())
    return '已清空，失焦或确认时按 1 份处理'
  return `数量需在 1～${maxCount.value} 之间，确认时将自动按合法上限夹取`
})
const canSubmit = computed(() => !props.pending && maxCount.value >= 1 && !insufficient.value && !balanceUnknown.value && !!props.goods?.purchasable)

watch(() => [props.open, props.goods?.id], () => {
  rawInput.value = '1'
})

function normalizeInput() {
  rawInput.value = String(maxCount.value >= 1 ? count.value : 1)
}
function setCount(value: number) {
  const next = Math.floor(Number(value) || 1)
  rawInput.value = String(Math.max(1, Math.min(Math.max(1, maxCount.value), next)))
}
function inputCount(event: Event) {
  rawInput.value = (event.target as HTMLInputElement).value
}
function submit() {
  if (!canSubmit.value)
    return
  normalizeInput()
  emit('confirm', count.value)
}
</script>

<template>
  <div v-if="open && goods" class="purchase-mask" @click.self="!pending && emit('close')">
    <section ref="dialog" class="purchase-dialog" role="dialog" tabindex="-1" aria-modal="true" :aria-label="`${actionVerb}${goods.name}`" @keydown="onKeydown">
      <!-- 头部：小图 + 名称 + 单价，主图不再单独占据大块面积 -->
      <header class="purchase-head">
        <CommerceItemImage :src="goods.rewards[0]?.image" :alt="goods.rewards[0]?.name" size="md" />
        <div class="purchase-head__text">
          <h2>{{ goods.name }}</h2>
          <p>
            <template v-if="goods.isFree">
              免费领取
            </template>
            <template v-else>
              单价
              <CommerceItemImage :src="goods.price.image" :alt="goods.price.name" size="sm" />
              <b>{{ goods.price.count.toLocaleString() }}</b>
              <del v-if="goods.originalPrice">{{ goods.originalPrice.toLocaleString() }}</del>
            </template>
            <span v-if="goods.discountText" class="purchase-tag">{{ goods.discountText }}</span>
          </p>
        </div>
        <button type="button" class="purchase-close" title="关闭" aria-label="关闭" :disabled="pending" @click="emit('close')">
          <span class="i-carbon-close" />
        </button>
      </header>

      <div class="purchase-body dialog-scroll">
        <div class="purchase-section-label">
          每份包含<span v-if="goods.rewards.length > 1"> · {{ goods.rewards.length }} 件</span>
        </div>
        <ul class="purchase-rewards dialog-scroll">
          <li v-for="reward in goods.rewards" :key="reward.id">
            <CommerceItemImage :src="reward.image" :alt="reward.name" size="sm" />
            <span class="purchase-rewards__name">{{ reward.name }}</span>
            <b>×{{ reward.count.toLocaleString() }}</b>
          </li>
        </ul>

        <p v-if="goodsDescription" class="purchase-desc">
          {{ goodsDescription }}
        </p>

        <div class="purchase-row">
          <div>
            <span class="purchase-row__label">{{ actionVerb }}数量</span>
            <div class="purchase-limit-info">
              <small v-if="goods.limit && goods.limit.remaining != null">限购剩余 {{ goods.limit.remaining }} 份</small>
              <small v-else>限购剩余 不限量</small>
              <small v-if="goods.isFree">当前余额最多可买 免费不限量</small>
              <small v-else-if="balanceMaxCount !== null">当前余额最多可买 {{ balanceMaxCount }} 份</small>
              <small v-else>当前余额最多可买 未确认</small>
            </div>
          </div>
          <div class="stepper">
            <button type="button" title="减少" aria-label="减少" :disabled="pending || count <= 1 || maxCount < 1" @click="setCount(count - 1)">
              <span class="i-carbon-subtract" />
            </button>
            <input type="text" :value="rawInput" inputmode="numeric" :aria-label="`${actionVerb}数量`" :disabled="pending || maxCount < 1" @input="inputCount" @blur="normalizeInput">
            <button type="button" title="增加" aria-label="增加" :disabled="pending || count >= maxCount || maxCount < 1" @click="setCount(count + 1)">
              <span class="i-carbon-add" />
            </button>
          </div>
        </div>
        <p v-if="inputHint" class="purchase-input-hint">
          {{ inputHint }}
        </p>

        <div class="purchase-row purchase-row--total">
          <div>
            <span class="purchase-row__label">合计</span>
            <small v-if="!goods.isFree && goods.price.balance != null">余额 {{ goods.price.balance.toLocaleString() }}</small>
          </div>
          <strong v-if="goods.isFree" class="purchase-total is-free">免费</strong>
          <strong v-else class="purchase-total" :class="{ 'is-short': insufficient }">
            <CommerceItemImage :src="goods.price.image" :alt="goods.price.name" size="sm" />
            {{ totalCost.toLocaleString() }}
          </strong>
        </div>

        <p v-if="balanceUnknown" class="purchase-error" role="alert">
          余额暂不可用，请刷新商城
        </p>
        <p v-else-if="insufficient" class="purchase-error" role="alert">
          {{ goods.price.name }}余额不足
        </p>
        <p v-else-if="maxCount < 1" class="purchase-error" role="alert">
          已达限购上限或当前不可购买
        </p>
        <p v-if="error" class="purchase-error purchase-error--server" role="alert">
          {{ error }}
        </p>
      </div>

      <footer class="purchase-foot">
        <NButton :disabled="pending" @click="emit('close')">
          取消
        </NButton>
        <NButton type="primary" :loading="pending" :disabled="!canSubmit" @click="submit">
          {{ pending ? `${actionVerb}中` : goods.isFree ? '确认领取' : `确认${actionVerb}` }}
        </NButton>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.purchase-mask {
  position: fixed;
  z-index: 80;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 16px;
  background: rgba(35, 47, 38, 0.32);
  -webkit-backdrop-filter: blur(5px);
  backdrop-filter: blur(5px);
}

.purchase-dialog {
  width: min(440px, 100%);
  max-height: min(680px, calc(100dvh - 32px));
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  color: var(--ui-ink);
  background: var(--ui-surface-strong);
  box-shadow: var(--ui-shadow-lg);
}

.purchase-head {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 18px 18px 16px 20px;
  border-bottom: 1px solid var(--ui-border);
}

.purchase-head :deep(.item-image--md) {
  width: 52px;
  height: 52px;
  border: 0;
  border-radius: 14px;
  background: var(--ui-surface-soft);
}

.purchase-head__text {
  min-width: 0;
  flex: 1;
}

.purchase-head h2 {
  margin: 0;
  overflow: hidden;
  font-size: 17px;
  font-weight: var(--fw-700);
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.purchase-head p {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  margin: 4px 0 0;
  color: var(--ui-muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.purchase-head p b {
  color: var(--ui-warning);
  font-size: 13px;
}

.purchase-head p del {
  color: var(--ui-subtle);
}

.purchase-head p :deep(.item-image--sm),
.purchase-total :deep(.item-image--sm) {
  width: 18px;
  height: 18px;
  border: 0;
  background: transparent;
}

.purchase-tag {
  margin-left: 4px;
  padding: 0 6px;
  border-radius: 5px;
  color: var(--ui-danger);
  background: var(--ui-danger-soft);
  font-weight: var(--fw-600);
  line-height: 18px;
}

.purchase-close {
  width: 34px;
  height: 34px;
  display: grid;
  flex: none;
  align-self: flex-start;
  place-items: center;
  border-radius: 9px;
  color: var(--ui-muted);
  font-size: 18px;
}

.purchase-close:hover:not(:disabled) {
  background: var(--ui-surface-soft);
}

.purchase-body {
  display: flex;
  min-height: 0;
  flex-direction: column;
  gap: 14px;
  margin-inline: var(--ui-dialog-scroll-inset);
  padding: 16px calc(20px - var(--ui-dialog-scroll-inset)) 4px;
  overflow-y: auto;
}

.purchase-section-label {
  color: var(--ui-muted);
  font-size: 12px;
  font-weight: var(--fw-600);
}

.purchase-rewards {
  display: grid;
  max-height: 232px;
  gap: 2px;
  margin: -6px 0 0;
  padding-block: 6px;
  padding-inline-start: 6px;
  overflow-y: auto;
  border-radius: var(--ui-radius-control);
  background: var(--ui-surface-soft);
  list-style: none;
}

.purchase-rewards li {
  display: grid;
  grid-template-columns: 30px minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  padding: 4px 8px 4px 4px;
  border-radius: 8px;
}

.purchase-rewards li :deep(.item-image--sm) {
  width: 30px;
  height: 30px;
  border: 0;
  border-radius: 8px;
  background: var(--ui-surface-strong);
}

.purchase-rewards__name {
  overflow: hidden;
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.purchase-rewards b {
  color: var(--ui-ink);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}

.purchase-desc {
  margin: 0;
  padding: 10px 12px;
  border-radius: var(--ui-radius-control);
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
  font-size: 12px;
  line-height: 1.6;
  white-space: pre-line;
  word-break: break-word;
}

.purchase-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.purchase-row > div:first-child {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.purchase-row__label {
  font-size: 13px;
  font-weight: var(--fw-600);
}

.purchase-row small {
  color: var(--ui-subtle);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.purchase-limit-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.purchase-input-hint {
  margin: -8px 0 0;
  color: var(--ui-muted);
  font-size: 11px;
  text-align: right;
}

.purchase-row--total {
  padding-top: 14px;
  border-top: 1px dashed var(--ui-border-strong);
}

.purchase-total {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--ui-warning);
  font-size: 20px;
  font-variant-numeric: tabular-nums;
}

.purchase-total.is-free {
  color: var(--ui-primary);
}

.purchase-total.is-short {
  color: var(--ui-danger);
}

.stepper {
  height: 34px;
  display: grid;
  grid-template-columns: 34px 56px 34px;
  overflow: hidden;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-control);
  background: var(--glass-input);
}

.stepper button {
  display: grid;
  place-items: center;
  color: var(--ui-muted);
}

.stepper button:hover:not(:disabled) {
  color: var(--ui-primary);
  background: var(--ui-surface-soft);
}

.stepper button:disabled {
  cursor: not-allowed;
  opacity: 0.4;
}

.stepper input {
  min-width: 0;
  border: 0;
  border-inline: 1px solid var(--ui-border);
  outline: 0;
  color: var(--ui-ink);
  background: transparent;
  font-size: 14px;
  font-weight: var(--fw-600);
  text-align: center;
  font-variant-numeric: tabular-nums;
}

.purchase-error {
  margin: 0;
  padding: 8px 10px;
  border-radius: 8px;
  color: var(--ui-danger);
  background: var(--ui-danger-soft);
  font-size: 12px;
}

.purchase-error--server {
  border: 1px solid color-mix(in srgb, var(--ui-danger) 30%, transparent);
  font-weight: var(--fw-600);
}

.purchase-foot {
  display: grid;
  grid-template-columns: 1fr 1.6fr;
  gap: 10px;
  padding: 16px 20px 18px;
}

.purchase-foot :deep(.n-button) {
  height: 38px;
}
</style>
