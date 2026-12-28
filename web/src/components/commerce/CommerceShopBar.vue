<script setup lang="ts">
import { NButton } from 'naive-ui/es/button'
import CommerceItemImage from '@/components/commerce/CommerceItemImage.vue'

// 商城与神秘商人共用的信息栏：左侧状态，右侧货币余额与刷新。
withDefaults(defineProps<{
  status?: string
  statusTone?: 'muted' | 'violet' | 'warning'
  statusIcon?: string
  currencies?: Array<{ id: number | string, name: string, image: string, amount: number | null }>
  loading?: boolean
  disabled?: boolean
  refreshLabel?: string
}>(), {
  status: '',
  statusTone: 'muted',
  statusIcon: 'i-carbon-time',
  currencies: () => [],
  loading: false,
  disabled: false,
  refreshLabel: '刷新',
})

defineEmits<{ refresh: [] }>()
</script>

<template>
  <header class="shop-bar">
    <p v-if="status" class="shop-bar__status" :class="`is-${statusTone}`">
      <span :class="statusIcon" aria-hidden="true" />
      <span>{{ status }}</span>
    </p>
    <span v-else />

    <div class="shop-bar__end">
      <!-- 首次读取时给固定宽度的骨架胶囊，避免加载后货币条突然跳出 -->
      <template v-if="loading && !currencies.length">
        <span v-for="n in 2" :key="`skeleton-${n}`" class="shop-currency shop-currency--skeleton" aria-label="货币余额加载中">
          <i class="shop-currency__skeleton-icon" />
          <i class="shop-currency__skeleton-text" />
        </span>
      </template>
      <span
        v-for="currency in currencies"
        v-else
        :key="currency.id"
        class="shop-currency"
        :title="`${currency.name}：${currency.amount === null ? '余额暂未同步' : currency.amount.toLocaleString()}`"
      >
        <span class="shop-currency__image">
          <CommerceItemImage :src="currency.image" :alt="currency.name" size="sm" />
        </span>
        <span class="shop-currency__name">{{ currency.name || '货币' }}</span>
        <b :class="{ 'shop-currency__unknown': currency.amount === null }">{{ currency.amount === null ? '--' : currency.amount.toLocaleString() }}</b>
      </span>
      <!-- 自绘旋转图标，不使用 NButton :loading 切换动画，避免后台页签图标过渡卡住留白 -->
      <NButton
        secondary
        circle
        class="shop-refresh-btn"
        :disabled="disabled || loading"
        :aria-busy="loading"
        :title="refreshLabel"
        :aria-label="refreshLabel"
        @click="$emit('refresh')"
      >
        <template #icon>
          <span class="shop-refresh-btn__icon i-carbon-renew" :class="{ 'is-spinning': loading }" aria-hidden="true" />
        </template>
      </NButton>
    </div>
  </header>
</template>

<style scoped>
.shop-bar {
  display: flex;
  min-width: 0;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.shop-bar__status {
  display: inline-flex;
  min-width: 0;
  align-items: center;
  gap: 6px;
  margin: 0;
  color: var(--ui-muted);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}

.shop-bar__status span:last-child {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.shop-bar__status.is-violet {
  color: var(--ui-violet);
  font-weight: var(--fw-600);
}

.shop-bar__status.is-warning {
  color: var(--ui-warning);
  font-weight: var(--fw-600);
}

.shop-bar__end {
  display: flex;
  min-width: 0;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

.shop-currency {
  height: 34px;
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  gap: 4px;
  padding: 0 12px 0 6px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  color: var(--ui-ink);
  background: var(--ui-surface);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.shop-currency__image {
  flex: none;
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.shop-currency__image :deep(.item-image) {
  width: 24px;
  height: 24px;
  border: 0;
  background: transparent;
}

.shop-currency__name {
  max-width: 88px;
  overflow: hidden;
  color: var(--ui-muted);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.shop-currency b {
  font-weight: var(--fw-650);
}

.shop-currency__unknown {
  color: var(--ui-muted);
}

.shop-currency--skeleton {
  width: 92px;
  justify-content: flex-start;
  gap: 8px;
}

.shop-currency__skeleton-icon,
.shop-currency__skeleton-text {
  display: inline-block;
  border-radius: 999px;
  background: color-mix(in srgb, var(--ui-muted) 18%, transparent);
  animation: shop-skeleton-pulse 1.2s ease-in-out infinite alternate;
}

.shop-currency__skeleton-icon {
  width: 20px;
  height: 20px;
}

.shop-currency__skeleton-text {
  width: 42px;
  height: 10px;
}

.shop-refresh-btn {
  flex: none;
}

.shop-refresh-btn__icon {
  display: inline-block;
  width: 16px;
  height: 16px;
  font-size: 16px;
  line-height: 16px;
}

.shop-refresh-btn__icon.is-spinning {
  animation: shop-spin 1s linear infinite;
}

@keyframes shop-spin {
  to {
    transform: rotate(360deg);
  }
}

@keyframes shop-skeleton-pulse {
  from { opacity: 0.45; }
  to { opacity: 0.95; }
}

@media (max-width: 640px) {
  .shop-currency {
    padding-right: 9px;
  }

  .shop-currency__name {
    max-width: 62px;
  }
}

@media (max-width: 520px) {
  .shop-bar {
    flex-wrap: wrap;
  }

  .shop-bar__end {
    width: 100%;
    justify-content: flex-start;
  }

  .shop-bar__end .shop-refresh-btn {
    margin-left: auto;
  }
}

@media (prefers-reduced-motion: reduce) {
  .shop-refresh-btn__icon.is-spinning,
  .shop-currency__skeleton-icon,
  .shop-currency__skeleton-text {
    animation: none !important;
  }
}
</style>
