<script setup lang="ts">
import { NInput } from 'naive-ui/es/input'
import { NInputNumber } from 'naive-ui/es/input-number'
import { computed, useAttrs, useId } from 'vue'

defineOptions({ inheritAttrs: false })

const props = defineProps<{
  id?: string
  type?: string
  placeholder?: string
  label?: string
  disabled?: boolean
  clearable?: boolean
  min?: string | number
  max?: string | number
  step?: string | number
}>()

const emit = defineEmits<{
  (e: 'clear'): void
}>()

const attrs = useAttrs()
const uid = useId()
const model = defineModel<string | number>()
const inputId = computed(() => props.id || (typeof attrs.id === 'string' ? attrs.id : '') || uid)

// id 必须落在内部原生 input 上；若只透传给 NInput/NInputNumber，会落到外层 div。
const forwardedAttrs = computed(() => {
  const { id: _id, class: _class, inputProps: _inputProps, 'input-props': _kebabInputProps, ...rest } = attrs
  return rest
})
const nativeInputProps = computed(() => ({
  ...(attrs.inputProps && typeof attrs.inputProps === 'object' ? attrs.inputProps as Record<string, unknown> : {}),
  ...(attrs['input-props'] && typeof attrs['input-props'] === 'object' ? attrs['input-props'] as Record<string, unknown> : {}),
  id: inputId.value,
}))

const textValue = computed({
  get: () => model.value === undefined || model.value === null ? '' : String(model.value),
  set: (value: string) => {
    model.value = value
  },
})

const numberValue = computed<number | null>({
  get: () => {
    if (model.value === undefined || model.value === null || model.value === '')
      return null
    const value = Number(model.value)
    return Number.isFinite(value) ? value : null
  },
  set: (value) => {
    model.value = value === null ? '' : value
  },
})
</script>

<template>
  <div class="base-field" :class="attrs.class">
    <label v-if="label" class="base-field__label" :for="inputId">
      {{ label }}
    </label>
    <NInputNumber
      v-if="type === 'number'"
      v-model:value="numberValue"
      v-bind="forwardedAttrs"
      class="w-full"
      :input-props="nativeInputProps"
      :placeholder="placeholder"
      :disabled="disabled"
      :clearable="clearable"
      :min="min"
      :max="max"
      :step="step"
      @clear="emit('clear')"
    />
    <NInput
      v-else
      v-model:value="textValue"
      v-bind="forwardedAttrs"
      :input-props="nativeInputProps"
      :type="type === 'password' ? 'password' : 'text'"
      :placeholder="placeholder"
      :disabled="disabled"
      :clearable="clearable"
      :show-password-on="type === 'password' ? 'click' : undefined"
      @clear="emit('clear')"
    />
  </div>
</template>
