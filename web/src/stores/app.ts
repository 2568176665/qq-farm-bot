import type { ResolvedTheme, ThemeMode, ThemePresetKey } from '@/styles/theme-presets'
import { useStorage } from '@vueuse/core'
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import {
  DEFAULT_THEME_MODE,
  DEFAULT_THEME_PRESET,
  isThemeMode,
  isThemePresetKey,
  resolveThemePalette,
  resolveThemePreset,
  THEME_PRESET_KEYS,
  THEME_PRESETS,
} from '@/styles/theme-presets'
import {
  applyResolvedTheme,
  getSystemPrefersDark,
  readStoredThemeMode,
  readStoredThemePreset,
  resolveTheme,
  watchSystemTheme,
  writeStoredThemeMode,
  writeStoredThemePreset,
} from '@/utils/theme'

export type { ThemeMode, ThemePresetKey }

export const useAppStore = defineStore('app', () => {
  const sidebarOpen = ref(false)
  // 活动详情有自己的标题栏，打开时布局隐藏通用页头并让活动外壳撑满内容区。
  const activityDetailOpen = ref(false)
  const spaceSwitching = ref(false)
  const sidebarCollapsed = useStorage('sidebar_collapsed', false)

  // 外观与配色只保存在浏览器本地；index.html 内联脚本在首屏渲染前应用同一存储键。
  const themeMode = ref<ThemeMode>(readStoredThemeMode())
  const themeKey = ref<ThemePresetKey>(readStoredThemePreset())
  const resolvedTheme = ref<ResolvedTheme>(resolveTheme(themeMode.value, getSystemPrefersDark()))
  const themePreset = computed(() => resolveThemePreset(themeKey.value))
  const themePalette = computed(() => resolveThemePalette(themeKey.value, resolvedTheme.value))
  const themeSwatches = computed(() => THEME_PRESET_KEYS.map(key => ({
    key,
    name: THEME_PRESETS[key].name,
    gradient: THEME_PRESETS[key][resolvedTheme.value].gradient,
  })))
  const isDark = computed(() => resolvedTheme.value === 'dark')

  let stopSystemWatch: (() => void) | null = null
  let visibilityBound = false

  function applyResolvedValue(resolved: ResolvedTheme) {
    resolvedTheme.value = resolved
    applyResolvedTheme(resolved, themeKey.value)
  }

  function refreshTheme() {
    applyResolvedValue(resolveTheme(themeMode.value, getSystemPrefersDark()))
  }

  function stopSystemListener() {
    stopSystemWatch?.()
    stopSystemWatch = null
  }

  function startSystemListener() {
    stopSystemListener()
    if (themeMode.value !== 'system')
      return
    stopSystemWatch = watchSystemTheme((prefersDark) => {
      if (themeMode.value === 'system')
        applyResolvedValue(resolveTheme('system', prefersDark))
    })
  }

  function handleVisibilityChange() {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible' && themeMode.value === 'system')
      refreshTheme()
  }

  function initTheme() {
    refreshTheme()
    startSystemListener()
    if (!visibilityBound && typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', handleVisibilityChange)
      visibilityBound = true
    }
  }

  function setThemeMode(mode: ThemeMode) {
    const next = isThemeMode(mode) ? mode : DEFAULT_THEME_MODE
    themeMode.value = next
    writeStoredThemeMode(next)
    refreshTheme()
    startSystemListener()
  }

  function setThemePreset(preset: ThemePresetKey) {
    const next = isThemePresetKey(preset) ? preset : DEFAULT_THEME_PRESET
    themeKey.value = next
    writeStoredThemePreset(next)
    applyResolvedTheme(resolvedTheme.value, next)
  }

  // 立即应用一次，保证在 main.ts 的 initTheme() 之前创建 store 也能同步色板变量。
  applyResolvedTheme(resolvedTheme.value, themeKey.value)

  function toggleSidebar() {
    sidebarOpen.value = !sidebarOpen.value
  }

  function closeSidebar() {
    sidebarOpen.value = false
  }

  function openSidebar() {
    sidebarOpen.value = true
  }

  function toggleSidebarCollapsed() {
    sidebarCollapsed.value = !sidebarCollapsed.value
  }

  return {
    themeMode,
    themeKey,
    resolvedTheme,
    themePreset,
    themePalette,
    themeSwatches,
    isDark,
    setThemeMode,
    setThemePreset,
    initTheme,
    sidebarOpen,
    sidebarCollapsed,
    activityDetailOpen,
    spaceSwitching,
    toggleSidebar,
    closeSidebar,
    openSidebar,
    toggleSidebarCollapsed,
  }
})
