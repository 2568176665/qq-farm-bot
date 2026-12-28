<script setup lang="ts">
import { NTooltip } from 'naive-ui/es/tooltip'
import { onBeforeUnmount, ref, watch } from 'vue'

withDefaults(defineProps<{
  text?: string
  label?: string
}>(), { text: '', label: '查看说明' })

const show = ref(false)
const rootRef = ref<HTMLElement | null>(null)

function close() {
  show.value = false
}

function toggle() {
  show.value = !show.value
}

function onPointerEnter(event: PointerEvent) {
  if (event.pointerType !== 'touch')
    show.value = true
}

function onPointerLeave(event: PointerEvent) {
  if (event.pointerType !== 'touch')
    close()
}

function onDocumentClick(event: MouseEvent) {
  const target = event.target as Node | null
  if (rootRef.value && target && !rootRef.value.contains(target))
    close()
}

watch(show, (open) => {
  if (open)
    document.addEventListener('click', onDocumentClick)
  else
    document.removeEventListener('click', onDocumentClick)
})

onBeforeUnmount(() => {
  document.removeEventListener('click', onDocumentClick)
})
</script>

<template>
  <span ref="rootRef" class="info-tooltip" @pointerenter="onPointerEnter" @pointerleave="onPointerLeave">
    <NTooltip v-model:show="show" trigger="manual" placement="top" :delay="80">
      <template #trigger>
        <button
          type="button"
          class="info-tooltip__btn"
          :aria-label="label"
          :aria-expanded="show"
          @click.stop="toggle"
          @keydown.esc.stop="close"
        >
          <span class="i-carbon-information" aria-hidden="true" />
        </button>
      </template>
      <div class="info-tooltip__content">
        {{ text }}<slot />
      </div>
    </NTooltip>
  </span>
</template>

<style scoped>
.info-tooltip {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  vertical-align: middle;
}

.info-tooltip__btn {
  width: 22px;
  height: 22px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--ui-subtle);
  font-size: 15px;
  line-height: 1;
  cursor: pointer;
  transition: color 0.15s ease, background-color 0.15s ease;
}

.info-tooltip__btn:hover {
  color: var(--ui-primary);
  background: var(--ui-surface-soft);
}

.info-tooltip__btn:focus-visible {
  outline: 2px solid var(--ui-primary);
  outline-offset: 1px;
  color: var(--ui-primary);
}

.info-tooltip__content {
  max-width: 280px;
  font-size: 12px;
  line-height: 1.65;
  white-space: pre-wrap;
  word-break: break-word;
}

@media (prefers-reduced-motion: reduce) {
  .info-tooltip__btn {
    transition: none;
  }
}
</style>
