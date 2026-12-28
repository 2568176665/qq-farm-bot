<script setup lang="ts">
withDefaults(defineProps<{
  label?: string
  tone?: 'neutral' | 'warning'
}>(), {
  label: '规则说明',
  tone: 'neutral',
})
</script>

<template>
  <details class="rule-note" :class="{ 'rule-note--warning': tone === 'warning' }">
    <summary class="rule-note__summary">
      <span :class="tone === 'warning' ? 'i-carbon-warning-alt text-warning' : 'i-carbon-information text-info'" aria-hidden="true" />
      <span class="rule-note__label">{{ label }}</span>
      <span class="rule-note__chevron i-carbon-chevron-down" aria-hidden="true" />
    </summary>
    <div class="rule-note__body">
      <slot />
    </div>
  </details>
</template>

<style scoped>
.rule-note {
  margin-top: 10px;
  border: 1px solid var(--surface-border, rgba(58, 86, 68, 0.13));
  border-radius: 10px;
  background: color-mix(in srgb, var(--surface-2, #eef2ec) 70%, transparent);
}

.rule-note--warning {
  border-color: var(--warning-border, rgba(197, 139, 63, 0.32));
  background: color-mix(in srgb, var(--warning-soft, rgba(197, 139, 63, 0.12)) 55%, transparent);
}

.rule-note__summary {
  display: flex;
  min-height: 32px;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  color: var(--text-2, #4a564e);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  user-select: none;
  list-style: none;
}

.rule-note__summary::-webkit-details-marker {
  display: none;
}

.rule-note__summary:focus-visible {
  border-radius: 10px;
  outline: 2px solid var(--ui-primary, #438d63);
  outline-offset: 2px;
}

.rule-note__label {
  min-width: 0;
  flex: 1;
}

.rule-note__chevron {
  flex-shrink: 0;
  font-size: 13px;
  transition: transform 0.16s ease;
}

.rule-note[open] .rule-note__chevron {
  transform: rotate(180deg);
}

.rule-note__body {
  padding: 0 12px 9px 26px;
  color: var(--text-2, #4a564e);
  font-size: 12px;
  line-height: 1.6;
}

.rule-note__body :deep(ul) {
  margin: 0;
  padding-left: 16px;
  list-style: disc;
}

.rule-note__body :deep(li + li) {
  margin-top: 4px;
}

@media (prefers-reduced-motion: reduce) {
  .rule-note__chevron {
    transition: none;
  }
}
</style>
