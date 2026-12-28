<script setup lang="ts">
import type { Account } from '@/stores/account'
import type { ThemeMode, ThemePresetKey } from '@/styles/theme-presets'
import { useDateFormat, useIntervalFn, useMediaQuery, useNow } from '@vueuse/core'
import { NButton } from 'naive-ui/es/button'
import { NTooltip } from 'naive-ui/es/tooltip'
import { storeToRefs } from 'pinia'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import api, { getApiErrorMessage } from '@/api'
import AccountModal from '@/components/AccountModal.vue'
import RemarkModal from '@/components/RemarkModal.vue'
import BrandMark from '@/components/ui/BrandMark.vue'
import { useModalA11y } from '@/composables/use-modal-a11y'
import { useCopyFeedback } from '@/composables/useCopyFeedback'
import { useUnsavedEditGuard } from '@/composables/useUnsavedEditGuard'
import { getSpaceMenu } from '@/router/menu'
import { getPlatformClass, getPlatformLabel, useAccountStore } from '@/stores/account'
import { useAppStore } from '@/stores/app'
import { useAppUpdateStore } from '@/stores/app-update'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'
import { useUserStore } from '@/stores/user'
import { THEME_MODE_OPTIONS } from '@/styles/theme-presets'

const accountStore = useAccountStore()
const statusStore = useStatusStore()
const appStore = useAppStore()
const appUpdateStore = useAppUpdateStore()
const userStore = useUserStore()
const toast = useToastStore()
const route = useRoute()
const router = useRouter()
const isDesktop = useMediaQuery('(min-width: 1024px)')
const { accounts, currentAccount, loading: accountsLoading, accountsError } = storeToRefs(accountStore)
const { status, realtimeConnected, realtimeReconnectCount } = storeToRefs(statusStore)
const { reconnecting: panelReconnecting } = storeToRefs(appUpdateStore)
const { sidebarOpen, sidebarCollapsed } = storeToRefs(appStore)
const isSidebarCollapsed = computed(() => isDesktop.value && sidebarCollapsed.value)
const editIconClass = 'i-carbon-edit'
const sidebarTooltipTheme = {
  color: 'rgba(31, 43, 35, 0.94)',
  textColor: '#ffffff',
  borderRadius: '9px',
  boxShadow: '0 8px 24px rgba(30, 45, 35, 0.18)',
  padding: '8px 10px',
}

type Flyout = 'account' | 'user' | 'theme' | 'token'
const flyout = ref<Flyout | null>(null)
const sidebar = ref<HTMLElement | null>(null)
const accountSearch = ref<HTMLInputElement | null>(null)
const accountQuery = ref('')
const matches = computed(() => {
  const query = accountQuery.value.trim().toLowerCase()
  if (!query)
    return accounts.value
  return accounts.value.filter(acc => [acc.nick, acc.name, acc.uin, acc.id]
    .some(field => String(field ?? '').toLowerCase().includes(query)))
})
const mobileOpen = computed(() => !isDesktop.value && sidebarOpen.value)
const mobileNav = useModalA11y(sidebar, () => mobileOpen.value, appStore.closeSidebar)
const showAccountModal = ref(false)
const showRemarkModal = ref(false)
useUnsavedEditGuard(computed(() => showAccountModal.value || showRemarkModal.value))
const tokenVisible = ref(false)
const tokenCopyFailed = ref(false)
const tokenPlainInput = ref<HTMLInputElement | null>(null)
const { copied: tokenCopied, copy: copyText } = useCopyFeedback()
const accountToEdit = ref<any>(null)
const wsErrorNotifiedAt = ref<Record<string, number>>({})
const accountAvatarErrors = ref<Set<string>>(new Set())
const userAvatar = computed(() => String(userStore.avatar || '').trim())
const failedUserAvatar = ref('')

function handleUserAvatarError(event: Event) {
  const failedSource = (event.target as HTMLImageElement).getAttribute('src')
  if (failedSource === userAvatar.value)
    failedUserAvatar.value = failedSource
}

const systemConnected = ref(true)
const serverUptimeBase = ref(0)
const serverVersion = ref('')
const lastPingTime = ref(Date.now())
const now = useNow({ interval: 1000 })
const formattedTime = useDateFormat(now, 'YYYY-MM-DD HH:mm:ss')

async function checkConnection() {
  try {
    const res = await api.get('/api/ping', { skipErrorToast: true } as any)
    systemConnected.value = true
    if (res.data.ok && res.data.data) {
      if (res.data.data.uptime) {
        serverUptimeBase.value = res.data.data.uptime
        lastPingTime.value = Date.now()
      }
      if (res.data.data.version) {
        serverVersion.value = res.data.data.version
      }
    }
    const accountRef = currentAccount.value?.id || currentAccount.value?.uin
    if (accountRef) {
      statusStore.connectRealtime(String(accountRef))
    }
  }
  catch {
    systemConnected.value = false
  }
}

async function refreshStatusFallback() {
  if (realtimeConnected.value)
    return

  const accountRef = currentAccount.value?.id || currentAccount.value?.uin
  if (accountRef) {
    await statusStore.fetchStatus(String(accountRef))
  }
}

async function handleAccountSaved() {
  await accountStore.fetchAccounts()
  await refreshStatusFallback()
  showAccountModal.value = false
  showRemarkModal.value = false
}

function openRemarkModal(acc: any) {
  accountToEdit.value = acc
  showRemarkModal.value = true
  closeFlyouts()
}

onMounted(() => {
  accountStore.fetchAccounts()
  checkConnection()
  // 获取当前用户信息
  userStore.fetchUserInfo()
})

onBeforeUnmount(() => {
  statusStore.disconnectRealtime()
})

const platform = computed(() => getPlatformLabel(currentAccount.value?.platform))

function getAccountAvatar(account: any) {
  if (!account)
    return ''
  const accountId = String(account.id || '')
  const liveAccountId = String(status.value?.accountId || '')
  const liveAvatar = accountId && accountId === liveAccountId
    ? String(status.value?.status?.avatarUrl || '').trim()
    : ''
  return liveAvatar || String(account.avatar || '').trim()
}

function closeFlyouts() {
  flyout.value = null
  tokenVisible.value = false
  tokenCopyFailed.value = false
  accountQuery.value = ''
}

function selectTokenPlainText() {
  tokenPlainInput.value?.focus()
  tokenPlainInput.value?.select()
}

