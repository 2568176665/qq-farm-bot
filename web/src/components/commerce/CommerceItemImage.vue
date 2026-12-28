<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

const props = withDefaults(defineProps<{
  src?: string
  alt?: string
  size?: 'sm' | 'md' | 'lg'
}>(), {
  src: '',
  alt: '',
  size: 'md',
})

const failed = ref(false)
const loaded = ref(false)
const imgRef = ref<HTMLImageElement | null>(null)
let checkTimer: ReturnType<typeof setTimeout> | undefined

function checkAlreadyLoaded() {
  if (imgRef.value && imgRef.value.complete && imgRef.value.naturalWidth > 0)
    loaded.value = true
}

watch(() => props.src, () => {
  failed.value = false
  loaded.value = false
  clearTimeout(checkTimer)
  nextTick(checkAlreadyLoaded)
  checkTimer = setTimeout(checkAlreadyLoaded, 200)
}, { immediate: true })

onMounted(() => nextTick(checkAlreadyLoaded))
onBeforeUnmount(() => clearTimeout(checkTimer))

const placeholderChar = computed(() => (props.alt || '').trim().slice(0, 1) || '图')
</script>

<template>
  <div class="item-image" :class="[`item-image--${size}`, { 'is-ready': loaded && src && !failed }]">
    <img v-if="src && !failed" ref="imgRef" :src="src" :alt="alt" @load="loaded = true" @error="failed = true">
    <span v-if="!src || failed" class="item-image__icon i-carbon-image" aria-hidden="true" />
    <span v-else-if="!loaded" class="item-image__placeholder" aria-hidden="true">
      <span class="item-image__char">{{ placeholderChar }}</span>
    </span>
  </div>
</template>

<style scoped>
.item-image {
  position: relative;
  display: grid;
  place-items: center;
  flex: none;
  overflow: hidden;
  background: color-mix(in srgb, var(--ui-surface-strong) 72%, transparent);
  border: 1px solid rgba(125, 101, 68, 0.14);
  border-radius: 8px;
}

.item-image img {
  width: 88%;
  height: 88%;
  object-fit: contain;
  image-rendering: auto;
}

.item-image__icon {
  width: 40%;
  height: 40%;
  min-width: 14px;
  min-height: 14px;
  color: var(--ui-muted);
  opacity: 0.7;
}

.item-image__placeholder {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  background: color-mix(in srgb, var(--ui-surface-strong) 94%, transparent);
  pointer-events: none;
}

.item-image__char {
  color: var(--ui-muted);
  font-size: 12px;
  font-weight: 600;
}

.item-image--sm .item-image__char {
  font-size: 10px;
}

.item-image--lg .item-image__char {
  font-size: 22px;
}


.item-image--sm {
  width: 36px;
  height: 36px;
}
.item-image--md {
  width: 64px;
  height: 64px;
}
.item-image--lg {
  width: min(100%, 148px);
  height: 0;
  padding-bottom: min(100%, 148px);
}
.item-image--lg img {
  position: absolute;
  top: 6%;
  left: 6%;
  width: 88%;
  height: 88%;
}
</style>
