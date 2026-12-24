<script setup lang="ts">
import { NDropdown } from 'naive-ui/es/dropdown'
import { computed } from 'vue'
import { BUCKETS, formatHours } from '@/components/ranch/ranch-shared'

const props = withDefaults(defineProps<{
  buckets?: ReadonlyArray<{ id: number, name: string, seconds?: number | string }>
  /** 全部目标动物均已用过普通罐头：才禁用普通罐头选项。 */
  limitedCanUsed?: boolean
  /** 部分目标动物已用过普通罐头：选项保持可选并标注将喂剩余可用动物。 */
  limitedCanPartiallyUsed?: boolean
  disabled?: boolean
}>(), { buckets: () => BUCKETS, limitedCanUsed: false, limitedCanPartiallyUsed: false, disabled: false })
const emit = defineEmits<{ feed: [bucketType: 1 | 2, produceAfterFeed: boolean] }>()
const options = computed(() => props.buckets.flatMap((bucket) => {
  const bucketType: 1 | 2 = bucket.id === 7004 ? 1 : 2
  const alreadyUsed = bucketType === 2 && props.limitedCanUsed
  const partialUsed = bucketType === 2 && !alreadyUsed && props.limitedCanPartiallyUsed
  const disabled = alreadyUsed || (bucket.seconds !== undefined && Number(bucket.seconds) <= 0)
  const stock = bucket.seconds === undefined ? '' : `（剩余 ${formatHours(bucket.seconds)}）`
  const suffix = alreadyUsed ? '（已用）' : partialUsed ? `（部分动物已用过，将喂剩余可用动物）${stock}` : stock
  return [false, true].map(produceAfterFeed => ({
    key: `${bucketType}-${produceAfterFeed}`,
    label: `${bucket.name}喂养${produceAfterFeed ? '并生产' : ''}${suffix}`,
    disabled,
    bucketType,
    produceAfterFeed,
  }))
}))
const unavailable = computed(() => props.disabled || options.value.every(option => option.disabled))

function select(key: string) {
  const option = options.value.find(item => item.key === key)!
  emit('feed', option.bucketType, option.produceAfterFeed)
}
</script>

<template>
  <NDropdown trigger="click" placement="bottom" :options="options" :disabled="unavailable" @select="select">
    <slot :unavailable="unavailable" />
  </NDropdown>
</template>
