import type { ResolvedTheme, ThemeMode, ThemePresetKey } from '@/styles/theme-presets'
import {
  DEFAULT_THEME_MODE,
  DEFAULT_THEME_PRESET,
  isThemeMode,
  isThemePresetKey,
  resolveThemePalette,
  THEME_CHROME_COLORS,
} from '@/styles/theme-presets'

/** 外观模式与配色持久化键。旧版的 ui_theme 存的是明暗 + 配色组合，已不再使用。 */
export const THEME_MODE_STORAGE_KEY = 'ui_theme_mode'
export const THEME_PRESET_STORAGE_KEY = 'ui_theme_preset'
export const LEGACY_THEME_STORAGE_KEY = 'ui_theme'
/** 本地 master 曾单独使用的明暗模式键，读取时迁移到 ui_theme_mode。 */
export const LEGACY_LOCAL_THEME_MODE_KEY = 'theme_mode'

export interface ThemeStorageLike {
  getItem: (key: string) => string | null
  setItem: (key: string, value: string) => void
  removeItem: (key: string) => void
}

function defaultStorage(): ThemeStorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null
  }
  catch {
    return null
  }
}

export function resolveTheme(mode: ThemeMode, prefersDark: boolean): ResolvedTheme {
  if (mode === 'dark')
    return 'dark'
  if (mode === 'light')
    return 'light'
  return prefersDark ? 'dark' : 'light'
}

export function readStoredThemeMode(storage: ThemeStorageLike | null = defaultStorage()): ThemeMode {
  if (!storage)
    return DEFAULT_THEME_MODE
  try {
    // 旧版每次启动都会写入 ui_theme；按要求统一丢弃，老用户同样默认跟随浏览器。
    storage.removeItem(LEGACY_THEME_STORAGE_KEY)
    const stored = storage.getItem(THEME_MODE_STORAGE_KEY)
    if (isThemeMode(stored))
      return stored

    const localStored = storage.getItem(LEGACY_LOCAL_THEME_MODE_KEY)
    if (isThemeMode(localStored)) {
      storage.setItem(THEME_MODE_STORAGE_KEY, localStored)
      storage.removeItem(LEGACY_LOCAL_THEME_MODE_KEY)
      return localStored
    }
    return DEFAULT_THEME_MODE
  }
  catch {
    return DEFAULT_THEME_MODE
  }
}

export function writeStoredThemeMode(
  mode: ThemeMode,
  storage: ThemeStorageLike | null = defaultStorage(),
): void {
  if (!storage || !isThemeMode(mode))
    return
  try {
    storage.setItem(THEME_MODE_STORAGE_KEY, mode)
    storage.removeItem(LEGACY_LOCAL_THEME_MODE_KEY)
  }
  catch {
    // 隐私模式或存储被禁用时继续使用当前会话内的主题。
  }
}

export function readStoredThemePreset(storage: ThemeStorageLike | null = defaultStorage()): ThemePresetKey {
  if (!storage)
    return DEFAULT_THEME_PRESET
  try {
    const stored = storage.getItem(THEME_PRESET_STORAGE_KEY)
    return isThemePresetKey(stored) ? stored : DEFAULT_THEME_PRESET
  }
  catch {
    return DEFAULT_THEME_PRESET
  }
}

export function writeStoredThemePreset(
  preset: ThemePresetKey,
  storage: ThemeStorageLike | null = defaultStorage(),
): void {
  if (!storage || !isThemePresetKey(preset))
    return
  try {
    storage.setItem(THEME_PRESET_STORAGE_KEY, preset)
  }
  catch {
    // 隐私模式或存储被禁用时继续使用当前会话内的主题。
  }
}

export function getSystemPrefersDark(
  win: Window | null = typeof window !== 'undefined' ? window : null,
): boolean {
  if (!win || typeof win.matchMedia !== 'function')
    return false
  try {
    return win.matchMedia('(prefers-color-scheme: dark)').matches
  }
  catch {
    return false
  }
}

export function applyResolvedTheme(
  resolved: ResolvedTheme,
  presetKey: ThemePresetKey = DEFAULT_THEME_PRESET,
  doc: Document | null = typeof document !== 'undefined' ? document : null,
): void {
  if (!doc?.documentElement)
    return
  const root = doc.documentElement
  const normalizedPreset = isThemePresetKey(presetKey) ? presetKey : DEFAULT_THEME_PRESET
  const palette = resolveThemePalette(normalizedPreset, resolved)
  const onPrimary = resolved === 'dark' ? '#0b0e13' : '#ffffff'

  // 现有组件的 dark: 工具类与 style.css 都依赖 html.dark，必须继续用类切换。
  root.classList.toggle('dark', resolved === 'dark')
  root.dataset.theme = resolved
  root.dataset.themePreset = normalizedPreset
  root.style.colorScheme = resolved
  root.style.setProperty('--theme-primary', palette.primary)
  root.style.setProperty('--theme-secondary', palette.secondary)
  root.style.setProperty('--theme-gradient', palette.gradient)
  // 本地组件大量使用 --ui-primary，与 --theme-primary 同步以让配色全局生效。
  root.style.setProperty('--ui-primary', palette.primary)
  root.style.setProperty('--ui-primary-soft', `color-mix(in srgb, ${palette.primary} ${resolved === 'dark' ? 16 : 12}%, transparent)`)
  root.style.setProperty('--on-primary', onPrimary)

  const meta = typeof doc.querySelector === 'function'
    ? doc.querySelector('meta[name="theme-color"]')
    : null
  meta?.setAttribute('content', THEME_CHROME_COLORS[resolved])
}

/**
 * 监听浏览器 prefers-color-scheme 变化。调用方只在 system 模式下保留监听。
 */
export function watchSystemTheme(
  onChange: (prefersDark: boolean) => void,
  win: Window | null = typeof window !== 'undefined' ? window : null,
): () => void {
  if (!win || typeof win.matchMedia !== 'function')
    return () => {}

  let media: MediaQueryList
  try {
    media = win.matchMedia('(prefers-color-scheme: dark)')
  }
  catch {
    return () => {}
  }

  const listener = (event: MediaQueryListEvent) => onChange(Boolean(event.matches))
  if (typeof media.addEventListener === 'function') {
    media.addEventListener('change', listener)
    return () => media.removeEventListener('change', listener)
  }

  // Safari < 14 只支持已废弃的 addListener / removeListener。
  const legacy = media as MediaQueryList & {
    addListener?: (listener: (event: MediaQueryListEvent) => void) => void
    removeListener?: (listener: (event: MediaQueryListEvent) => void) => void
  }
  legacy.addListener?.(listener)
  return () => legacy.removeListener?.(listener)
}
