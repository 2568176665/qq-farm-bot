<script setup lang="ts">
import { ref, useSlots, watch } from 'vue'

const props = withDefaults(defineProps<{
  name: string
  gid?: string | number
  avatarUrl?: string
  expanded?: boolean
  expandable?: boolean
  dimmed?: boolean
  disabled?: boolean
  toggleAriaLabel?: string
  describedBy?: string
  tagsId?: string
}>(), {
  gid: '',
  avatarUrl: '',
  expanded: false,
  expandable: true,
  dimmed: false,
  disabled: false,
  toggleAriaLabel: '',
  describedBy: undefined,
  tagsId: undefined,
})

const emit = defineEmits<{
  toggle: [event: MouseEvent]
}>()

const slots = useSlots()
const avatarFailed = ref(false)
const triggerRef = ref<HTMLButtonElement | null>(null)

watch(() => props.avatarUrl, () => {
  avatarFailed.value = false
})

function onToggle(event: MouseEvent) {
  if (!props.expandable || props.disabled)
    return
  emit('toggle', event)
}

function onChevronClick() {
  if (!props.expandable || props.disabled)
    return
  triggerRef.value?.click()
}
</script>

<template>
  <div
    class="friend-card"
    :class="{
      'is-expanded': expandable && expanded,
      'is-dimmed': dimmed,
      'is-static': !expandable,
    }"
  >
    <div class="friend-card__row">
      <button
        v-if="expandable"
        ref="triggerRef"
        type="button"
        class="friend-card__open"
        :aria-expanded="expanded"
        :aria-label="toggleAriaLabel || `${name}，展开详情`"
        :aria-describedby="describedBy"
        :disabled="disabled"
        @click="onToggle"
      >
        <span class="friend-card__avatar">
          <img
            v-if="avatarUrl && !avatarFailed"
            :src="avatarUrl"
            alt=""
            loading="lazy"
            @error="avatarFailed = true"
          >
          <span v-else class="i-carbon-user" aria-hidden="true" />
        </span>
        <span class="friend-card__main">
          <span class="friend-card__name-row">
            <strong class="friend-card__name" :title="name">{{ name }}</strong>
            <span v-if="gid !== '' && gid !== null && gid !== undefined" class="friend-card__gid">{{ gid }}</span>
            <slot name="name-extra" />
          </span>
          <span v-if="slots.tags" :id="tagsId" class="friend-card__tags">
            <slot name="tags" />
          </span>
        </span>
      </button>

      <div v-else class="friend-card__info">
        <span class="friend-card__avatar">
          <img
            v-if="avatarUrl && !avatarFailed"
            :src="avatarUrl"
            alt=""
            loading="lazy"
            @error="avatarFailed = true"
          >
          <span v-else class="i-carbon-user" aria-hidden="true" />
        </span>
        <span class="friend-card__main">
          <span class="friend-card__name-row">
            <strong class="friend-card__name" :title="name">{{ name }}</strong>
            <span v-if="gid !== '' && gid !== null && gid !== undefined" class="friend-card__gid">{{ gid }}</span>
            <slot name="name-extra" />
          </span>
          <span v-if="slots.tags" :id="tagsId" class="friend-card__tags">
            <slot name="tags" />
          </span>
        </span>
      </div>

      <div v-if="slots.actions" class="friend-card__actions">
        <slot name="actions" />
      </div>

      <span
        v-if="expandable"
        class="friend-card__chevron i-carbon-chevron-down"
        :class="{ 'is-disabled': disabled }"
        aria-hidden="true"
        @click="onChevronClick"
      />
    </div>

    <div v-if="expandable && expanded" class="friend-card__panel">
      <slot />
    </div>
  </div>
</template>

<style scoped>
.friend-card,
.friend-card__panel {
  overflow-anchor: none;
}

.friend-card {
  overflow: hidden;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface);
  box-shadow:
    inset 0 1px 0 var(--glass-highlight),
    var(--ui-shadow-sm);
  transition: border-color 0.15s ease;
}

.friend-card.is-expanded {
  border-color: color-mix(in srgb, var(--ui-primary) 32%, var(--ui-border));
}

.friend-card__row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto 20px;
  align-items: center;
  gap: 14px;
  padding: 14px 16px;
  transition: background-color 0.15s ease;
}

