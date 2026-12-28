import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = fileURLToPath(new URL('..', import.meta.url))
const read = rel => readFileSync(path.join(root, rel), 'utf8')

test('主题配色预设相关文件已完全移除', () => {
  for (const f of [
    'src/styles/theme-presets.ts',
    'src/styles/tokens.css',
    'src/utils/theme.ts',
    'tests/theme-appearance.test.mjs',
  ]) {
    assert.equal(existsSync(path.join(root, f)), false, `${f} 不应再存在`)
  }
})

test('app store 仅保留浅色/深色/跟随系统，不再引用配色预设或内联色板覆盖', () => {
  const store = read('src/stores/app.ts')
  assert.match(store, /export type ThemeMode = 'system' \| 'light' \| 'dark'/)
  assert.match(store, /useStorage<ThemeMode>\('theme_mode', 'system'\)/)
  assert.match(store, /usePreferredDark\(\)/)
  assert.match(store, /root\.classList\.toggle\('dark', dark\)/)
  assert.match(store, /function setThemeMode\(mode: ThemeMode\)/)
  assert.doesNotMatch(store, /theme-presets|ThemePreset|themePreset|themeKey|setProperty/)
})

test('main.ts、index.html、ThemeSwitcher 与侧栏均无配色预设入口', () => {
  const main = read('src/main.ts')
  assert.doesNotMatch(main, /tokens\.css|initTheme/)

  const html = read('index.html')
  assert.match(html, /localStorage\.getItem\('theme_mode'\)/)
  assert.match(html, /localStorage\.removeItem\('ui_theme_preset'\)/)

  const switcher = read('src/components/ThemeSwitcher.vue')
  assert.match(switcher, /appStore\.setThemeMode/)
  assert.doesNotMatch(switcher, /preset|Preset/)

  const sidebar = read('src/components/Sidebar.vue')
  assert.doesNotMatch(sidebar, /theme-presets|themePreset|themeSwatches|setThemePreset/)
})
