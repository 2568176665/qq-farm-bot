<script setup lang="ts">
import { useMediaQuery } from '@vueuse/core'
import { NButton } from 'naive-ui/es/button'
import { storeToRefs } from 'pinia'
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import type { GameSpace } from '@/components/space-transition'
import GameSpaceSwitch from '@/components/GameSpaceSwitch.vue'
import ThemeSwitcher from '@/components/ThemeSwitcher.vue'
import { allMenuRoutes } from '@/router/menu'
import { useAppStore } from '@/stores/app'

const route = useRoute()
const appStore = useAppStore()
const isDesktop = useMediaQuery('(min-width: 1024px)')
const { sidebarOpen, sidebarCollapsed } = storeToRefs(appStore)
const currentPage = computed(() => allMenuRoutes.find(item => item.name === route.name))
const currentSpace = computed<GameSpace>(() => route.meta.gameSpace === 'ranch' ? 'ranch' : (route.meta.gameSpace === 'restaurant' ? 'restaurant' : 'farm'))
// 农场页保持「去牧场」原位，旁边紧邻「去餐厅」；其它空间显示另外两个目标空间。
const otherSpaces = computed<GameSpace[]>(() => {
  if (currentSpace.value === 'ranch')
    return ['farm', 'restaurant']
  if (currentSpace.value === 'restaurant')
    return ['farm', 'ranch']
  return ['ranch', 'restaurant']
})
const navigationExpanded = computed(() => isDesktop.value ? !sidebarCollapsed.value : sidebarOpen.value)
const navigationToggleLabel = computed(() => navigationExpanded.value ? '收起侧栏' : '展开侧栏')
const navigationIcon = computed(() => {
  if (!isDesktop.value)
    return 'i-carbon-menu'
  return navigationExpanded.value ? 'i-carbon-side-panel-close' : 'i-carbon-side-panel-open'
})

function toggleNavigation() {
  if (isDesktop.value)
    appStore.toggleSidebarCollapsed()
  else
    appStore.toggleSidebar()
}
</script>

<template>
  <header class="page-header">
    <div class="page-heading min-w-0">
      <span v-if="currentPage" class="page-heading__icon" :class="currentPage.icon" />
      <h1 class="page-heading__title" tabindex="-1">
        {{ currentPage?.label || 'QQ农场智能助手' }}
      </h1>
    </div>
    <div class="flex shrink-0 items-center gap-1">
      <NButton quaternary circle aria-controls="app-sidebar" :aria-expanded="navigationExpanded" :aria-label="navigationToggleLabel" :title="navigationToggleLabel" @click="toggleNavigation">
        <div class="text-xl" :class="navigationIcon" />
      </NButton>
      <ThemeSwitcher />
      <div class="space-switch-group flex items-center gap-0.5 rounded-xl border border-line bg-surface1/80 p-0.5" aria-label="空间切换">
        <GameSpaceSwitch v-for="target in otherSpaces" :key="target" :target="target" />
      </div>
    </div>
  </header>
</template>

<style scoped>
.space-switch-group {
  gap: 1px;
}

.space-switch-group :deep(.game-space-switch) {
  border-radius: 9px;
  background-color: transparent !important;
  padding-inline: 10px;
}

.space-switch-group :deep(.game-space-switch:hover) {
  background-color: var(--ui-surface2) !important;
}

@media (max-width: 480px) {
  .space-switch-group :deep(.game-space-switch) {
    padding-inline: 8px;
    font-size: 12px;
  }

  .space-switch-group :deep(.n-button__content) {
    margin-left: 4px !important;
  }
}

.page-header {
  min-height: 44px;
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin: 0;
}

.page-heading {
  display: flex;
  align-items: center;
  gap: 10px;
}

.page-heading__icon {
  flex-shrink: 0;
  color: var(--ui-primary);
  font-size: 22px;
}

.page-heading__title {
  overflow: hidden;
  margin: 0;
  color: var(--text-1);
  font-size: var(--text-h1);
  font-weight: var(--fw-700);
  line-height: 1.3;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@media (max-width: 1023px) {
  .page-heading__title {
    font-size: 19px;
  }
}
</style>