async function toggleTokenPlainText() {
  tokenVisible.value = !tokenVisible.value
  if (tokenVisible.value) {
    await nextTick()
    selectTokenPlainText()
  }
}

async function retryFetchAccounts() {
  if (accountsLoading.value)
    return
  await accountStore.fetchAccounts()
}

async function toggleFlyout(name: Flyout) {
  const closing = flyout.value === name
  closeFlyouts()
  if (!closing) {
    flyout.value = name
    if (name === 'account') {
      await nextTick()
      accountSearch.value?.focus()
    }
  }
}

function selectThemeMode(mode: ThemeMode) {
  appStore.setThemeMode(mode)
}

function selectThemePreset(preset: ThemePresetKey) {
  appStore.setThemePreset(preset)
}

function dismissFlyout() {
  sidebar.value?.querySelector<HTMLElement>('[aria-expanded="true"]')?.focus()
  closeFlyouts()
}

function onSidebarKey(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing)
    return
  if (event.key === 'Escape' && flyout.value) {
    event.preventDefault()
    dismissFlyout()
  }
  else if (mobileOpen.value) {
    mobileNav.onKeydown(event)
  }
}

function selectMatch(event: KeyboardEvent) {
  if (event.isComposing || matches.value.length !== 1 || !matches.value[0])
    return
  event.preventDefault()
  selectAccount(matches.value[0])
}

function canShowAccountAvatar(account: any) {
  const accountId = String(account?.id || '')
  return !!getAccountAvatar(account) && !accountAvatarErrors.value.has(accountId)
}

function handleAccountAvatarError(account: any) {
  const accountId = String(account?.id || '')
  if (accountId)
    accountAvatarErrors.value.add(accountId)
}

useIntervalFn(checkConnection, 30000)
useIntervalFn(refreshStatusFallback, 10000)

watch(() => currentAccount.value?.id || currentAccount.value?.uin || '', () => {
  const accountRef = currentAccount.value?.id || currentAccount.value?.uin
  statusStore.connectRealtime(String(accountRef || ''))
  refreshStatusFallback()
}, { immediate: true })

watch(
  () => [status.value?.accountId, status.value?.status?.avatarUrl] as const,
  ([accountId, avatar]) => {
    const normalizedId = String(accountId || '')
    const normalizedAvatar = String(avatar || '').trim()
    if (!normalizedId || !normalizedAvatar)
      return
    accountStore.syncAccountAvatar(normalizedId, normalizedAvatar)
    accountAvatarErrors.value.delete(normalizedId)
  },
)

watch(() => status.value?.wsError, (wsError: any) => {
  if (!wsError || Number(wsError.code) !== 400 || !currentAccount.value)
    return

  const errAt = Number(wsError.at) || 0
  const accId = String(currentAccount.value.id || currentAccount.value.uin || '')
  const lastNotified = wsErrorNotifiedAt.value[accId] || 0
  if (errAt <= lastNotified)
    return

  wsErrorNotifiedAt.value[accId] = errAt
  accountToEdit.value = currentAccount.value
  showAccountModal.value = true
}, { deep: true })

const uptime = computed(() => {
  const diff = Math.floor(serverUptimeBase.value + (now.value.getTime() - lastPingTime.value) / 1000)
  const h = Math.floor(diff / 3600)
  const m = Math.floor((diff % 3600) / 60)
  const s = diff % 60
  return `${h}h ${m}m ${s}s`
})

const displayName = computed(() => {
  const acc = currentAccount.value
  if (!acc)
    return '选择账号'

  // 1. 优先显示实时状态中的昵称 (如果有且不是未登录)
  const liveName = status.value?.status?.name
  if (liveName && liveName !== '未登录') {
    // 如果有备注，显示为"昵称（备注）"
    if (acc.name && acc.name !== liveName) {
      return `${liveName} (${acc.name})`
    }
    return liveName
  }

  // 2. 其次显示账号存储的备注名称 (name)
  if (acc.name) {
    // 如果有同步的昵称，显示为"昵称（备注）"
    if (acc.nick && acc.nick !== acc.name) {
      return `${acc.nick} (${acc.name})`
    }
    return acc.name
  }

  // 3. 显示同步的昵称 (nick)
  if (acc.nick)
    return acc.nick

  // 4. 最后显示UIN
  return acc.uin
})

watch(realtimeReconnectCount, (count) => {
  if (count <= 0)
    return
  void checkConnection()
  void accountStore.fetchAccounts()
})

const connectionStatus = computed(() => {
  if (panelReconnecting.value) {
    return {
      text: '正在重连',
      color: 'bg-warning-soft0',
      pulse: true,
    }
  }

  if (!systemConnected.value) {
    return {
      text: '系统离线',
      color: 'bg-danger-soft0',
      pulse: false,
    }
  }

  if (!currentAccount.value?.id) {
    return {
      text: '请添加账号',
      color: 'bg-surface3',
      pulse: false,
    }
  }

  const runtimeState = String(currentAccount.value?.runtimeState || '')
  if (runtimeState === 'logging_in') {
    return {
      text: '登录中…',
      color: 'bg-warning',
      pulse: true,
    }
  }
  if (runtimeState === 'relogin_waiting') {
    const deadline = Number(currentAccount.value?.reloginAt)
    const seconds = Number.isFinite(deadline) ? Math.max(0, Math.ceil((deadline - now.value.getTime()) / 1000)) : 0
    return {
      text: seconds > 0 ? `等待重登（${seconds}s）` : '自动重登中',
      color: 'bg-warning',
      pulse: true,
    }
  }
  if (runtimeState === 'stopping') {
    return {
      text: '停止中…',
      color: 'bg-warning',
      pulse: true,
    }
  }

  const isConnected = status.value?.connection?.connected
  if (isConnected) {
    return {
      text: '运行中',
      color: 'bg-success-soft0',
      pulse: true,
    }
  }

  return {
    text: '未连接',
    color: 'bg-surface3',
    pulse: false,
  }
})

const canManualRelogin = computed(() =>
  connectionStatus.value.text === '未连接'
  && !['logging_in', 'relogin_waiting'].includes(String(currentAccount.value?.runtimeState || '')),
)

const navItems = computed(() => {
  return getSpaceMenu(route.meta.gameSpace === 'ranch')
    .map(item => ({
      path: item.path ? `/${item.path}` : '/',
      label: item.label,
      icon: item.icon,
    }))
})

