<script setup lang="ts">
import { NInput } from 'naive-ui/es/input'
import { computed, useAttrs, useId } from 'vue'

defineOptions({ inheritAttrs: false })

const props = defineProps<{
  id?: string
  placeholder?: string
  label?: string
  disabled?: boolean
  rows?: number
}>()

const attrs = useAttrs()
const uid = useId()
const model = defineModel<string>()
const inputId = computed(() => props.id || (typeof attrs.id === 'string' ? attrs.id : '') || uid)
const forwardedAttrs = computed(() => {
  const { id: _id, class: _class, inputProps: _inputProps, 'input-props': _kebabInputProps, ...rest } = attrs
  return rest
})
const nativeInputProps = computed(() => ({
  ...(attrs.inputProps && typeof attrs.inputProps === 'object' ? attrs.inputProps as Record<string, unknown> : {}),
  ...(attrs['input-props'] && typeof attrs['input-props'] === 'object' ? attrs['input-props'] as Record<string, unknown> : {}),
  id: inputId.value,
}))
</script>

<template>
  <div class="base-field" :class="attrs.class">
    <label v-if="label" class="base-field__label" :for="inputId">
      {{ label }}
    </label>
    <NInput
      v-model:value="model"
      v-bind="forwardedAttrs"
      :input-props="nativeInputProps"
      type="textarea"
      :rows="rows || 3"
      :placeholder="placeholder"
      :disabled="disabled"
    />
  </div>
</template>
