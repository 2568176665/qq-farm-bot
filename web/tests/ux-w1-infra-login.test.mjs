import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import ts from 'typescript'
import { loadSource } from './load-source.mjs'

const require = createRequire(import.meta.url)
const { ref, computed } = require('vue')
const loginFile = new URL('../src/views/Login.vue', import.meta.url)

function mountLoginScript({ userStore, routeQuery = {}, routerReplace }) {
  const fullSource = readFileSync(loginFile, 'utf8')
  const script = fullSource.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)?.[1]
  assert.ok(script, 'Login.vue script setup exists')
  const source = `${script}\nmodule.exports.__vm = { username, password, error, success, loading, lockoutRemaining, rateLimitRemaining, needsPasswordChange, passwordUpdated, newPassword, confirmPassword, handleSubmit, handleChangePassword, enterAfterPasswordChange, formatLockDuration }`
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })

  const unmounts = []
  const module = { exports: {} }
  const imports = {
    vue: { ref, computed, onMounted: fn => fn(), onBeforeUnmount: fn => unmounts.push(fn) },
    'vue-router': { useRoute: () => ({ query: routeQuery }), useRouter: () => ({ replace: routerReplace }) },
    '@/api': { __esModule: true, default: { get: async () => ({ data: { ok: false } }) }, getApiErrorMessage: (e, f) => e?.error || e?.message || f },
    '@/components/ui/BaseButton.vue': { __esModule: true, default: {} },
    '@/components/ui/BaseInput.vue': { __esModule: true, default: {} },
    '@/components/ui/BrandMark.vue': { __esModule: true, default: {} },
    '@/utils/password': loadSource('utils/password.ts', {}),
    '@/stores/user': { useUserStore: () => userStore },
  }
  new Function('require', 'module', 'exports', outputText)(
    id => imports[id] || {},
    module,
    module.exports,
  )
  return { ...module.exports.__vm, unmount }
  function unmount() {
    unmounts.forEach(fn => fn())
  }
}

function withBrowserStorage(t) {
  const prevDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const prevVersion = globalThis.__APP_VERSION__
  const map = new Map()
  const storage = {
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  }
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })
  globalThis.__APP_VERSION__ = 'test'
  t.after(() => {
    if (prevDesc)
      Object.defineProperty(globalThis, 'localStorage', prevDesc)
    else
      delete globalThis.localStorage
    if (prevVersion === undefined)
      delete globalThis.__APP_VERSION__
    else
      globalThis.__APP_VERSION__ = prevVersion
  })
  return storage
}

test('router sanitizeInternalRedirect only allows single-slash internal non-login paths', () => {
  const routerSource = readFileSync(new URL('../src/router/index.ts', import.meta.url), 'utf8')
  const fnText = routerSource.match(/export function sanitizeInternalRedirect[\s\S]*?\n\}/)?.[0]?.replace('export ', '')
  assert.ok(fnText)
  const { outputText } = ts.transpileModule(fnText, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const mod = { exports: {} }
  new Function('module', 'exports', `${outputText}; module.exports.fn = sanitizeInternalRedirect`)(mod, mod.exports)
  const sanitize = mod.exports.fn
  assert.equal(sanitize('/personal?tab=pet'), '/personal?tab=pet')
  assert.equal(sanitize('//evil.com'), '/')
  assert.equal(sanitize('https://evil.com'), '/')
  assert.equal(sanitize('/\\evil.com'), '/')
  assert.equal(sanitize('/login'), '/')
  assert.equal(sanitize('javascript:alert(1)'), '/')
  assert.equal(sanitize('', '/fallback'), '/fallback')
})