function selectAccount(acc: Account) {
  accountStore.setCurrentAccount(acc)
  dismissFlyout()
  if (mobileOpen.value)
    appStore.closeSidebar()
}

const version = __APP_VERSION__

watch(
  () => route.path,
  () => {
    // Close sidebar on route change (mobile only)
    if (window.innerWidth < 1024)
      appStore.closeSidebar()
  },
)

watch([isSidebarCollapsed, sidebarOpen, isDesktop, () => route.path], closeFlyouts)

async function handleLogout() {
  closeFlyouts()
  try {
    await userStore.logout()
    await router.replace('/login')
  }
  catch (e) {
    // userStore.logout 在 finally 中已清除本地 token，此时本地已是登出态，必须到达登录页。
    if (!userStore.token) {
      await router.replace('/login')
      toast.warning('已清除本地登录状态，请重新登录')
    }
    else {
      toast.error(getApiErrorMessage(e, '退出登录失败，请稍后重试'))
    }
  }
}

async function copyToken() {
  const tokenValue = userStore.token
  if (!tokenValue) {
    toast.warning('当前未登录，没有可复制的 Token')
    return
  }

  try {
    await copyText(tokenValue)
    tokenCopyFailed.value = false
    toast.success('Token 已复制')
  }
  catch (e) {
    console.error('复制失败', e)
    // 自动复制失败时展开完整明文并选中输入框内容，方便手动 Ctrl+C。
    tokenCopyFailed.value = true
    tokenVisible.value = true
    toast.warning('自动复制失败，已展开完整令牌，请按 Ctrl+C 复制')
    await nextTick()
    selectTokenPlainText()
  }
}
</script>

