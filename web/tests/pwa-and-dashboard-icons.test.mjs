import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

test('PWA manifest 与所有图标文件存在且有效', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/public/manifest.webmanifest'), 'utf8'))
  assert.equal(manifest.display, 'standalone')
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 4)
  for (const icon of manifest.icons) {
    const file = path.join(ROOT, 'web/public', icon.src.replace(/^\//, ''))
    assert.ok(fs.existsSync(file), `缺少 PWA 图标: ${icon.src}`)
  }

  const html = fs.readFileSync(path.join(ROOT, 'web/index.html'), 'utf8')
  assert.match(html, /rel="manifest" href="\/manifest\.webmanifest"/)
  for (const extra of ['favicon-32.png', 'apple-touch-icon.png', 'apple-touch-icon-167.png', 'apple-touch-icon-152.png']) {
    assert.ok(fs.existsSync(path.join(ROOT, 'web/public/icons', extra)), `缺少图标: ${extra}`)
  }
})

test('首页 Dashboard 官方图标资源全部存在', () => {
  const dashboard = fs.readFileSync(path.join(ROOT, 'web/src/views/Dashboard.vue'), 'utf8')
  const matches = [...dashboard.matchAll(/\/game-config\/seed_images_named\/seed_images\/(\d+\.png)/g)]
  assert.equal(matches.length, 8)
  for (const [, name] of matches) {
    assert.ok(fs.existsSync(path.join(ROOT, 'core/src/gameConfig/seed_images_named/seed_images', name)), `缺少官方图标: ${name}`)
  }
})
