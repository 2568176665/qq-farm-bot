<script setup lang="ts">
import { NCard } from 'naive-ui/es/card'
import { NModal } from 'naive-ui/es/modal'
import { watch } from 'vue'
import BaseButton from '@/components/ui/BaseButton.vue'

const props = defineProps<{
  show: boolean
  title?: string
  message?: string
  confirmText?: string
  cancelText?: string
  type?: 'danger' | 'primary'
  isAlert?: boolean
  loading?: boolean
}>()

const emit = defineEmits<{
  (e: 'confirm'): void
  (e: 'cancel'): void
}>()

// 防止业务方尚未同步回传 loading 时的双击/连点；重新打开弹窗时重置。
const DUPLICATE_CONFIRM_INTERVAL = 500
let lastConfirmAt = 0

watch(() => props.show, (show) => {
  if (show)
    lastConfirmAt = 0
})

function handleConfirm() {
  if (props.loading)
    return
  const now = Date.now()
  if (lastConfirmAt > 0 && now - lastConfirmAt < DUPLICATE_CONFIRM_INTERVAL)
    return
  lastConfirmAt = now
  emit('confirm')
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key !== 'Enter' || event.isComposing || event.repeat || event.defaultPrevented || props.loading)
    return
  event.preventDefault()
  handleConfirm()
}

function handleShowChange(show: boolean) {
  if (!show && !props.loading)
    emit('cancel')
}
</script>

<template>
  <NModal
    :show="show"
    :mask-closable="!loading"
    :close-on-esc="!loading"
    :auto-focus="true"
    @update:show="handleShowChange"
  >
    <NCard
      class="confirm-card"
      role="dialog"
      aria-modal="true"
      :bordered="false"
      :title="title || '确认操作'"
      size="medium"
      @keydown="handleKeydown"
    >
      <p v-if="message !== ''" class="confirm-card__message">
        {{ message ?? '确定要执行此操作吗？' }}
      </p>
      <slot />
      <template #footer>
        <div class="flex justify-end gap-2">
          <BaseButton
            v-if="!isAlert"
            variant="secondary"
            :disabled="loading"
            @click="emit('cancel')"
          >
            {{ cancelText || '取消' }}
          </BaseButton>
          <BaseButton
            :variant="type === 'danger' ? 'danger' : 'primary'"
            :loading="loading"
            :disabled="loading"
            @click="handleConfirm"
          >
            {{ confirmText || '确定' }}
          </BaseButton>
        </div>
      </template>
    </NCard>
  </NModal>
</template>

<style scoped>
.confirm-card {
  width: min(420px, calc(100vw - 32px));
}

.confirm-card__message {
  margin: 0;
  white-space: pre-line;
  color: var(--n-text-color);
  line-height: 1.65;
}
</style>
