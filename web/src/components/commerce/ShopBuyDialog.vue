<script setup lang="ts">
// 商店购买确认弹窗（本地补丁）：显示商品图标/品质/货币图标+价格/数量。
import { computed, ref, watch } from 'vue'
import { NButton } from 'naive-ui/es/button'
import { NModal } from 'naive-ui/es/modal'
import { NInputNumber } from 'naive-ui/es/input-number'
import CommerceItemImage from './CommerceItemImage.vue'
import RarityStars from './RarityStars.vue'
import { purchaseMaxCount } from '@/utils/purchase-count'

export interface BuyDialogItem {
  key: string
  name: string
  image: string
  rarity: number
  rarityColor: string
  price: number
  currencyName: string
  currencyImage: string
  limitRemaining: number | null
  /** 已知当前货币余额时用于计算可负担上限；未知/缺省时不按余额截断。 */
  balance?: number | null
  owned: boolean
  /** 只能买一件（如宠物/装扮每账号限一个）：隐藏数量选择，固定 1 件 */
  singleOnly?: boolean
}

const props = defineProps<{
  show: boolean
  item: BuyDialogItem | null
  pending?: boolean
  error?: string
}>()
const emit = defineEmits<{
  'update:show': [value: boolean]
  confirm: [count: number]
}>()

const count = ref(1)
const maxCount = computed(() => {
  const item = props.item
  if (!item)
    return 0
  let limit = item.limitRemaining ?? null // 保留 0：已达限购，不是不限购
  if (item.singleOnly)
    limit = limit == null ? 1 : Math.min(1, limit)
  return purchaseMaxCount({
    limitRemaining: limit,
    cap: 999,
    costs: item.price > 0 && item.balance != null ? [{ count: item.price, balance: item.balance }] : [],
  })
})
watch(() => [props.show, props.item?.key], () => { count.value = 1 })
watch(() => props.item?.singleOnly, (single) => { if (single) count.value = 1 }, { immediate: true })
watch(maxCount, (max) => { if (max >= 1 && count.value > max) count.value = max })
const effectiveCount = computed(() => maxCount.value < 1 ? 0 : props.item?.singleOnly ? 1 : Math.max(1, Math.min(maxCount.value, count.value || 1)))
const total = computed(() => (props.item?.price || 0) * effectiveCount.value)
const limitNotice = computed(() => {
  const item = props.item
  if (!item)
    return ''
  if (item.limitRemaining === 0)
    return '已达限购，暂不可购买'
  if (maxCount.value < 1)
    return item.balance != null && item.price > item.balance ? `${item.currencyName}余额不足` : '当前商品不可购买'
  if (item.singleOnly)
    return '每件商品限购 1 件'
  return item.limitRemaining != null
    ? `限购剩余 ${item.limitRemaining} 件 · 当前最多可买 ${maxCount.value} 件`
    : `当前最多可买 ${maxCount.value} 件`
})

/** 品质文字标签，与宠物卡片/图鉴一致：普通 / 稀有 / 珍品 / 天工 */
const RARITY_NAMES = ['', '普通', '稀有', '珍品', '天工']
function rarityName(rarity: number) { return RARITY_NAMES[rarity] || '' }
function rarityColor(rarity: number): string {
  if (rarity >= 4) return 'var(--ui-warning)'
  if (rarity === 3) return 'var(--ui-violet)'
  if (rarity === 2) return 'var(--ui-blue)'
  if (rarity === 1) return 'var(--ui-primary)'
  return 'var(--ui-muted)'
}

function close() { if (!props.pending) emit('update:show', false) }
function confirm() {
  if (props.pending || maxCount.value < 1 || !props.item)
    return
  const next = Math.floor(Number(count.value) || 1)
  count.value = Math.max(1, Math.min(maxCount.value, next))
  emit('confirm', props.item.singleOnly ? 1 : count.value)
}
</script>