<template>
  <aside
    id="app-sidebar"
    ref="sidebar"
    tabindex="-1"
    :inert="!isDesktop && !sidebarOpen"
    class="app-sidebar fixed inset-y-0 left-0 z-50 h-full w-[var(--sidebar-w)] flex shrink-0 flex-col lg:static lg:translate-x-0"
    :class="[ sidebarOpen ? 'translate-x-0' : '-translate-x-full', { 'is-collapsed': isSidebarCollapsed }, ]"
    aria-label="主导航"
    @keydown="onSidebarKey"
  >
    <!-- Brand -->
    <div class="sidebar-brand h-15 flex items-center justify-between px-4">
      <NTooltip :disabled="!isSidebarCollapsed" placement="right" :show-arrow="false" :theme-overrides="sidebarTooltipTheme">
        <template #trigger>
          <div class="sidebar-brand__identity min-w-0 flex items-center gap-2.5">
            <BrandMark class="brand-mark" :size="28" />
            <span v-show="!isSidebarCollapsed" class="min-w-0 truncate text-sm font-display font-semibold">
              QQ{{ route.meta.gameSpace === 'ranch' ? '牧场' : '农场' }}智能助手
            </span>
          </div>
        </template>
        QQ{{ route.meta.gameSpace === 'ranch' ? '牧场' : '农场' }}智能助手
      </NTooltip>
      <!-- Mobile Close Button -->
      <NButton
        class="lg:hidden"
        quaternary
        circle
        aria-label="关闭侧栏"
        @click="appStore.closeSidebar"
      >
        <div class="i-carbon-close text-xl" />
      </NButton>
    </div>

    <!-- User Info -->
    <div class="sidebar-section border-b border-line p-4">
      <div class="group relative">
        <NTooltip
          :disabled="!isSidebarCollapsed || flyout === 'user'"
          placement="right"
          :show-arrow="false"
          :theme-overrides="sidebarTooltipTheme"
        >
          <template #trigger>
            <button
              type="button"
              class="sidebar-control w-full flex items-center justify-between px-3 py-2.5 outline-none transition-colors duration-150"
              style="--focus-ring: var(--theme-primary)"
              :aria-expanded="flyout === 'user'"
              :aria-label="isSidebarCollapsed ? `管理员：${userStore.username || '未登录'}` : undefined"
              @click="toggleFlyout('user')"
            >
              <div class="flex items-center gap-3 overflow-hidden">
                <div class="farm-avatar-ring relative h-9 w-9 shrink-0 overflow-hidden rounded-full shadow-2" style="background: var(--ui-primary-fill); padding: 2px;">
                  <div class="admin-avatar h-full w-full flex items-center justify-center overflow-hidden rounded-full bg-surface3">
                    <img
                      v-if="userAvatar && userAvatar !== failedUserAvatar"
                      :key="userAvatar"
                      :src="userAvatar"
                      alt=""
                      class="h-full w-full object-cover"
                      @error="handleUserAvatarError"
                    >
                    <span v-else class="i-carbon-user-avatar text-xl text-ink-3" aria-hidden="true" />
                  </div>
                  <div class="admin-star absolute z-10 h-4 w-4 flex items-center justify-center rounded-full text-[8px] shadow-1 -right-1 -top-1">
                    <span>&#9733;</span>
                  </div>
                </div>
                <div v-show="!isSidebarCollapsed" class="min-w-0 flex flex-col items-start">
                  <span class="font-body w-full truncate text-left text-sm font-medium">
                    {{ userStore.username || '未登录' }}
                  </span>
                  <div class="mt-0.5 flex items-center gap-1.5">
                    <span
                      class="admin-badge rounded-lg px-1.5 py-0.2 text-[10px] leading-tight font-medium"
                    >
                      超级管理员
                    </span>
                  </div>
                </div>
              </div>
              <div
                v-show="!isSidebarCollapsed"
                class="i-carbon-chevron-down text-ink-3 transition-transform duration-200"
                :class="{ 'rotate-180': flyout === 'user' }"
              />
            </button>
          </template>
          <div class="sidebar-tooltip-content">
            <strong>{{ userStore.username || '未登录' }}</strong>
            <span>超级管理员 · 点击查看账户菜单</span>
          </div>
        </NTooltip>

        <!-- User Dropdown Menu -->
        <div
          v-if="flyout === 'user'"
          class="sidebar-dropdown absolute left-0 right-0 top-full z-50 mt-2 overflow-hidden py-1"
        >
          <div class="border-b border-line px-4 py-2">
            <div class="text-sm text-ink font-medium dark:text-white">
              {{ userStore.username }}
            </div>
            <div class="text-xs text-ink-3">
              超级管理员
            </div>
          </div>
          <div class="py-1">
            <NButton
              class="sidebar-menu-button"

              quaternary block
              type="error"
              @click="handleLogout"
            >
              <div class="i-carbon-logout" />
              <span>退出登录</span>
            </NButton>
          </div>
        </div>
      </div>
    </div>

    <!-- Account Selector -->
    <div class="sidebar-section border-b border-line p-4">
      <div class="group relative">
        <NTooltip
          :disabled="!isSidebarCollapsed || flyout === 'account'"
          placement="right"
          :show-arrow="false"
          :theme-overrides="sidebarTooltipTheme"
        >
          <template #trigger>
            <button
              type="button"
              class="sidebar-control w-full flex items-center justify-between px-3 py-2.5 outline-none transition-colors duration-150"
              :aria-expanded="flyout === 'account'"
              :aria-label="isSidebarCollapsed ? `农场账号：${displayName}` : undefined"
              @click="toggleFlyout('account')"
            >
              <div class="flex items-center gap-3 overflow-hidden">
                <div class="h-8 w-8 flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-surface3 shadow-1 ring-2 ring-success/50">
                  <img
                    v-if="canShowAccountAvatar(currentAccount)"
                    :src="getAccountAvatar(currentAccount)"
                    class="h-full w-full object-cover"
                    @error="handleAccountAvatarError(currentAccount)"
                  >
                  <div v-else class="i-carbon-user text-ink-3" />
                </div>
                <div v-show="!isSidebarCollapsed" class="min-w-0 flex flex-col items-start">
                  <span class="font-body w-full truncate text-left text-sm font-medium">
                    {{ displayName }}
                  </span>
                  <div class="mt-0.5 flex items-center gap-1.5">
                    <span
                      v-if="platform"
                      class="rounded-lg px-1.5 py-0.2 text-[10px] leading-tight font-medium"
                      :class="getPlatformClass(currentAccount?.platform)"
                    >
                      {{ platform }}
                    </span>
                    <span class="truncate text-xs text-ink-3">
                      {{ currentAccount?.uin || currentAccount?.id || '未选择' }}
                    </span>
                  </div>
                </div>
              </div>
              <div
                v-show="!isSidebarCollapsed"
                class="i-carbon-chevron-down text-ink-3 transition-transform duration-200"
                :class="{ 'rotate-180': flyout === 'account' }"
              />
            </button>
          </template>
          <div class="sidebar-tooltip-content">
            <strong>{{ displayName }}</strong>
            <span>{{ platform || '未选择平台' }} · {{ currentAccount?.uin || currentAccount?.id || '未选择账号' }}</span>
          </div>
        </NTooltip>

        <!-- Dropdown Menu -->
        <div
          v-if="flyout === 'account'"
          class="sidebar-dropdown absolute left-0 right-0 top-full z-50 mt-2 overflow-hidden py-1"
        >
          <div v-if="accounts.length > 1" class="px-2 py-1">
            <input
              ref="accountSearch"
              v-model="accountQuery"
              type="search"
              aria-label="搜索账号"
              placeholder="昵称、备注或账号"
              class="w-full border border-line rounded-lg bg-surface1 px-2 py-2 text-sm text-ink"
              @keydown.enter="selectMatch"
            >
          </div>
          <div class="custom-scrollbar max-h-60 overflow-y-auto px-1">
            <template v-if="matches.length">
              <div
                v-for="acc in matches"
                :key="acc.id || acc.uin"
                class="flex items-center rounded-xl pr-1 transition-colors hover:bg-surface2 dark:hover:bg-surface3"
                :class="{ 'bg-success-soft ': currentAccount?.id === acc.id }"
                :style="{ backgroundColor: currentAccount?.id === acc.id ? 'color-mix(in srgb, var(--theme-primary) 10%, transparent)' : undefined }"
              >
                <button type="button" class="min-w-0 flex flex-1 items-center gap-3 px-3 py-2" :aria-current="currentAccount?.id === acc.id" @click="selectAccount(acc)">
                  <div class="h-6 w-6 flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-surface3 shadow-1">
                    <img
                      v-if="canShowAccountAvatar(acc)"
                      :src="getAccountAvatar(acc)"
                      class="h-full w-full object-cover"
                      @error="handleAccountAvatarError(acc)"
                    >
                    <div v-else class="i-carbon-user text-ink-3" />
                  </div>
                  <div class="min-w-0 flex flex-1 flex-col items-start">
                    <span class="w-full truncate text-left text-sm font-medium">
                      {{ acc.nick && acc.name && acc.nick !== acc.name ? `${acc.nick} (${acc.name})` : acc.name || acc.nick || acc.uin }}
                    </span>
                    <div class="flex items-center gap-1.5">
                      <span
                        v-if="getPlatformLabel(acc.platform)"
                        class="rounded-lg px-1.5 py-0.2 text-[10px] leading-tight font-medium"
                        :class="getPlatformClass(acc.platform)"
                      >
                        {{ getPlatformLabel(acc.platform) }}
                      </span>
                      <span class="text-xs text-ink-3">{{ acc.uin || acc.id }}</span>
                    </div>
                  </div>
                  <div v-if="currentAccount?.id === acc.id" class="i-carbon-checkmark" :style="{ color: 'var(--theme-primary)' }" />
                </button>
                <NButton quaternary circle size="tiny" title="修改备注" :aria-label="`修改备注 ${acc.name || acc.nick || acc.uin || acc.id}`" @click="openRemarkModal(acc)">
                  <div :class="editIconClass" />
                </NButton>
              </div>
            </template>
            <div v-else-if="accounts.length" class="px-4 py-3 text-center text-sm text-ink-3">
              没有匹配的账号
            </div>
            <div v-else-if="accountsLoading" class="px-4 py-3 text-center text-sm text-ink-3" role="status">
              账号加载中…
            </div>
            <div v-else-if="accountsError" class="flex flex-col items-center gap-2 px-4 py-3 text-center" role="alert">
              <span class="text-xs text-danger">{{ accountsError }}</span>
              <NButton size="tiny" type="primary" secondary :loading="accountsLoading" @click="retryFetchAccounts">
                重试
              </NButton>
            </div>
            <div v-else class="px-4 py-3 text-center text-sm text-ink-3">
              暂无账号
            </div>
          </div>
          <div class="mt-1 border-t border-line px-1 pt-1">
            <NButton
              class="sidebar-menu-button"

              quaternary block
              type="primary"
              @click="showAccountModal = true; closeFlyouts()"
            >
              <div class="i-carbon-add" />
              <span>添加账号</span>
            </NButton>
            <router-link
              :to="{ path: '/settings', query: { tab: 'account' } }"
              class="account-dropdown-action"
              @click="closeFlyouts()"
            >
              <div class="i-carbon-add-alt" />
              <span>管理账号</span>
            </router-link>
          </div>
        </div>
      </div>

      <!-- Re-login prompt when account is stopped/disconnected (not while logging in or waiting to relogin) -->
      <button
        v-if="canManualRelogin"
        type="button"
        aria-label="重新登录"
        class="sidebar-relogin-btn mt-2 w-full flex items-center gap-2 rounded-xl px-3 py-2 text-sm transition-colors font-medium"
        @click="accountToEdit = currentAccount; showAccountModal = true; closeFlyouts()"
      >
        <div class="i-carbon-renew shrink-0 text-base" />
        <span v-show="!isSidebarCollapsed">重新登录</span>
      </button>
    </div>

    <!-- Navigation -->
    <nav class="sidebar-nav flex-1 overflow-y-auto px-3 py-4 space-y-1">
      <NTooltip
        v-for="item in navItems"
        :key="item.path"
        :disabled="!isSidebarCollapsed"
        placement="right"
        :show-arrow="false"
        :theme-overrides="sidebarTooltipTheme"
      >
        <template #trigger>
          <router-link
            :to="item.path"
            class="sidebar-nav__link group flex items-center gap-3 rounded-lg px-3 py-2.5 transition-colors duration-150"
            :active-class="item.path === '/' ? '' : 'font-medium'"
            :style="{
              color: 'var(--theme-text)',
              opacity: '0.85',
            }"
            :data-nav="item.path"
            :aria-label="isSidebarCollapsed ? item.label : undefined"
          >
            <span class="nav-icon" :class="item.icon" />
            <span v-show="!isSidebarCollapsed" class="font-body">{{ item.label }}</span>
          </router-link>
        </template>
        {{ item.label }}
      </NTooltip>
    </nav>

    <!-- Token Display (All Users) -->
    <div v-if="userStore.token" class="sidebar-token relative border-t border-line px-3 py-2">
      <NTooltip
        :disabled="!isSidebarCollapsed || flyout === 'token'"
        placement="right"
        :show-arrow="false"
        :theme-overrides="sidebarTooltipTheme"
      >
        <template #trigger>
          <button
            type="button"
            class="sidebar-token__trigger w-full flex items-center justify-between rounded-xl px-3 py-2 transition-colors hover:bg-surface2 dark:hover:bg-surface3"
            :aria-expanded="flyout === 'token'"
            :aria-label="isSidebarCollapsed ? '面板访问令牌' : undefined"
            @click="toggleFlyout('token')"
          >
            <div class="flex items-center gap-2">
              <div class="i-carbon-password text-base" :style="{ color: 'var(--theme-primary)' }" />
              <span v-show="!isSidebarCollapsed" class="text-xs text-ink-3 font-medium">面板访问令牌</span>
            </div>
            <div
              v-show="!isSidebarCollapsed"
              class="i-carbon-chevron-down text-ink-3 transition-transform duration-200"
              :class="{ 'rotate-180': flyout === 'token' }"
            />
          </button>
        </template>
        <div class="sidebar-tooltip-content">
          <strong>面板访问令牌（Token）</strong>
          <span>调用接口时鉴权使用的凭证，点击查看或复制</span>
        </div>
      </NTooltip>
      <div
        v-show="flyout === 'token'"
        class="sidebar-token__details px-1 pt-2"
      >
        <div class="mb-1 px-1 text-[11px] leading-snug text-ink-3">
          用于接口请求鉴权的访问令牌（x-admin-token）
        </div>
        <div class="token-field" :class="{ 'is-revealed': tokenVisible }">
          <input
            v-if="tokenVisible"
            ref="tokenPlainInput"
            type="text"
            readonly
            :value="userStore.token"
            class="token-field__input"
            aria-label="完整访问令牌明文"
            @focus="selectTokenPlainText"
            @click="selectTokenPlainText"
          >
          <code v-else class="token-field__value">
            ••••••••••••••••
          </code>
          <button
            type="button"
            class="token-field__action"
            :title="tokenVisible ? '隐藏 Token' : '显示完整 Token'"
            :aria-label="tokenVisible ? '隐藏 Token' : '显示完整 Token'"
            @click="toggleTokenPlainText"
          >
            <span :class="tokenVisible ? 'i-carbon-view-off' : 'i-carbon-view'" />
          </button>
          <button
            type="button"
            class="token-field__action"
            :class="{ 'is-done': tokenCopied }"
            :title="tokenCopied ? '已复制' : '复制 Token'"
            :aria-label="tokenCopied ? '已复制' : '复制 Token'"
            @click="copyToken"
          >
            <span :class="tokenCopied ? 'i-carbon-checkmark' : 'i-carbon-copy'" />
          </button>
        </div>
        <p v-if="tokenCopyFailed && tokenVisible" class="mt-1.5 px-1 text-[11px] leading-snug text-warning">
          已显示完整令牌并选中，按 Ctrl+C（Mac 按 ⌘C）即可复制
        </p>
      </div>
    </div>

    <!-- Appearance & Color Presets -->
    <div class="sidebar-theme relative border-t border-line px-3 py-2">
      <NTooltip
        :disabled="!isSidebarCollapsed || flyout === 'theme'"
        placement="right"
        :show-arrow="false"
        :theme-overrides="sidebarTooltipTheme"
      >
        <template #trigger>
          <button
            type="button"
            class="sidebar-theme__trigger w-full flex items-center justify-between rounded-xl px-3 py-2 transition-colors hover:bg-surface2 dark:hover:bg-surface3"
            :aria-expanded="flyout === 'theme'"
            :aria-label="isSidebarCollapsed ? '外观与配色' : undefined"
            @click="toggleFlyout('theme')"
          >
            <div class="flex items-center gap-2">
              <div class="i-carbon-color-palette text-base" :style="{ color: 'var(--theme-primary)' }" />
              <span v-show="!isSidebarCollapsed" class="text-xs text-ink-3 font-medium">外观与配色</span>
            </div>
            <div v-show="!isSidebarCollapsed" class="flex items-center gap-1.5">
              <span
                class="h-2.5 w-2.5 rounded-full"
                :style="{ background: 'var(--theme-gradient)' }"
                aria-hidden="true"
              />
              <span class="text-xs text-ink-3">{{ appStore.themePreset.name }}</span>
              <div
                class="i-carbon-chevron-down text-ink-3 transition-transform duration-200"
                :class="{ 'rotate-180': flyout === 'theme' }"
              />
            </div>
          </button>
        </template>
        <div class="sidebar-tooltip-content">
          <strong>外观与配色</strong>
          <span>{{ appStore.themePreset.name }} · {{ appStore.resolvedTheme === 'dark' ? '暗色' : '亮色' }}</span>
        </div>
      </NTooltip>

      <div
        v-show="flyout === 'theme'"
        class="theme-panel sidebar-dropdown absolute bottom-full left-0 right-0 z-50 mb-2 p-3"
        role="dialog"
        aria-label="外观与配色设置"
      >
        <div class="theme-popover-title">
          外观
        </div>
        <div role="group" aria-label="外观模式" class="theme-mode-list">
          <button
            v-for="option in THEME_MODE_OPTIONS"
            :key="option.value"
            type="button"
            class="theme-mode-option"
            :class="{ 'is-active': appStore.themeMode === option.value }"
            :aria-pressed="appStore.themeMode === option.value"
            @click="selectThemeMode(option.value)"
          >
            <span class="theme-mode-icon" :class="option.icon" aria-hidden="true" />
            <span class="theme-mode-label">{{ option.label }}</span>
            <span v-if="appStore.themeMode === option.value" class="theme-mode-check i-carbon-checkmark" />
          </button>
        </div>
        <div class="theme-popover-title theme-preset-title">
          配色
        </div>
        <div role="group" aria-label="主题配色" class="theme-grid">
          <button
            v-for="swatch in appStore.themeSwatches"
            :key="swatch.key"
            type="button"
            class="theme-swatch"
            :class="{ 'is-active': appStore.themeKey === swatch.key }"
            :aria-pressed="appStore.themeKey === swatch.key"
            :title="swatch.name"
            :style="{ background: swatch.gradient }"
            @click="selectThemePreset(swatch.key)"
          >
            <span class="theme-swatch-name">{{ swatch.name }}</span>
            <span v-if="appStore.themeKey === swatch.key" class="theme-swatch-check i-carbon-checkmark" />
          </button>
        </div>
        <div class="theme-color-note">
          <span class="theme-color-dot" aria-hidden="true" />
          <span>{{ appStore.themePreset.name }} · {{ appStore.resolvedTheme === 'dark' ? '暗色' : '亮色' }}</span>
        </div>
      </div>
    </div>

    <!-- Footer Status -->
    <div class="sidebar-footer relative mt-auto p-4">
      <template v-if="!isSidebarCollapsed">
        <div class="mb-2 flex items-center justify-between text-xs text-ink-3">
          <div class="flex items-center gap-1.5">
            <div
              class="h-2 w-2 rounded-full"
              :class="[connectionStatus.color, { 'animate-pulse': connectionStatus.pulse }]"
            />
            <span>{{ connectionStatus.text }}</span>
          </div>
          <span>{{ uptime }}</span>
        </div>
        <div class="mt-1 flex flex-col gap-0.5 text-xs text-ink-3 font-mono">
          <div class="flex items-center justify-between">
            <span>{{ formattedTime }}</span>
          </div>
          <div class="flex items-center justify-between opacity-50">
            <div class="flex items-center gap-2">
              <span>Web v{{ version }}</span>
              <a
                href="https://github.com/2568176665/qq-farm-bot"
                target="_blank"
                rel="noopener noreferrer"
                title="开源地址"
                class="inline-flex items-center text-ink-3 transition-colors hover:text-ink-2 dark:hover:text-ink-3"
              >
                <div class="i-carbon-logo-github text-base" />
              </a>
            </div>
            <span v-if="serverVersion">Core v{{ serverVersion }}</span>
          </div>
        </div>
      </template>
      <div v-else class="sidebar-footer__compact">
        <NTooltip placement="right" :show-arrow="false" :theme-overrides="sidebarTooltipTheme">
          <template #trigger>
            <span class="sidebar-footer__icon" tabindex="0" :aria-label="`连接状态：${connectionStatus.text}`">
              <span class="i-carbon-connection-signal text-lg" />
              <span
                class="sidebar-status-dot"
                :class="[connectionStatus.color, { 'animate-pulse': connectionStatus.pulse }]"
              />
            </span>
          </template>
          <div class="sidebar-tooltip-content">
            <strong>{{ connectionStatus.text }}</strong>
            <span>服务运行时长 {{ uptime }}</span>
          </div>
        </NTooltip>
        <NTooltip placement="right" :show-arrow="false" :theme-overrides="sidebarTooltipTheme">
          <template #trigger>
            <span class="sidebar-footer__icon" tabindex="0" :aria-label="`当前时间：${formattedTime}`">
              <span class="i-carbon-time text-lg" />
            </span>
          </template>
          <div class="sidebar-tooltip-content">
            <strong>当前时间</strong>
            <span>{{ formattedTime }}</span>
          </div>
        </NTooltip>
        <NTooltip placement="right" :show-arrow="false" :theme-overrides="sidebarTooltipTheme">
          <template #trigger>
            <a
              class="sidebar-footer__icon"
              href="https://github.com/2568176665/qq-farm-bot"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="查看项目版本与开源地址"
            >
              <span class="i-carbon-information text-lg" />
            </a>
          </template>
          <div class="sidebar-tooltip-content">
            <strong>版本信息</strong>
            <span>Web v{{ version }}</span>
            <span v-if="serverVersion">Core v{{ serverVersion }}</span>
            <span>点击访问开源地址</span>
          </div>
        </NTooltip>
      </div>
    </div>
  </aside>

  <!-- Overlay for mobile when sidebar is open -->
  <div
    v-if="flyout"
    class="fixed inset-0 z-40 bg-transparent"
    @click="closeFlyouts"
  />

  <AccountModal
    :show="showAccountModal"
    :edit-data="accountToEdit"
    @close="showAccountModal = false; accountToEdit = null"
    @saved="handleAccountSaved"
  />

  <RemarkModal
    :show="showRemarkModal"
    :account="accountToEdit"
    @close="showRemarkModal = false"
    @saved="handleAccountSaved"
  />
