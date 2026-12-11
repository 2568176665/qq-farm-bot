<script setup lang="ts">
/**
 * 状态徽章：替代各页面重复写的 rounded-full + soft 底色 + 语义文字色长串。
 * tone 用语义令牌，明暗由令牌派生；美术类徽章（badge-water 等）继续用自定义类。
 */
withDefaults(defineProps<{
  tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'accent'
  size?: 'xs' | 'sm' | 'md'
  variant?: 'soft' | 'solid' | 'outline'
  icon?: string
  dot?: boolean
}>(), {
  tone: 'neutral',
  size: 'sm',
  variant: 'soft',
  icon: '',
  dot: false,
})
</script>

<template>
  <span class="base-badge" :class="[`base-badge--${tone}`, `base-badge--${size}`, `base-badge--${variant}`]">
    <span v-if="dot" class="base-badge__dot" />
    <span v-if="icon" :class="icon" class="base-badge__icon" />
    <slot />
  </span>
</template>

<style scoped>
.base-badge {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  border-radius: var(--r-pill);
  font-weight: 600;
  line-height: 1.35;
  white-space: nowrap;
  vertical-align: middle;
}

.base-badge--xs {
  padding: 1px 6px;
  font-size: 10px;
}

.base-badge--sm {
  padding: 2px 8px;
  font-size: 12px;
}

.base-badge--md {
  padding: 2px 10px;
  font-size: 13px;
}

.base-badge--neutral.base-badge--soft {
  color: var(--text-2);
  background: var(--surface-2);
}

.base-badge--neutral.base-badge--solid {
  color: #fff;
  background: var(--text-2);
}

.base-badge--neutral.base-badge--outline {
  color: var(--text-2);
  border: 1px solid var(--surface-border);
}

.base-badge--success.base-badge--soft {
  color: var(--success);
  background: var(--success-soft);
}

.base-badge--warning.base-badge--soft {
  color: var(--warning);
  background: var(--warning-soft);
}

.base-badge--danger.base-badge--soft {
  color: var(--danger);
  background: var(--danger-soft);
}

.base-badge--info.base-badge--soft {
  color: var(--info);
  background: var(--info-soft);
}

.base-badge--accent.base-badge--soft {
  color: var(--accent);
  background: var(--accent-soft);
}

.base-badge--success.base-badge--solid {
  color: #fff;
  background: var(--success);
}

.base-badge--warning.base-badge--solid {
  color: #fff;
  background: var(--warning);
}

.base-badge--danger.base-badge--solid {
  color: #fff;
  background: var(--danger);
}

.base-badge--info.base-badge--solid {
  color: #fff;
  background: var(--info);
}

.base-badge--accent.base-badge--solid {
  color: #fff;
  background: var(--accent);
}

.base-badge--success.base-badge--outline {
  color: var(--success);
  border: 1px solid var(--success-border);
}

.base-badge--warning.base-badge--outline {
  color: var(--warning);
  border: 1px solid var(--warning-border);
}

.base-badge--danger.base-badge--outline {
  color: var(--danger);
  border: 1px solid var(--danger-border);
}

.base-badge--info.base-badge--outline {
  color: var(--info);
  border: 1px solid var(--info-border);
}

.base-badge--accent.base-badge--outline {
  color: var(--accent);
  border: 1px solid var(--accent-border);
}

.base-badge__dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: currentColor;
}

.base-badge__icon {
  font-size: 1em;
}
</style>