<template>
  <NModal :show="show" preset="card" :title="`购买${item?.name || '商品'}`" class="buy-dialog" :bordered="false"
    :closable="!pending" :mask-closable="!pending" :close-on-esc="!pending" @update:show="(v: boolean) => { if (!v) close() }">
    <div v-if="item" class="buy-body">
      <div class="buy-item">
        <CommerceItemImage :src="item.image" :alt="item.name" size="lg" />
        <div class="buy-item__info">
          <div class="buy-item__name">
            {{ item.name }}
            <b
              v-if="rarityName(item.rarity)"
              class="buy-item__rarity"
              :style="{ color: rarityColor(item.rarity), background: `color-mix(in srgb, ${rarityColor(item.rarity)} 13%, transparent)` }"
            >{{ rarityName(item.rarity) }}</b>
          </div>
          <RarityStars :rarity="item.rarity" :color="rarityColor(item.rarity)" :size="13" />
          <div class="buy-item__owned" v-if="item.owned">已拥有</div>
        </div>
      </div>
      <div v-if="!item.singleOnly" class="buy-line">
        <span>单价</span>
        <span class="buy-price">
          <CommerceItemImage :src="item.currencyImage" :alt="item.currencyName" size="sm" />
          <b>{{ item.price.toLocaleString() }}</b>
          <small>{{ item.currencyName }}</small>
        </span>
      </div>
      <div v-if="!item.singleOnly" class="buy-line">
        <span>数量</span>
        <NInputNumber v-model:value="count" :min="1" :max="Math.max(1, maxCount)" size="small" :disabled="pending || maxCount < 1" />
      </div>
      <p class="buy-limit" :class="{ 'is-blocked': maxCount < 1 }">{{ limitNotice }}</p>
      <div class="buy-line buy-line--total">
        <span>{{ item.singleOnly ? '价格' : '合计' }}</span>
        <span class="buy-price">
          <CommerceItemImage :src="item.currencyImage" :alt="item.currencyName" size="sm" />
          <b>{{ total.toLocaleString() }}</b>
          <small>{{ item.currencyName }}</small>
        </span>
      </div>
      <p class="buy-hint">价格与限购由游戏服务器最终复核，请勿重复点击。</p>
      <p v-if="error" class="buy-error" role="alert">{{ error }}</p>
    </div>
    <template #footer>
      <div class="buy-foot">
        <NButton :disabled="pending" @click="close">取消</NButton>
        <NButton type="primary" :loading="pending" :disabled="pending || maxCount < 1" @click="confirm">确认购买</NButton>
      </div>
    </template>
  </NModal>
</template>

<style scoped>
:global(.buy-dialog) {
  width: min(420px, calc(100vw - 32px));
  max-width: calc(100vw - 32px);
}
.buy-body { display: flex; flex-direction: column; gap: 14px; }
.buy-item { display: flex; align-items: center; gap: 14px; padding-bottom: 12px; border-bottom: 1px solid var(--ui-divider, rgba(128,128,128,0.2)); }
.buy-item__info { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.buy-item__name { display: flex; align-items: center; gap: 8px; font-size: 15px; font-weight: 600; }
.buy-item__rarity {
  flex: none;
  padding: 0 6px;
  border-radius: 5px;
  font-size: 11px;
  font-weight: var(--fw-600);
  line-height: 18px;
}
.buy-item__owned { font-size: 11px; color: #2a9d4b; }
.buy-line { display: flex; align-items: center; justify-content: space-between; gap: 12px; font-size: 13px; }
.buy-line--total { padding-top: 12px; border-top: 1px dashed var(--ui-border-strong, rgba(128,128,128,0.35)); }
.buy-price { display: inline-flex; align-items: center; gap: 5px; color: var(--ui-warning, #e0a33e); }
.buy-price b { font-size: 16px; font-variant-numeric: tabular-nums; }
.buy-price small { opacity: 0.65; }
.buy-limit { margin: 0; font-size: 12px; color: var(--ui-muted); }
.buy-limit.is-blocked { color: var(--ui-danger); font-weight: 600; }
.buy-error { margin: 0; padding: 8px 10px; border-radius: 8px; color: var(--ui-danger); background: var(--ui-danger-soft); font-size: 12px; }
.buy-hint { margin: 0; font-size: 11px; opacity: 0.6; }
.buy-foot { display: flex; justify-content: flex-end; gap: 10px; }
</style>