</template>

<style scoped>
.app-sidebar {
  color: var(--ui-ink);
  border-right: 1px solid var(--ui-border);
  background: color-mix(in srgb, var(--ui-bg) 84%, transparent);
  box-shadow:
    10px 0 32px rgba(55, 75, 61, 0.06),
    inset -1px 0 0 var(--glass-highlight);
  transition:
    transform 0.2s ease,
    width 0.22s cubic-bezier(0.4, 0, 0.2, 1);
  -webkit-backdrop-filter: blur(22px) saturate(135%);
  backdrop-filter: blur(22px) saturate(135%);
}

.sidebar-brand {
  min-height: 62px;
  border-bottom: 1px solid var(--ui-border);
  box-shadow: inset 0 1px 0 var(--glass-highlight);
}

.brand-mark {
  flex: none;
  filter: drop-shadow(0 2px 6px rgba(45, 122, 83, 0.22));
}

.token-field {
  display: flex;
  align-items: center;
  gap: 2px;
  min-height: 36px;
  padding: 3px 3px 3px 10px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-control);
  background: var(--glass-input);
}

.token-field__value {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  color: var(--ui-muted);
  font-family: ui-monospace, 'Cascadia Mono', Consolas, monospace;
  font-size: 11px;
  letter-spacing: 0.04em;
  line-height: 1.45;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.token-field__input {
  min-width: 0;
  flex: 1;
  padding: 0;
  border: none;
  outline: none;
  background: transparent;
  color: var(--ui-ink);
  font-family: ui-monospace, 'Cascadia Mono', Consolas, monospace;
  font-size: 11px;
  user-select: all;
}

.token-field.is-revealed .token-field__value {
  color: var(--ui-ink);
  letter-spacing: 0;
  white-space: normal;
  word-break: break-all;
}

.token-field__action {
  width: 28px;
  height: 28px;
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  border-radius: 7px;
  color: var(--ui-muted);
  font-size: 14px;
  transition:
    color 0.15s ease,
    background-color 0.15s ease;
}

.token-field__action:hover {
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}

.token-field__action.is-done {
  color: var(--ui-primary);
}

.token-field__action:focus-visible,
.token-reset:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--ui-primary) 55%, transparent);
  outline-offset: 1px;
}

