<script setup lang="ts">
/**
 * 弹窗壳：统一 NModal + NCard 的宽度档位、标题、关闭行为与内容滚动区。
 * 业务弹窗只关心内容与底部操作，不再各写一套 NModal 参数。
 */
import { NCard } from 'naive-ui/es/card'
import { NModal } from 'naive-ui/es/modal'

const props = withDefaults(defineProps<{
  show: boolean
  title?: string
  width?: 'xs' | 'sm' | 'md' | 'lg' | 'xl'
  cardClass?: string
  closable?: boolean
  maskClosable?: boolean
  closeOnEsc?: boolean
  ariaLabel?: string
}>(), {
  title: '',
  width: 'md',
  cardClass: '',
  closable: true,
  maskClosable: true,
  closeOnEsc: true,
  ariaLabel: '',
})

const emit = defineEmits<{
  (e: 'update:show', value: boolean): void
  (e: 'close'): void
}>()

function handleShowChange(value: boolean) {
  if (!value)
    emit('close')
  emit('update:show', value)
}
</script>

<template>
  <NModal
    :show="props.show"
    :mask-closable="props.maskClosable"
    :close-on-esc="props.closeOnEsc"
    :auto-focus="false"
    @update:show="handleShowChange"
  >
    <NCard
      class="base-modal"
      :class="[`base-modal--${props.width}`, props.cardClass]"
      role="dialog"
      aria-modal="true"
      :aria-label="props.ariaLabel || props.title || undefined"
      :bordered="false"
      :closable="props.closable"
      :title="props.title || undefined"
      @close="emit('close')"
    >
      <template v-if="$slots.header" #header>
        <slot name="header" />
      </template>
      <slot />
      <template v-if="$slots.footer" #footer>
        <slot name="footer" />
      </template>
    </NCard>
  </NModal>
</template>

<style scoped>
.base-modal {
  width: min(var(--base-modal-width), calc(100vw - 32px));
  max-height: 86vh;
}

.base-modal--xs {
  --base-modal-width: 360px;
}

.base-modal--sm {
  --base-modal-width: 440px;
}

.base-modal--md {
  --base-modal-width: 560px;
}

.base-modal--lg {
  --base-modal-width: 760px;
}

.base-modal--xl {
  --base-modal-width: 980px;
}

.base-modal :deep(.n-card__content) {
  max-height: 66vh;
  overflow-y: auto;
}
</style>
