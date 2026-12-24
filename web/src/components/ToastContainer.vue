<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed } from 'vue'
import { useToastStore } from '@/stores/toast'

const toastStore = useToastStore()
const { toasts } = storeToRefs(toastStore)

const visibleToasts = computed(() => toasts.value.slice(-5))

function iconClass(type: string) {
  switch (type) {
    case 'success':
      return 'i-carbon-checkmark-filled toast-item__icon--success'
    case 'error':
      return 'i-carbon-warning-alt toast-item__icon--error'
    case 'warning':
      return 'i-carbon-warning-alt toast-item__icon--warning'
    default:
      return 'i-carbon-information toast-item__icon--info'
  }
}
</script>

<template>
  <div v-if="visibleToasts.length" class="toast-viewport" aria-label="操作消息提示">
    <TransitionGroup name="toast-fade">
      <div
        v-for="toast in visibleToasts"
        :key="toast.id"
        class="toast-item"
        :class="`toast-item--${toast.type}`"
        :role="toast.type === 'error' ? 'alert' : 'status'"
        aria-live="polite"
      >
        <span :class="iconClass(toast.type)" aria-hidden="true" />
        <span class="toast-item__message">{{ toast.message }}</span>
        <span
          v-if="(toast.count || 1) > 1"
          class="toast-item__count"
          :aria-label="`重复 ${toast.count} 次`"
          title="重复次数"
        >×{{ toast.count }}</span>
        <button
          type="button"
          class="toast-item__close"
          aria-label="关闭提示"
          @click="toastStore.remove(toast.id)"
        >
          <span class="i-carbon-close" aria-hidden="true" />
        </button>
      </div>
    </TransitionGroup>
  </div>
</template>

<style scoped>
.toast-viewport {
  position: fixed;
  top: 16px;
  right: 16px;
  z-index: 6000;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
  max-width: min(420px, calc(100vw - 32px));
  pointer-events: none;
}

.toast-item {
  pointer-events: auto;
  display: flex;
  align-items: flex-start;
  gap: 8px;
  width: 100%;
  padding: 10px 12px;
  border: 1px solid var(--ui-border-strong);
  border-left-width: 3px;
  border-radius: 10px;
  background: var(--ui-surface-strong);
  box-shadow: var(--ui-shadow-md);
  color: var(--ui-ink);
  font-size: 13px;
  line-height: 1.5;
  -webkit-backdrop-filter: blur(12px);
  backdrop-filter: blur(12px);
}

.toast-item--success {
  border-left-color: var(--ui-primary);
}

.toast-item--error {
  border-left-color: var(--ui-danger);
}

.toast-item--warning {
  border-left-color: var(--ui-warning);
}

.toast-item--info {
  border-left-color: var(--ui-primary);
}

.toast-item__icon--success {
  flex: none;
  margin-top: 2px;
  color: var(--ui-primary);
  font-size: 16px;
}

.toast-item__icon--error {
  flex: none;
  margin-top: 2px;
  color: var(--ui-danger);
  font-size: 16px;
}

.toast-item__icon--warning {
  flex: none;
  margin-top: 2px;
  color: var(--ui-warning);
  font-size: 16px;
}

.toast-item__icon--info {
  flex: none;
  margin-top: 2px;
  color: var(--ui-primary);
  font-size: 16px;
}

.toast-item__message {
  flex: 1;
  min-width: 0;
  word-break: break-word;
}

.toast-item__count {
  flex: none;
  align-self: center;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--ui-surface3, rgba(107, 114, 128, 0.12));
  color: var(--ui-primary);
  font-size: 12px;
  font-weight: var(--fw-600, 600);
  line-height: 1.4;
}

.toast-item__close {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: none;
  border-radius: 6px;
  color: var(--ui-muted);
  background: transparent;
  cursor: pointer;
}

.toast-item__close:hover {
  color: var(--ui-ink);
  background: var(--ui-primary-soft);
}

.toast-fade-enter-active,
.toast-fade-leave-active {
  transition: opacity 0.18s ease, transform 0.18s ease;
}

.toast-fade-enter-from,
.toast-fade-leave-to {
  opacity: 0;
  transform: translateY(-6px);
}

@media (prefers-reduced-motion: reduce) {
  .toast-fade-enter-active,
  .toast-fade-leave-active {
    transition: none;
  }
}
</style>