.token-reset {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin-top: 6px;
  padding: 4px 6px;
  border-radius: 7px;
  color: var(--ui-subtle);
  font-size: 12px;
  transition:
    color 0.15s ease,
    background-color 0.15s ease;
}

.token-reset:hover {
  color: var(--ui-danger);
  background: var(--ui-danger-soft);
}

.sidebar-control {
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  color: var(--ui-ink);
  background: color-mix(in srgb, var(--ui-surface-strong) 56%, transparent);
}

.sidebar-control:hover {
  border-color: var(--ui-border-strong);
  background: color-mix(in srgb, var(--ui-surface-strong) 82%, transparent);
}

.sidebar-control:focus-visible,
.sidebar-token__trigger:focus-visible,
.sidebar-nav__link:focus-visible,
.sidebar-footer__icon:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--ui-primary) 55%, transparent);
  outline-offset: 2px;
}

.sidebar-dropdown {
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  color: var(--ui-ink);
  background: var(--ui-surface-strong);
  box-shadow:
    inset 0 1px 0 var(--glass-highlight),
    var(--ui-shadow-lg);
  -webkit-backdrop-filter: blur(18px) saturate(145%);
  backdrop-filter: blur(18px) saturate(145%);
}

.sidebar-theme__trigger {
  min-height: 36px;
  color: var(--ui-muted);
}

