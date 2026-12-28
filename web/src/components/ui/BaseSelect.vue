<script setup lang="ts">
import { NSelect } from 'naive-ui/es/select'
import { computed, ref, useAttrs, useId } from 'vue'

defineOptions({ inheritAttrs: false })

const props = defineProps<{
  id?: string
  label?: string
  options?: { label: string, value: string | number, disabled?: boolean }[]
  disabled?: boolean
  placeholder?: string
  clearable?: boolean
  filterable?: boolean
}>()

const emit = defineEmits<{
  (e: 'change', value: string | number): void
}>()

const attrs = useAttrs()
const uid = useId()
const model = defineModel<string | number>()
const selectValue = computed(() => model.value ?? null)
const innerAttrs = computed(() => {
  const { class: _class, ...rest } = attrs
  return rest
})
const selectId = computed(() => props.id || (typeof attrs.id === 'string' ? attrs.id : '') || uid)
const selectRef = ref<{ focus: () => void, focusInput?: () => void } | null>(null)

function focusSelect() {
  if (props.disabled)
    return
  if (props.filterable && selectRef.value?.focusInput)
    selectRef.value.focusInput()
  else
    selectRef.value?.focus()
}

function handleLabelClick(event: MouseEvent) {
  event.preventDefault()
  focusSelect()
}

function updateValue(value: string | number | null) {
  if (value === null) {
    // clearable 清空必须同步清空 model；change 保持非空签名以兼容既有回调类型。
    model.value = undefined
    return
  }
  model.value = value
  emit('change', value)
}
</script>

<template>
  <div class="base-field" :class="attrs.class">
    <label v-if="label" class="base-field__label" :for="selectId" @click="handleLabelClick">
      {{ label }}
    </label>
    <NSelect
      ref="selectRef"
      v-bind="innerAttrs"
      :id="selectId"
      :value="selectValue"
      :options="options || []"
      :disabled="disabled"
      :placeholder="placeholder || '请选择'"
      :clearable="clearable"
      :filterable="filterable"
      @update:value="updateValue"
    />
  </div>
</template>