.friend-card.is-static .friend-card__row {
  grid-template-columns: minmax(0, 1fr) auto;
}

.friend-card:not(.is-static) .friend-card__row:hover {
  background: color-mix(in srgb, var(--ui-surface-soft) 60%, transparent);
}

.friend-card__open,
.friend-card__info {
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr);
  align-items: center;
  gap: 14px;
  min-width: 0;
  text-align: left;
}

.friend-card__open {
  cursor: pointer;
  border-radius: 10px;
}

.friend-card__open:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--ui-primary) 55%, transparent);
  outline-offset: 2px;
}

.friend-card__open:disabled {
  cursor: default;
}

.friend-card.is-dimmed .friend-card__avatar,
.friend-card.is-dimmed .friend-card__main {
  opacity: 0.5;
}

.friend-card__avatar {
  display: grid;
  width: 44px;
  height: 44px;
  overflow: hidden;
  place-items: center;
  border-radius: 14px;
  color: var(--ui-subtle);
  background: var(--ui-surface-soft);
  font-size: 20px;
}

.friend-card__avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.friend-card__main {
  min-width: 0;
}

.friend-card__name-row {
  display: flex;
  min-width: 0;
  align-items: baseline;
  gap: 8px;
}

.friend-card__name {
  min-width: 0;
  overflow: hidden;
  color: var(--ui-ink);
  font-size: 15px;
  font-weight: var(--fw-650);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.friend-card__gid {
  flex: none;
  color: var(--ui-subtle);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.friend-card__tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 6px;
}

.friend-card__actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
}

.friend-card__chevron {
  justify-self: end;
  color: var(--ui-subtle);
  font-size: 16px;
  cursor: pointer;
  transition: transform 0.2s ease;
}

.friend-card__chevron.is-disabled {
  cursor: default;
  opacity: 0.45;
}

.friend-card.is-expanded .friend-card__chevron {
  transform: rotate(180deg);
}

.friend-card__panel {
  padding: 16px;
  border-top: 1px solid var(--ui-border);
  background: color-mix(in srgb, var(--ui-surface-soft) 55%, transparent);
}

@media (max-width: 767px) {
  .friend-card__row {
    grid-template-columns: minmax(0, 1fr) 20px;
    gap: 10px 12px;
    padding: 12px;
  }

  .friend-card.is-static .friend-card__row {
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 10px;
  }

  .friend-card__open,
  .friend-card__info {
    grid-template-columns: 40px minmax(0, 1fr);
    gap: 12px;
  }

  .friend-card__avatar {
    width: 40px;
    height: 40px;
    border-radius: 12px;
  }

  .friend-card__chevron {
    grid-row: 1;
    grid-column: 2;
  }

  .friend-card:not(.is-static) .friend-card__actions {
    grid-column: 1 / -1;
    grid-row: 2;
  }

  .friend-card__panel {
    padding: 12px;
  }
}
</style>

<style>
/* 好友标签统一规格：农场与牧场复用同一套中性/语义色。 */
.f-tag {
  height: 22px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0 8px;
  border-radius: 7px;
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
  font-size: 12px;
  line-height: 1;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.f-tag img {
  width: 14px;
  height: 14px;
  object-fit: contain;
}

.f-tag > span {
  font-size: 12px;
}

.f-tag--level {
  color: var(--ui-ink);
  font-weight: var(--fw-600);
}

.f-tag--pet-unknown {
  color: var(--ui-subtle);
  background: transparent;
  box-shadow: inset 0 0 0 1px var(--ui-border);
}

.f-tag--pet-protect {
  color: var(--ui-violet);
  background: var(--ui-violet-soft);
}

.f-tag--gold {
  color: var(--ui-warning);
  background: var(--ui-warning-soft);
}

.f-tag--blocked {
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
}

.f-tag--steal {
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
  font-weight: var(--fw-600);
}

.f-tag--water,
.f-tag--produce {
  color: var(--ui-blue);
  background: var(--ui-blue-soft);
  font-weight: var(--fw-600);
}

.f-tag--weed {
  color: #8a6b1f;
  background: var(--ui-warning-soft);
  font-weight: var(--fw-600);
}

.f-tag--bug {
  color: var(--ui-danger);
  background: var(--ui-danger-soft);
  font-weight: var(--fw-600);
}

.dark .f-tag--weed {
  color: #e2c36d;
}
</style>