.sidebar-theme__trigger:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--ui-primary) 55%, transparent);
  outline-offset: 2px;
}

.theme-panel {
  max-height: min(30rem, calc(100vh - 10rem));
  overflow-y: auto;
}

.theme-popover-title {
  margin-bottom: 0.375rem;
  padding: 0 0.25rem;
  color: var(--text-3);
  font-size: 0.75rem;
  font-weight: var(--fw-600);
  letter-spacing: 0.06em;
}

.theme-preset-title {
  margin-top: 0.625rem;
}

.theme-mode-list {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}

.theme-mode-option {
  display: flex;
  height: 2.25rem;
  align-items: center;
  gap: 0.5rem;
  padding: 0 0.625rem;
  border-radius: var(--r-sm);
  color: var(--text-2);
  font-size: 0.875rem;
  font-weight: 500;
  transition:
    background-color 120ms ease,
    color 120ms ease;
}

.theme-mode-option:hover {
  background: var(--surface-2);
  color: var(--text-1);
}

.theme-mode-option.is-active {
  background: color-mix(in srgb, var(--theme-primary) 12%, transparent);
  color: var(--theme-primary);
  font-weight: var(--fw-600);
}

.theme-mode-icon {
  flex: none;
  font-size: 1rem;
}

.theme-mode-label {
  flex: 1;
  text-align: left;
}

.theme-mode-check {
  flex: none;
  font-size: 0.875rem;
}

.theme-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.375rem;
}

.theme-swatch {
  position: relative;
  display: flex;
  height: 2.25rem;
  align-items: center;
  justify-content: center;
  border-radius: var(--r-sm);
  color: var(--on-primary);
  transition:
    transform 120ms ease,
    box-shadow 120ms ease;
}

.theme-swatch:hover {
  transform: translateY(-1px);
}

.theme-swatch.is-active {
  box-shadow:
    0 0 0 2px var(--ui-surface-strong),
    0 0 0 4px var(--theme-primary);
}

.theme-swatch-name {
  font-size: 0.8125rem;
  font-weight: var(--fw-600);
}

.theme-swatch-check {
  position: absolute;
  top: 0.2rem;
  right: 0.25rem;
  font-size: 0.75rem;
}

.theme-color-note {
  display: flex;
  align-items: center;
  gap: 0.375rem;
  margin-top: 0.5rem;
  padding: 0.5rem 0.25rem 0;
  border-top: 1px solid var(--surface-border);
  color: var(--text-3);
  font-size: 0.75rem;
}

.theme-color-dot {
  height: 0.625rem;
  width: 0.625rem;
  flex: none;
  border-radius: var(--r-pill);
  background: var(--theme-gradient);
}

.sidebar-footer {
  border-top: 1px solid var(--ui-border);
  background: color-mix(in srgb, var(--ui-bg-soft) 58%, transparent);
}

.sidebar-footer__compact {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
}

.sidebar-footer__icon {
  position: relative;
  width: 38px;
  height: 38px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 10px;
  color: var(--ui-muted);
  transition:
    color 0.15s ease,
    background-color 0.15s ease;
}

