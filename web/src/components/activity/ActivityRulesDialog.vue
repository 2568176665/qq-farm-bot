<script setup lang="ts">
import type { ActivityRulesDto } from '@/stores/activity-center'
import BaseModal from '@/components/ui/BaseModal.vue'

withDefaults(defineProps<{
  open: boolean
  rules?: ActivityRulesDto | null
  title?: string
  closeLabel?: string
}>(), {
  rules: null,
  title: '',
  closeLabel: '关闭活动说明',
})

const emit = defineEmits<{ close: [] }>()
</script>

<template>
  <BaseModal
    :show="open"
    :title="title || rules?.title || '活动说明'"
    width="lg"
    card-class="activity-rules-dialog"
    :aria-label="closeLabel"
    @close="emit('close')"
  >
      <div class="activity-rules-paper dialog-scroll">
        <slot name="guide" />
        <slot>
          <div v-if="rules?.paragraphs.length" class="activity-rules-copy">
            <p v-for="(paragraph, index) in rules.paragraphs" :key="index">
              {{ paragraph }}
            </p>
          </div>
          <p v-else class="activity-rules-empty">
            暂无活动说明
          </p>
        </slot>
      </div>
    </BaseModal>
</template>

<style scoped>
.activity-rules-dialog {
  width: min(520px, calc(100vw - 32px));
}

.activity-rules-paper {
  max-height: min(68vh, 560px);
  overflow-y: auto;
}

.activity-rules-copy {
  color: var(--ui-ink, var(--n-text-color));
  font-size: 14px;
  line-height: 1.7;
}

.activity-rules-copy p {
  margin: 0 0 12px;
  white-space: pre-line;
}

.activity-rules-copy p:first-child {
  font-weight: var(--fw-600);
}

.activity-rules-empty {
  margin: 0;
  padding: 32px 0;
  color: var(--ui-muted, var(--n-text-color-3));
  text-align: center;
}
</style>
