import { useStorage } from '@vueuse/core'
import axios from 'axios'
import NProgress from 'nprogress'
import { createRouter, createWebHistory } from 'vue-router'
import { useAppUpdateStore } from '@/stores/app-update'
import { useToastStore } from '@/stores/toast'
import { allMenuRoutes } from './menu'
import 'nprogress/nprogress.css'

NProgress.configure({ showSpinner: false })

const CHUNK_RELOAD_STORAGE_KEY = 'qq_farm_router_chunk_reload'

/**
 * 仅允许站内以单个 `/` 开头的路径（拒绝 `//`、反斜杠变体以及回跳 `/login` 自身）。
 */
export function sanitizeInternalRedirect(raw: unknown, fallback = '/'): string {
  const value = String(Array.isArray(raw) ? raw[0] ?? '' : raw ?? '').trim()
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\'))
    return fallback
  if (value === '/login' || value.startsWith('/login?') || value.startsWith('/login#'))
    return fallback
  return value
}

function isChunkLoadError(error: unknown): boolean {
  const message = String((error as any)?.message || error || '')
  return /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Loading chunk \d+ failed|ChunkLoadError|Loading CSS chunk .* failed/i.test(message)
}

function readChunkReloadRecord(): { path: string, at: number } | null {
  try {
    const raw = sessionStorage.getItem(CHUNK_RELOAD_STORAGE_KEY)
    return raw ? JSON.parse(raw) : null
  }
  catch {
    return null
  }
}

type TokenCheckResult = 'valid' | 'unauthorized' | 'unavailable'

const adminToken = useStorage('admin_token', '')
let validatedToken = ''
let validatingPromise: Promise<TokenCheckResult> | null = null

async function ensureTokenValid(): Promise<TokenCheckResult> {
  const token = String(adminToken.value || '').trim()
  if (!token)
    return 'unauthorized'

  if (validatedToken && validatedToken === token)
    return 'valid'

  if (validatingPromise)
    return validatingPromise

  validatingPromise = axios.get('/api/auth/validate', {
    headers: { 'x-admin-token': token },
    timeout: 6000,
  }).then((res): TokenCheckResult => {
    const ok = !!(res.data && res.data.ok)
    if (ok) {
      validatedToken = token
      useAppUpdateStore().notifyBackendReachable()
      return 'valid'
    }
    return 'unauthorized'
  }).catch((err: any): TokenCheckResult => {
    const status = Number(err?.response?.status || 0)
    if (status === 401 || status === 403)
      return 'unauthorized'
    useAppUpdateStore().notifyBackendUnavailable()
    return 'unavailable'
  }).finally(() => {
    validatingPromise = null
  })

  return validatingPromise
}

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    {
      path: '/',
      component: () => import('@/layouts/DefaultLayout.vue'),
      children: allMenuRoutes.map(route => ({
        path: route.path,
        name: route.name,
        component: route.component,
        meta: route.meta,
      })),
    },
    {
      path: '/mystery-shop',
      name: 'mystery-shop',
      redirect: to => ({ name: 'game-mall', query: { ...to.query, tab: 'mystery' }, hash: to.hash }),
    },
    {
      path: '/login',
      name: 'login',
      component: () => import('@/views/Login.vue'),
    },
    {
      path: '/:pathMatch(.*)*',
      name: 'not-found',
      redirect: '/',
    },
  ],
})

router.beforeEach(async (to, _from) => {
  NProgress.start()

  if (to.name === 'login') {
    if (!adminToken.value) {
      validatedToken = ''
      return true
    }
    const result = await ensureTokenValid()
    if (result === 'valid')
      return sanitizeInternalRedirect(to.query.redirect, '') || { name: 'dashboard' }
    if (result === 'unauthorized') {
      adminToken.value = ''
      validatedToken = ''
    }
    return true
  }

  if (!adminToken.value) {
    validatedToken = ''
    return { name: 'login', query: { redirect: to.fullPath } }
  }

  const result = await ensureTokenValid()
  if (result === 'unauthorized') {
    adminToken.value = ''
    validatedToken = ''
    return { name: 'login', query: { redirect: to.fullPath } }
  }

  return true
})

router.afterEach(() => {
  NProgress.done()
  try {
    sessionStorage.removeItem(CHUNK_RELOAD_STORAGE_KEY)
  }
  catch {
    // ignore storage access errors
  }
})

router.onError((error, to) => {
  NProgress.done()

  if (!isChunkLoadError(error))
    return

  const targetPath = sanitizeInternalRedirect(to?.fullPath || `${window.location.pathname}${window.location.search}`, '/')
  const record = readChunkReloadRecord()
  const recentlyRetried = Boolean(record && record.path === targetPath && Date.now() - record.at < 60_000)

  try {
    if (!recentlyRetried) {
      sessionStorage.setItem(CHUNK_RELOAD_STORAGE_KEY, JSON.stringify({ path: targetPath, at: Date.now() }))
      useToastStore().warning('页面资源加载失败，正在刷新重试')
      window.location.href = targetPath
      return
    }
  }
  catch {
    // fall through to recoverable banner prompt
  }

  try {
    useToastStore().error('页面资源加载失败，请点击顶部刷新按钮重试')
    useAppUpdateStore().recoveryPromptVisible = true
  }
  catch {
    // pinia 未就绪时忽略全局提示，避免二次抛错
  }
})

export default router