.sidebar-footer__icon:hover {
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}

.sidebar-status-dot {
  position: absolute;
  right: 7px;
  bottom: 7px;
  width: 7px;
  height: 7px;
  border: 1.5px solid color-mix(in srgb, var(--ui-bg) 96%, transparent);
  border-radius: 999px;
}

.sidebar-tooltip-content {
  min-width: 132px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding-block: 1px;
  line-height: 1.35;
}

.sidebar-tooltip-content strong {
  font-size: 12px;
  font-weight: var(--fw-600);
}

.sidebar-tooltip-content span {
  font-size: 11px;
  opacity: 0.78;
}

nav a:hover {
  background: var(--ui-primary-soft);
}

.nav-icon {
  width: 19px;
  height: 19px;
  flex: none;
  color: var(--ui-muted);
}

.custom-scrollbar::-webkit-scrollbar {
  width: 4px;
}
.custom-scrollbar::-webkit-scrollbar-track {
  background: transparent;
}
.custom-scrollbar::-webkit-scrollbar-thumb {
  background-color: rgba(156, 163, 175, 0.3);
  border-radius: 2px;
}
.custom-scrollbar:hover::-webkit-scrollbar-thumb {
  background-color: rgba(156, 163, 175, 0.5);
}

.router-link-active {
  background: var(--ui-primary-soft) !important;
  color: var(--ui-primary) !important;
  font-weight: var(--fw-600);
  box-shadow: inset 0 0 0 1px rgba(67, 141, 99, 0.13) !important;
  border-radius: 8px;
  opacity: 1 !important;
}

.router-link-active .nav-icon {
  color: var(--ui-primary);
}

.router-link-exact-active {
  background: var(--ui-primary-soft) !important;
  color: var(--ui-primary) !important;
  font-weight: var(--fw-600);
  box-shadow: inset 0 0 0 1px rgba(67, 141, 99, 0.13) !important;
  border-radius: 8px;
  opacity: 1 !important;
}

.router-link-exact-active .nav-icon {
  color: var(--ui-primary);
}

/* Dropdown active item */
.bg-success-soft {
  background-color: color-mix(in srgb, var(--theme-primary) 10%, transparent) !important;
}

.dark\:bg-success\/10 {
  background-color: color-mix(in srgb, var(--theme-primary) 15%, transparent) !important;
}

/* Farm avatar ring glow effect */
.farm-avatar-ring {
  transition: box-shadow 0.16s ease;
}

.farm-avatar-ring:hover {
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--theme-primary) 18%, transparent);
}

.admin-badge {
  color: #725d9e;
  background: var(--ui-violet-soft);
}

.admin-star {
  color: #8b6321;
  background: var(--ui-warning-soft);
}

.sidebar-relogin-btn {
  color: #b45309;
  background: rgba(251, 191, 36, 0.12);
  border: 1px solid rgba(251, 191, 36, 0.3);
}

.sidebar-relogin-btn:hover {
  background: rgba(251, 191, 36, 0.22);
}

.dark .sidebar-relogin-btn {
  color: #fbbf24;
  background: rgba(251, 191, 36, 0.1);
  border-color: rgba(251, 191, 36, 0.25);
}

.sidebar-menu-button {
  width: 100%;
  min-height: 34px;
  padding: 8px 12px;
  border-radius: 10px;
}

.sidebar-menu-button :deep(.n-button__content) {
  width: 100%;
  justify-content: flex-start;
  gap: 8px;
}

.account-dropdown-action {
  width: 100%;
  min-height: 34px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-radius: 10px;
  color: var(--theme-primary);
  font-size: 14px;
  text-align: left;
  transition: background-color 0.15s ease;
}

.account-dropdown-action:hover {
  background: rgba(107, 114, 128, 0.08);
}

@media (min-width: 1024px) {
  .app-sidebar.is-collapsed {
    width: 72px;
  }

  .app-sidebar.is-collapsed .sidebar-brand {
    justify-content: center;
    padding-inline: 0;
  }

  .app-sidebar.is-collapsed .sidebar-brand__identity {
    justify-content: center;
  }

  .app-sidebar.is-collapsed .sidebar-section {
    padding: 10px 11px;
  }

  .app-sidebar.is-collapsed .sidebar-control {
    min-height: 48px;
    justify-content: center;
    padding: 5px;
  }

  .app-sidebar.is-collapsed .sidebar-dropdown {
    width: 280px;
    right: auto;
    left: calc(100% + 12px);
    top: 0;
    margin-top: 0;
  }

  .app-sidebar.is-collapsed .sidebar-nav {
    padding: 12px 10px;
    scrollbar-width: none;
  }

  .app-sidebar.is-collapsed .sidebar-nav::-webkit-scrollbar {
    width: 0;
  }

  .app-sidebar.is-collapsed .sidebar-nav__link {
    min-height: 42px;
    justify-content: center;
    gap: 0;
    padding: 10px;
  }

  .app-sidebar.is-collapsed .nav-icon {
    width: 20px;
    height: 20px;
  }

  .app-sidebar.is-collapsed .sidebar-token {
    padding: 8px 11px;
  }

  .app-sidebar.is-collapsed .sidebar-token__trigger {
    min-height: 42px;
    justify-content: center;
    padding: 0;
  }

  .app-sidebar.is-collapsed .sidebar-token__details {
    position: absolute;
    z-index: 50;
    width: 280px;
    left: calc(100% + 12px);
    bottom: 0;
    padding: 12px;
    border: 1px solid var(--ui-border);
    border-radius: 12px;
    color: var(--ui-ink);
    background: var(--ui-surface-strong);
    box-shadow:
      inset 0 1px 0 var(--glass-highlight),
      var(--ui-shadow-lg);
    -webkit-backdrop-filter: blur(18px) saturate(145%);
    backdrop-filter: blur(18px) saturate(145%);
  }

  .app-sidebar.is-collapsed .sidebar-theme {
    padding: 8px 11px;
  }

  .app-sidebar.is-collapsed .sidebar-theme__trigger {
    min-height: 42px;
    justify-content: center;
    padding: 0;
  }

  .app-sidebar.is-collapsed .theme-panel {
    width: 280px;
    right: auto;
    left: calc(100% + 12px);
    bottom: 0;
    margin-bottom: 0;
  }

  .app-sidebar.is-collapsed .sidebar-footer {
    padding: 8px 11px 10px;
  }
}
</style>