test('Login redirects to safe internal redirect target after successful login', async (t) => {
  withBrowserStorage(t)
  const replaced = []
  const userStore = {
    login: async () => ({ ok: true, data: { token: 'tok', mustChangePassword: false } }),
  }
  const vm = mountLoginScript({ userStore, routeQuery: { redirect: '/personal?tab=pet' }, routerReplace: async v => replaced.push(v) })
  t.after(() => vm.unmount())
  vm.username.value = 'admin'
  vm.password.value = 'admin'
  await vm.handleSubmit()
  assert.deepEqual(replaced, ['/personal?tab=pet'])

  const evilReplaced = []
  const vm2 = mountLoginScript({ userStore, routeQuery: { redirect: '//evil.com' }, routerReplace: async v => evilReplaced.push(v) })
  t.after(() => vm2.unmount())
  vm2.username.value = 'admin'
  vm2.password.value = 'admin'
  await vm2.handleSubmit()
  assert.deepEqual(evilReplaced, ['/'])
})

test('Login lockout countdown ticks every second, shows precise minutes+seconds, and clears at zero', async (t) => {
  withBrowserStorage(t)
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] })
  let loginCalls = 0
  const userStore = {
    login: async () => {
      loginCalls++
      return { ok: false, errorType: 'locked', remainingMs: 65_000, error: '账户已被锁定，请 2 分钟后重试' }
    },
  }
  const vm = mountLoginScript({ userStore, routerReplace: async () => {} })
  t.after(() => vm.unmount())
  vm.username.value = 'admin'
  vm.password.value = 'wrong'

  await vm.handleSubmit()
  assert.equal(vm.lockoutRemaining.value, 65)
  assert.equal(vm.formatLockDuration(vm.lockoutRemaining.value), '1 分 5 秒')
  assert.doesNotMatch(vm.error.value, /分钟后解锁/)

  // 倒计时未归零时不允许重复提交
  await vm.handleSubmit()
  assert.equal(loginCalls, 1)

  t.mock.timers.tick(64_000)
  assert.equal(vm.lockoutRemaining.value, 1)
  assert.equal(vm.error.value.length > 0, true)

  t.mock.timers.tick(1_500)
  assert.equal(vm.lockoutRemaining.value, 0)
  assert.equal(vm.error.value, '')
})

test('Login mustChangePassword persists flag, shows change step, and keeps post-change notice visible', async (t) => {
  const storage = withBrowserStorage(t)
  const replaced = []
  const passwordsSeen = []
  const userStore = {
    login: async (_u, pwd) => {
      passwordsSeen.push(pwd)
      if (passwordsSeen.length === 1)
        return { ok: true, data: { token: 't1', user: { username: 'admin' }, mustChangePassword: true } }
      return { ok: true, data: { token: 't2', user: { username: 'admin' }, mustChangePassword: false } }
    },
    changePassword: async (oldPwd, newPwd) => ({ ok: true, oldPwd, newPwd }),
  }
  const vm = mountLoginScript({ userStore, routeQuery: { redirect: '/settings' }, routerReplace: async v => replaced.push(v) })
  t.after(() => vm.unmount())
  vm.username.value = 'admin'
  vm.password.value = 'admin'

  await vm.handleSubmit()
  assert.equal(vm.needsPasswordChange.value, true)
  assert.equal(storage.getItem('mustChangeAdminPassword'), '1')
  assert.equal(replaced.length, 0, 'mustChangePassword must not redirect after 500ms')

  // 复杂度不符合后端规则时拦截
  vm.newPassword.value = 'abcdef'
  vm.confirmPassword.value = 'abcdef'
  await vm.handleChangePassword()
  assert.match(vm.error.value, /至少两种/)

  vm.newPassword.value = 'newpass123'
  vm.confirmPassword.value = 'newpass123'
  await vm.handleChangePassword()

  assert.equal(vm.needsPasswordChange.value, false)
  assert.equal(vm.passwordUpdated.value, true)
  assert.equal(storage.getItem('mustChangeAdminPassword'), null)
  assert.equal(vm.success.value, '密码已更新，请尽快完成安全设置')
  assert.deepEqual(passwordsSeen, ['admin', 'newpass123'])
  assert.deepEqual(replaced, [], 'password-updated notice stays on screen until user chooses to continue')

  await vm.enterAfterPasswordChange()
  assert.deepEqual(replaced, ['/settings'])
})
