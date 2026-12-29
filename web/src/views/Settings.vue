<script setup lang="ts">
import type { AutomationSettingsFormModel } from '@/components/settings/AutomationSettingsForm.vue'
import type { ReleasesSummary, RollbackReleaseItem } from '@/components/settings/ReleaseRollbackPanel.vue'
import type { PushChannelChange } from '@/stores/setting'
import type { BulkBatchResult } from '@/utils/bulk-account-settings.mjs'
import { NButton } from 'naive-ui/es/button'
import { NCheckbox, NCheckboxGroup } from 'naive-ui/es/checkbox'
import { NTab } from 'naive-ui/es/tabs'
import { NTimePicker } from 'naive-ui/es/time-picker'
import { storeToRefs } from 'pinia'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import api, { getApiErrorMessage } from '@/api'
import AccountModal from '@/components/AccountModal.vue'
import ConfirmModal from '@/components/ConfirmModal.vue'
import PageTabs from '@/components/PageTabs.vue'
import AutomationSettingsForm from '@/components/settings/AutomationSettingsForm.vue'
import BagSeedPriorityItem from '@/components/settings/BagSeedPriorityItem.vue'
import GameResourceSyncPanel from '@/components/settings/GameResourceSyncPanel.vue'
import PanelUserTokenCards from '@/components/settings/PanelUserTokenCards.vue'
import AccountKeepAliveCard from '@/components/settings/AccountKeepAliveCard.vue'
import GiftCodeRedeemPanel from '@/components/settings/GiftCodeRedeemPanel.vue'
import LandTypeSeedSettings from '@/components/settings/LandTypeSeedSettings.vue'
import PushChannelsManager from '@/components/settings/PushChannelsManager.vue'
import QQBotPushSettings from '@/components/settings/QQBotPushSettings.vue'
import SmtpSettings from '@/components/settings/SmtpSettings.vue'
import ReleaseRollbackPanel from '@/components/settings/ReleaseRollbackPanel.vue'
import TwoByTwoRegionSettings from '@/components/settings/TwoByTwoRegionSettings.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useUnsavedEditGuard } from '@/composables/useUnsavedEditGuard'
import { getPlatformClass, getPlatformLabel, useAccountStore } from '@/stores/account'
import { saveBulkAccountSettingsBatch } from '@/utils/bulk-account-settings.mjs'
import { useAppUpdateStore } from '@/stores/app-update'
import { getPushChannelLabel, normalizeOfflineConfig, useSettingStore } from '@/stores/setting'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'
import { useUserStore } from '@/stores/user'
import { getAccountRuntimeStatus, isAccountActive, isAccountBusy } from '@/utils/account-runtime'
import { PASSWORD_RULE_HINT, validatePasswordStrength } from '@/utils/password'

const fertilizerLandTypeOptions = [
  { label: '蓝晶土地', value: 'blue-crystal' },
  { label: '紫金土地', value: 'purple-gold' },
  { label: '金土地', value: 'gold' },
  { label: '黑土地', value: 'black' },
  { label: '红土地', value: 'red' },
  { label: '普通土地', value: 'normal' },
]

const router = useRouter()
const route = useRoute()
const inRanch = computed(() => route.meta.gameSpace === 'ranch')
const limitedSpaceTabs = computed(() => route.meta.gameSpace === 'ranch' || route.meta.gameSpace === 'restaurant')
const accountStore = useAccountStore()
const userStore = useUserStore()
const settingStore = useSettingStore()
const statusStore = useStatusStore()
const appUpdateStore = useAppUpdateStore()
const toast = useToastStore()

type SettingsTab = 'account' | 'strategy' | 'automation' | 'system'
const storedTab = localStorage.getItem('settings-active-tab')
const settingsTabKeys: SettingsTab[] = ['account', 'strategy', 'automation', 'system']
// 牧场的自动化与养殖策略已移到「牧场策略」页，设置页只保留账号与系统。
const ranchTabKeys: SettingsTab[] = ['account', 'system']
const restaurantTabKeys: SettingsTab[] = ['account', 'automation', 'system']
const isRestaurantSpace = computed(() => route.meta.gameSpace === 'restaurant')
const allowedSpaceTabKeys = computed<SettingsTab[]>(() => isRestaurantSpace.value ? restaurantTabKeys : ranchTabKeys)
const queryTab = String(route.query.tab || '')
const storedInitialTab = settingsTabKeys.includes(queryTab as SettingsTab)
  ? queryTab as SettingsTab
  : storedTab === 'user' ? 'system' : (storedTab as SettingsTab) || 'account'
const initialTab = limitedSpaceTabs.value && !allowedSpaceTabKeys.value.includes(storedInitialTab) ? 'account' : storedInitialTab
const activeTab = ref<SettingsTab>(initialTab)

watch(activeTab, (newTab) => {
  localStorage.setItem('settings-active-tab', newTab)
  if (String(route.query.tab || '') !== newTab) {
    router.replace({
      query: { ...route.query, tab: newTab },
    })
  }
})

watch(() => route.query.tab, (value) => {
  const nextTab = String(value || '')
  if (limitedSpaceTabs.value && !allowedSpaceTabKeys.value.includes(nextTab as SettingsTab))
    return
  if (settingsTabKeys.includes(nextTab as SettingsTab) && nextTab !== activeTab.value)
    activeTab.value = nextTab as SettingsTab
})

const tabs = [
  { key: 'account', label: '账号管理', icon: 'i-carbon-user-profile' },
  { key: 'strategy', label: '策略设置', icon: 'i-carbon-settings-adjust' },
  { key: 'automation', label: '自动控制', icon: 'i-carbon-settings-adjust' },
  { key: 'system', label: '系统设置', icon: 'i-carbon-settings' },
] as const

const visibleTabs = computed(() => limitedSpaceTabs.value ? tabs.filter(tab => allowedSpaceTabKeys.value.includes(tab.key)) : tabs)

function setActiveTab(value: string) {
  if (tabs.some(tab => tab.key === value))
    activeTab.value = value as typeof activeTab.value
}

const modalVisible = ref(false)
const modalConfig = ref({
  title: '',
  message: '',
  type: 'primary' as 'primary' | 'danger',
  isAlert: true,
})

function showAlert(message: string, type: 'primary' | 'danger' = 'primary') {
  modalConfig.value = {
    title: type === 'danger' ? '错误' : '提示',
    message,
    type,
    isAlert: true,
  }
  modalVisible.value = true
}

// ==================== 账号管理 ====================
const { accounts, currentAccountId } = storeToRefs(accountStore)
const { status: runtimeStatus } = storeToRefs(statusStore)
const analyticsSortByMap: Record<string, string> = {
  max_exp: 'exp',
  max_fert_exp: 'fert',
  max_profit: 'profit',
  max_fert_profit: 'fert_profit',
}
const automationSaving = ref(false)

const showModal = ref(false)
const showDeleteConfirm = ref(false)
const deleteLoading = ref(false)
const editingAccount = ref<any>(null)
const accountToDelete = ref<any>(null)
const showClearStoppedConfirm = ref(false)
const clearStoppedLoading = ref(false)
const accountAvatarErrors = ref<Set<string>>(new Set())

function getAccountAvatar(account: any) {
  const accountId = String(account?.id || '')
  const liveAccountId = String(runtimeStatus.value?.accountId || '')
  const liveAvatar = accountId && accountId === liveAccountId
    ? String(runtimeStatus.value?.status?.avatarUrl || '').trim()
    : ''
  return liveAvatar || String(account?.avatar || '').trim()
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

const stoppedAccounts = computed(() => accounts.value.filter((acc: any) => !isAccountActive(acc)))
const stoppedAccountsCount = computed(() => stoppedAccounts.value.length)

const passwordCardRef = ref<HTMLElement | null>(null)
const passwordCardHighlight = ref(false)
let passwordHighlightTimer: ReturnType<typeof setTimeout> | null = null

function scrollToPasswordCard(highlight = false) {
  if (activeTab.value !== 'system')
    activeTab.value = 'system'
  void nextTick(() => {
    const el = passwordCardRef.value || (typeof document !== 'undefined' ? document.getElementById('admin-password-card') : null)
    if (el && typeof el.scrollIntoView === 'function') {
      try {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' })
      }
      catch {
        el.scrollIntoView()
      }
    }
    if (highlight) {
      passwordCardHighlight.value = true
      if (passwordHighlightTimer)
        clearTimeout(passwordHighlightTimer)
      passwordHighlightTimer = setTimeout(() => {
        passwordCardHighlight.value = false
      }, 6000)
    }
  })
}

const initializingSettings = ref(true)

onMounted(async () => {
  // 系统配置优先并发启动，不被账号列表或策略设置的串行等待/异常阻断
  const systemConfigPromise = loadSystemConfig()
  void loadDevicePresets()
  void loadUpdateStatus()

  if (localStorage.getItem('mustChangeAdminPassword') === '1') {
    activeTab.value = 'system'
    await nextTick()
    scrollToPasswordCard(true)
  }

  try {
    await accountStore.fetchAccounts()
    if (!currentAccountId.value && accounts.value.length > 0 && accounts.value[0]) {
      accountStore.selectAccount(String(accounts.value[0].id))
    }
    if (currentAccountId.value)
      await loadStrategyData(currentAccountId.value)
    else
      await settingStore.fetchSettings('')
  }
  catch (e: any) {
    console.error('加载账号策略设置失败:', e)
    settingsLoadError.value = getApiErrorMessage(e, '账号设置加载失败')
  }
  finally {
    initializingSettings.value = false
  }

  await systemConfigPromise
})

function openSettings(account: any) {
  accountStore.selectAccount(String(account.id))
  router.push({ path: '/settings', query: { tab: 'account' } })
}

function openAddModal() {
  editingAccount.value = null
  showModal.value = true
}

function openEditModal(account: any) {
  editingAccount.value = { ...account }
  showModal.value = true
}

async function handleDelete(account: any) {
  accountToDelete.value = account
  showDeleteConfirm.value = true
}

async function confirmDelete() {
  if (accountToDelete.value) {
    try {
      deleteLoading.value = true
      await accountStore.deleteAccount(accountToDelete.value.id)
      accountToDelete.value = null
      showDeleteConfirm.value = false
    }
    finally {
      deleteLoading.value = false
    }
  }
}

const togglingIds = ref<Set<string>>(new Set())

function isAccountToggleDisabled(account: any) {
  const id = String(account?.id || '')
  const state = account?.runtimeState
  return togglingIds.value.has(id)
    || isAccountBusy(account)
    || state === 'relogin_waiting'
    || state === 'stopping'
}

function getAccountToggleLabel(account: any) {
  const state = account?.runtimeState
  if (state === 'logging_in' || state === 'relogin_waiting')
    return '登录中…'
  if (state === 'stopping')
    return '停止中…'
  return isAccountActive(account) ? '停止' : '启动'
}

async function toggleAccount(account: any) {
  if (isAccountToggleDisabled(account))
    return
  const id = String(account.id)
  togglingIds.value = new Set(togglingIds.value).add(id)
  try {
    if (isAccountActive(account)) {
      await accountStore.stopAccount(account.id)
    }
    else {
      await accountStore.startAccount(account.id)
    }
  }
  catch (e: any) {
    toast.error(getApiErrorMessage(e, '切换账号运行状态失败'))
  }
  finally {
    const next = new Set(togglingIds.value)
    next.delete(id)
    togglingIds.value = next
  }
}

function handleSaved() {
  accountStore.fetchAccounts()
}

function selectAccount(account: any) {
  if (!account || !account.id)
    return
  accountStore.selectAccount(String(account.id))
}

function openClearStoppedConfirm() {
  if (stoppedAccountsCount.value === 0) {
    showAlert('没有已停止的账号需要清理', 'primary')
    return
  }
  showClearStoppedConfirm.value = true
}

const clearStoppedFailures = ref<string[]>([])

async function confirmClearStopped() {
  clearStoppedLoading.value = true
  clearStoppedFailures.value = []
  try {
    const targets = stoppedAccounts.value.map((acc: any) => ({
      id: acc.id,
      name: String(acc.name || acc.nick || acc.id),
    }))
    let deletedCount = 0
    const failures: string[] = []
    for (const target of targets) {
      try {
        await accountStore.deleteAccount(target.id)
        deletedCount++
      }
      catch (e: any) {
        console.error(`删除账号 ${target.id} 失败:`, e)
        failures.push(`${target.name}：${getApiErrorMessage(e, e?.message || '删除失败')}`)
      }
    }
    showClearStoppedConfirm.value = false
    if (failures.length === 0) {
      toast.success(`成功清理 ${deletedCount} 个已停止的账号`)
    }
    else {
      clearStoppedFailures.value = failures
      toast.warning(`成功清理 ${deletedCount} 个，失败 ${failures.length} 个`, 6000)
    }
    await accountStore.fetchAccounts()
  }
  finally {
    clearStoppedLoading.value = false
  }
}

// ==================== 策略设置 ====================
const { settings, loading: settingsLoading, loadedAccountId } = storeToRefs(settingStore)

interface SeedOptionItem {
  seedId: number
  name: string
  requiredLevel: number
  price: number
  locked?: boolean
  soldOut?: boolean
}

const seedOptions = ref<SeedOptionItem[]>([])
const seedOptionsRevision = ref(0)
const seedOptionsError = ref<string | null>(null)
const seedOptionsLoading = ref(false)
const settingsLoadError = ref('')
const strategySaving = ref(false)
const bulkAccountSettingsSaving = ref(false)
let strategyLoadRevision = 0
let seedOptionsRequestRevision = 0
let bagSeedsRequestRevision = 0
let seedOptionsRequestAccountId = ''
let seedOptionsLoadedAccountId = ''
let bagSeedsRequestAccountId = ''
let bagSeedsLoadedAccountId = ''
let bagSortRequestRevision = 0
let previewRequestRevision = 0

// 游戏本地配置的种子名称（seedId -> name），与后端 getBagSeeds 的名称来源（Plant.json）同源。
const plantNameBySeedId = ref(new Map<number, string>())
let plantConfigLoaded = false

async function ensurePlantConfigLoaded() {
  if (plantConfigLoaded)
    return
  plantConfigLoaded = true
  try {
    const res = await api.get('/game-config/Plant.json', { skipErrorToast: true })
    const plants = Array.isArray(res?.data) ? res.data : []
    plantNameBySeedId.value = new Map(
      plants
        .map((plant: any): [number, string] => [Number(plant?.seed_id) || 0, String(plant?.name || '').trim()])
        .filter(([seedId, name]) => seedId > 0 && !!name),
    )
  }
  catch {
    // 静态配置加载失败时保持按种子 ID 显示
  }
}

const currentAccountName = computed(() => {
  const acc = accounts.value.find((a: any) => a.id === currentAccountId.value)
  return acc ? (acc.name || acc.nick || acc.id) : null
})

const localStrategySettings = ref({
  plantingStrategy: 'max_exp',
  preferredSeedId: 0,
  bagSeedPriority: [] as number[],
  bagSeedMultiLandReservationEnabled: false,
  bagSeedLandTypes: {} as Record<string, string[]>,
  bagSeedDefaultLandTypes: [] as string[],
  bagSeedFallbackStrategy: 'level',
  plantingLandOverrides: {} as Record<string, { seedId: number }>,
  twoByTwoRegion: { enabled: false, landIds: [] } as { enabled: boolean, landIds: number[] },
  stealDelaySeconds: 0,
  plantOrderRandom: false,
  plantDelaySeconds: 0,
  intervals: { farmMin: 2, farmMax: 5, friendMin: 10, friendMax: 15 },
  friendQuietHours: { enabled: false, start: '23:00', end: '07:00', continueFarm: true },
  friendStealQuietHours: { enabled: false, start: '23:00', end: '07:00', continueFarm: true },
})

const plantingStrategyOptions = [
  { label: '优先种植种子', value: 'preferred' },
  { label: '最高等级作物', value: 'level' },
  { label: '最大经验/时', value: 'max_exp' },
  { label: '最大普通肥经验/时', value: 'max_fert_exp' },
  { label: '最大净利润/时', value: 'max_profit' },
  { label: '最大普通肥净利润/时', value: 'max_fert_profit' },
  { label: '背包种子优先', value: 'bag_priority' },
  { label: '背包智能种植', value: 'bag_smart' },
]

const BAG_FALLBACK_STRATEGY_OPTIONS = [
  { label: '最高等级作物', value: 'level' },
  { label: '最大经验/时', value: 'max_exp' },
  { label: '最大普通肥经验/时', value: 'max_fert_exp' },
  { label: '最大净利润/时', value: 'max_profit' },
  { label: '最大普通肥净利润/时', value: 'max_fert_profit' },
  { label: '优先种植种子', value: 'preferred' },
]

interface BagSeedItem {
  seedId: number
  name: string
  count: number
  requiredLevel: number
  plantSize: number
  image?: string
}

const bagSeeds = ref<BagSeedItem[]>([])
const bagSeedsLoading = ref(false)
const bagSeedsError = ref<string | null>(null)
const draggingBagSeedId = ref<number | null>(null)

const visibleBagSeedIds = computed(() => bagSeeds.value.map(seed => seed.seedId))

function normalizeVisibleBagSeedOrder(priority: number[] = localStrategySettings.value.bagSeedPriority) {
  const visibleIds = visibleBagSeedIds.value
  const visibleSet = new Set(visibleIds)
  const normalized: number[] = []
  for (const seedId of priority || []) {
    const id = Number(seedId)
    if (visibleSet.has(id) && !normalized.includes(id))
      normalized.push(id)
  }
  for (const seedId of visibleIds) {
    if (!normalized.includes(seedId))
      normalized.push(seedId)
  }
  return normalized
}

function mergeVisibleBagSeedOrder(visibleOrder: number[]) {
  const visibleIds = visibleBagSeedIds.value
  const visibleSet = new Set(visibleIds)
  const normalizedVisible = normalizeVisibleBagSeedOrder(visibleOrder)
  const existing = [...new Set((localStrategySettings.value.bagSeedPriority || [])
    .map(Number)
    .filter(id => Number.isFinite(id) && id > 0))]
  const merged: number[] = []
  let visibleIndex = 0

  for (const seedId of existing) {
    if (visibleSet.has(seedId)) {
      const replacement = normalizedVisible[visibleIndex++]
      if (replacement !== undefined && !merged.includes(replacement))
        merged.push(replacement)
    }
    else if (!merged.includes(seedId)) {
      // 暂时缺货的种子保留原有优先级位置，重新入库后仍按原顺序执行。
      merged.push(seedId)
    }
  }
  while (visibleIndex < normalizedVisible.length) {
    const seedId = normalizedVisible[visibleIndex++]!
    if (!merged.includes(seedId))
      merged.push(seedId)
  }
  return merged
}

const sortedBagSeeds = computed(() => {
  const itemMap = new Map(bagSeeds.value.map(seed => [seed.seedId, seed]))
  return normalizeVisibleBagSeedOrder()
    .map(seedId => itemMap.get(seedId))
    .filter((seed): seed is BagSeedItem => !!seed)
})

function setBagSeedLandTypes(seedId: number, types: string[]) {
  const next = { ...localStrategySettings.value.bagSeedLandTypes }
  // 按固定顺序收敛；不勾或勾满都等价于不限制，直接去掉该 seedId。
  const normalized = fertilizerLandTypeOptions
    .map(option => option.value)
    .filter(value => types.includes(value))
  if (normalized.length === 0 || normalized.length === fertilizerLandTypeOptions.length)
    delete next[String(seedId)]
  else
    next[String(seedId)] = normalized
  localStrategySettings.value.bagSeedLandTypes = next
}

function setBagSeedDefaultLandTypes(types: Array<string | number>) {
  // 不勾或勾满全部类型都等价于不限制，统一存空数组。
  const values = (types || []).map(String)
  const normalized = fertilizerLandTypeOptions
    .map(option => option.value)
    .filter(value => values.includes(value))
  localStrategySettings.value.bagSeedDefaultLandTypes = normalized.length === fertilizerLandTypeOptions.length ? [] : normalized
}

// 设置页只列背包里现有的种子，缺货种子的限制仍保留，这里显式列出以免出现看不见的规则。
const orphanRestrictedSeeds = computed(() => {
  // 背包列表未加载时无法判断谁真的缺货，此时不显示，避免误清除已有限制。
  if (bagSeeds.value.length === 0)
    return []
  const visible = new Set(visibleBagSeedIds.value)
  return Object.entries(localStrategySettings.value.bagSeedLandTypes)
    .map(([seedId, types]) => ({ seedId: Number(seedId), types: types || [] }))
    .filter(item => item.seedId > 0 && item.types.length > 0 && !visible.has(item.seedId))
    .sort((a, b) => a.seedId - b.seedId)
    .map((item) => {
      const labels = fertilizerLandTypeOptions
        .filter(option => item.types.includes(option.value))
        .map(option => option.label)
      return {
        seedId: item.seedId,
        name: plantNameBySeedId.value.get(item.seedId) || `种子 #${item.seedId}`,
        scope: `仅种 ${labels.join('、')}`,
      }
    })
})

function isAccountConnected(accountId: string) {
  return String(runtimeStatus.value?.accountId || '') === String(accountId)
    && runtimeStatus.value?.connection?.connected === true
}

async function fetchSeedOptions(accountId: string, force = false) {
  if (
    !accountId
    || !isAccountConnected(accountId)
    || (!force && seedOptionsRequestAccountId === accountId)
    || (!force && seedOptionsLoadedAccountId === accountId)
  ) {
    if (accountId && accountId === currentAccountId.value && !isAccountConnected(accountId) && !seedOptionsLoadedAccountId)
      seedOptionsError.value = '当前账号未连接游戏，暂时无法读取种子列表'
    return
  }
  const requestRevision = ++seedOptionsRequestRevision
  seedOptionsRequestAccountId = accountId
  seedOptionsLoading.value = true
  seedOptionsError.value = null
  try {
    const { data } = await api.get('/api/seeds', {
      headers: { 'x-account-id': accountId },
      skipErrorToast: true,
    } as any)
    if (requestRevision !== seedOptionsRequestRevision || accountId !== currentAccountId.value)
      return
    if (data?.ok) {
      seedOptions.value = data.data || []
      seedOptionsError.value = null
      seedOptionsLoadedAccountId = accountId
    }
    else {
      seedOptions.value = []
      seedOptionsError.value = getApiErrorMessage(data, '种子列表加载失败')
    }
    seedOptionsRevision.value++
  }
  catch (e: any) {
    if (requestRevision === seedOptionsRequestRevision && accountId === currentAccountId.value) {
      seedOptions.value = []
      seedOptionsError.value = getApiErrorMessage(e, '种子列表加载失败')
      seedOptionsRevision.value++
      // 失败绝不标记为已加载完成，重连或手动重试时可重新拉取
    }
  }
  finally {
    if (requestRevision === seedOptionsRequestRevision)
      seedOptionsLoading.value = false
    if (seedOptionsRequestAccountId === accountId)
      seedOptionsRequestAccountId = ''
  }
}

async function fetchBagSeeds(accountId = currentAccountId.value, force = false) {
  if (
    !accountId
    || !isAccountConnected(accountId)
    || (!force && bagSeedsRequestAccountId === accountId)
    || (!force && bagSeedsLoadedAccountId === accountId)
  ) {
    if (accountId && accountId === currentAccountId.value && !isAccountConnected(accountId) && bagSeedsLoadedAccountId !== accountId)
      bagSeedsError.value = '当前账号未连接游戏，暂时无法读取背包种子'
    return
  }
  const requestRevision = ++bagSeedsRequestRevision
  bagSeedsRequestAccountId = accountId
  bagSeedsLoading.value = true
  bagSeedsError.value = null
  ensurePlantConfigLoaded()
  try {
    const res = await api.get('/api/bag/seeds', {
      headers: { 'x-account-id': accountId },
      skipErrorToast: true,
    } as any)
    if (requestRevision !== bagSeedsRequestRevision || accountId !== currentAccountId.value)
      return
    if (res.data?.ok) {
      bagSeeds.value = (res.data.data || []).filter((seed: BagSeedItem) => seed.plantSize >= 1)
      bagSeedsError.value = null
      bagSeedsLoadedAccountId = accountId
    }
    else {
      bagSeeds.value = []
      bagSeedsError.value = getApiErrorMessage(res.data, '背包种子加载失败')
    }
  }
  catch (e: any) {
    if (requestRevision === bagSeedsRequestRevision && accountId === currentAccountId.value) {
      bagSeeds.value = []
      bagSeedsError.value = getApiErrorMessage(e, '背包种子加载失败')
      // 失败不写入 bagSeedsLoadedAccountId，允许手动重试
    }
  }
  finally {
    if (requestRevision === bagSeedsRequestRevision)
      bagSeedsLoading.value = false
    if (bagSeedsRequestAccountId === accountId)
      bagSeedsRequestAccountId = ''
  }
}

async function retrySeedOptions() {
  const accountId = currentAccountId.value
  if (!accountId)
    return
  if (!isAccountConnected(accountId)) {
    seedOptionsError.value = '当前账号未连接游戏，连接后才能加载种子数据'
    toast.warning('当前账号离线，连接后才能加载种子数据')
    return
  }
  seedOptionsLoadedAccountId = ''
  await fetchSeedOptions(accountId, true)
}

async function retryBagSeeds() {
  const accountId = currentAccountId.value
  if (!accountId)
    return
  if (!isAccountConnected(accountId)) {
    bagSeedsError.value = '当前账号未连接游戏，连接后才能加载背包种子'
    toast.warning('当前账号离线，连接后才能加载背包种子')
    return
  }
  bagSeedsLoadedAccountId = ''
  await fetchBagSeeds(accountId, true)
}

function materializeVisibleBagSeedOrder() {
  return normalizeVisibleBagSeedOrder()
}

function saveVisibleBagSeedOrder(visibleOrder: number[]) {
  bagSortRequestRevision++
  localStrategySettings.value.bagSeedPriority = mergeVisibleBagSeedOrder(visibleOrder)
}

function compareBagSeedsByLevel(a: BagSeedItem, b: BagSeedItem) {
  if (a.requiredLevel !== b.requiredLevel)
    return b.requiredLevel - a.requiredLevel
  return a.seedId - b.seedId
}

async function sortBagSeedsByFallbackStrategy(strategy: string, accountId = currentAccountId.value) {
  if (!accountId || accountId !== currentAccountId.value)
    return
  const requestRevision = ++bagSortRequestRevision
  const strategyAtRequest = strategy
  const ordered = bagSeeds.value.toSorted(compareBagSeedsByLevel)

  if (strategyAtRequest === 'preferred') {
    const preferredSeedId = Number(localStrategySettings.value.preferredSeedId || 0)
    ordered.sort((a, b) => {
      const aPreferred = a.seedId === preferredSeedId ? 0 : 1
      const bPreferred = b.seedId === preferredSeedId ? 0 : 1
      return aPreferred - bPreferred || compareBagSeedsByLevel(a, b)
    })
  }
  else if (strategyAtRequest !== 'level') {
    const sortBy = analyticsSortByMap[strategyAtRequest]
    if (sortBy) {
      try {
        const { data } = await api.get('/api/analytics', {
          params: { sort: sortBy },
          headers: { 'x-account-id': accountId },
        })
        if (requestRevision !== bagSortRequestRevision || accountId !== currentAccountId.value || localStrategySettings.value.bagSeedFallbackStrategy !== strategyAtRequest)
          return
        const rankMap = new Map<number, number>()
        const rankings: any[] = data?.ok ? (data.data || []) : []
        rankings.forEach((item, index) => rankMap.set(Number(item.seedId), index))
        ordered.sort((a, b) => {
          const aRank = rankMap.get(a.seedId) ?? Number.MAX_SAFE_INTEGER
          const bRank = rankMap.get(b.seedId) ?? Number.MAX_SAFE_INTEGER
          return aRank - bRank || compareBagSeedsByLevel(a, b)
        })
      }
      catch {
        // 排名请求失败时保留稳定的等级/ID顺序。
      }
    }
  }

  if (requestRevision !== bagSortRequestRevision || accountId !== currentAccountId.value || localStrategySettings.value.bagSeedFallbackStrategy !== strategyAtRequest)
    return
  saveVisibleBagSeedOrder(ordered.map(seed => seed.seedId))
}

async function ensureBagSeedsForUserSort(accountId: string) {
  if (bagSeedsLoading.value || bagSeeds.value.length === 0)
    await fetchBagSeeds(accountId)
}

async function handleBagFallbackStrategyChange(value: string | number) {
  const accountId = currentAccountId.value
  const strategy = String(value)
  if (!accountId)
    return
  await ensureBagSeedsForUserSort(accountId)
  if (accountId === currentAccountId.value && localStrategySettings.value.bagSeedFallbackStrategy === strategy)
    await sortBagSeedsByFallbackStrategy(strategy, accountId)
}

async function handlePreferredSeedChange() {
  const accountId = currentAccountId.value
  if (!accountId || localStrategySettings.value.plantingStrategy !== 'bag_priority' || localStrategySettings.value.bagSeedFallbackStrategy !== 'preferred')
    return
  await ensureBagSeedsForUserSort(accountId)
  if (accountId === currentAccountId.value && localStrategySettings.value.bagSeedFallbackStrategy === 'preferred')
    await sortBagSeedsByFallbackStrategy('preferred', accountId)
}

async function resetBagSeedPriority() {
  const accountId = currentAccountId.value
  const strategy = localStrategySettings.value.bagSeedFallbackStrategy
  if (!accountId)
    return
  await ensureBagSeedsForUserSort(accountId)
  if (accountId === currentAccountId.value && localStrategySettings.value.bagSeedFallbackStrategy === strategy)
    await sortBagSeedsByFallbackStrategy(strategy, accountId)
}

function moveBagSeed(seedId: number, direction: -1 | 1) {
  const nextOrder = materializeVisibleBagSeedOrder()
  const index = nextOrder.indexOf(seedId)
  const targetIndex = index + direction
  if (index < 0 || targetIndex < 0 || targetIndex >= nextOrder.length)
    return

  const temp = nextOrder[index]!
  nextOrder[index] = nextOrder[targetIndex]!
  nextOrder[targetIndex] = temp
  saveVisibleBagSeedOrder(nextOrder)
}

function moveBagSeedUp(seedId: number) {
  moveBagSeed(seedId, -1)
}

function moveBagSeedDown(seedId: number) {
  moveBagSeed(seedId, 1)
}

function startBagSeedDrag(seedId: number, event: DragEvent) {
  materializeVisibleBagSeedOrder()
  draggingBagSeedId.value = seedId
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', String(seedId))
  }
}

function endBagSeedDrag() {
  draggingBagSeedId.value = null
}

function dragOverBagSeed(_seedId: number, event: DragEvent) {
  if (draggingBagSeedId.value === null)
    return
  event.preventDefault()
  if (event.dataTransfer)
    event.dataTransfer.dropEffect = 'move'
}

function dropBagSeed(seedId: number, event: DragEvent) {
  event.preventDefault()
  const sourceSeedId = draggingBagSeedId.value ?? Number(event.dataTransfer?.getData('text/plain') || '')
  if (!sourceSeedId || sourceSeedId === seedId) {
    endBagSeedDrag()
    return
  }

  const nextOrder = materializeVisibleBagSeedOrder()
  const sourceIndex = nextOrder.indexOf(sourceSeedId)
  const targetIndex = nextOrder.indexOf(seedId)
  if (sourceIndex < 0 || targetIndex < 0) {
    endBagSeedDrag()
    return
  }

  const [source] = nextOrder.splice(sourceIndex, 1)
  const newTargetIndex = sourceIndex < targetIndex ? targetIndex - 1 : targetIndex
  nextOrder.splice(newTargetIndex, 0, source!)
  saveVisibleBagSeedOrder(nextOrder)
  endBagSeedDrag()
}

watch(() => [localStrategySettings.value.plantingStrategy, currentAccountId.value] as const, ([strategy, accountId], previous) => {
  if (
    strategy === 'bag_priority'
    && accountId
    && isAccountConnected(accountId)
    && (previous?.[0] !== strategy || previous?.[1] !== accountId)
  ) {
    fetchBagSeeds(accountId)
  }
}, { immediate: true })

const isCurrentAccountConnected = computed(() => !!currentAccountId.value && isAccountConnected(currentAccountId.value))
const seedOptionsUnavailable = computed(() =>
  !currentAccountId.value
  || !isCurrentAccountConnected.value
  || Boolean(seedOptionsError.value),
)

const preferredSeedOptions = computed(() => {
  if (seedOptionsUnavailable.value) {
    return [{
      label: '种子数据未加载（点击重试）',
      value: Number(localStrategySettings.value.preferredSeedId || 0),
      disabled: false,
    }]
  }
  const options: { label: string, value: number, disabled?: boolean }[] = [{ label: '自动选择', value: 0, disabled: false }]
  options.push(...seedOptions.value.map(seed => ({
    label: `${seed.requiredLevel}级 ${seed.name} (${seed.price}金)`,
    value: seed.seedId,
    disabled: seed.locked || seed.soldOut,
  })))
  return options
})

const strategyPreviewRetryable = computed(() =>
  !strategyPreviewLabel.value
  && !seedOptionsLoading.value
  && (seedOptionsUnavailable.value || seedOptions.value.length === 0 || Boolean(seedOptionsError.value)),
)
const strategyPreviewDisplayText = computed(() => {
  if (strategyPreviewLabel.value)
    return strategyPreviewLabel.value
  if (seedOptionsLoading.value)
    return '种子数据加载中…'
  return '种子数据未加载（点击重试）'
})

const strategyPreviewLabel = ref<string | null>(null)

watch(() => [
  localStrategySettings.value.plantingStrategy,
  localStrategySettings.value.bagSeedFallbackStrategy,
  localStrategySettings.value.preferredSeedId,
  seedOptionsRevision.value,
  currentAccountId.value,
] as const, async ([plantingStrategy, fallbackStrategy, preferredSeedId, , accountId]) => {
  const currentSeeds = seedOptions.value
  const requestRevision = ++previewRequestRevision
  let strategy = plantingStrategy
  if (strategy === 'preferred') {
    strategyPreviewLabel.value = null
    return
  }
  if (strategy === 'bag_smart') {
    strategyPreviewLabel.value = '按经验与商店最佳比较后种植'
    return
  }
  if (strategy === 'bag_priority') {
    strategy = fallbackStrategy || 'level'
    if (strategy === 'preferred') {
      const seed = preferredSeedId > 0 ? currentSeeds.find(item => item.seedId === preferredSeedId) : undefined
      strategyPreviewLabel.value = seed ? `${seed.requiredLevel}级 ${seed.name}` : '未选择优先种子'
      return
    }
  }
  if (currentSeeds.length === 0) {
    strategyPreviewLabel.value = null
    return
  }
  const available = currentSeeds.filter(seed => !seed.locked && !seed.soldOut)
  if (available.length === 0) {
    strategyPreviewLabel.value = '暂无可用种子'
    return
  }
  if (strategy === 'level') {
    const best = available.toSorted((a, b) => b.requiredLevel - a.requiredLevel || a.seedId - b.seedId)[0]
    strategyPreviewLabel.value = best ? `${best.requiredLevel}级 ${best.name}` : null
    return
  }
  const sortBy = analyticsSortByMap[strategy]
  if (!sortBy)
    return

  try {
    const { data } = await api.get('/api/analytics', {
      params: { sort: sortBy },
      headers: accountId ? { 'x-account-id': accountId } : undefined,
    })
    if (requestRevision !== previewRequestRevision || accountId !== currentAccountId.value)
      return
    const rankings: any[] = data?.ok ? (data.data || []) : []
    const availableIds = new Set(available.map(seed => seed.seedId))
    const match = rankings.find(item => availableIds.has(Number(item.seedId)))
    const seed = match ? available.find(item => item.seedId === Number(match.seedId)) : undefined
    strategyPreviewLabel.value = seed ? `${seed.requiredLevel}级 ${seed.name}` : '暂无匹配种子'
  }
  catch {
    if (requestRevision === previewRequestRevision && accountId === currentAccountId.value)
      strategyPreviewLabel.value = null
  }
}, { immediate: true })

const savedStrategySnapshot = ref('')
const savedAutomationSnapshot = ref('')
const savedOfflineSnapshot = ref('')

function syncLocalStrategySettings() {
  if (settings.value) {
    localStrategySettings.value = JSON.parse(JSON.stringify({
      plantingStrategy: settings.value.plantingStrategy,
      preferredSeedId: settings.value.preferredSeedId,
      bagSeedPriority: settings.value.bagSeedPriority ?? [],
      bagSeedMultiLandReservationEnabled: !!settings.value.bagSeedMultiLandReservationEnabled,
      bagSeedLandTypes: settings.value.bagSeedLandTypes ?? {},
      bagSeedDefaultLandTypes: settings.value.bagSeedDefaultLandTypes ?? [],
      bagSeedFallbackStrategy: settings.value.bagSeedFallbackStrategy ?? 'level',
      plantingLandOverrides: settings.value.plantingLandOverrides ?? {},
      twoByTwoRegion: settings.value.twoByTwoRegion
        ? {
            enabled: settings.value.twoByTwoRegion.enabled === true,
            landIds: [...(settings.value.twoByTwoRegion.landIds || [])],
          }
        : { enabled: false, landIds: [] },
      stealDelaySeconds: settings.value.stealDelaySeconds ?? 0,
      plantOrderRandom: !!settings.value.plantOrderRandom,
      plantDelaySeconds: settings.value.plantDelaySeconds ?? 0,
      intervals: settings.value.intervals,
      friendQuietHours: {
        enabled: false,
        start: '23:00',
        end: '07:00',
        continueFarm: true,
        ...(settings.value.friendQuietHours || {}),
      },
      friendStealQuietHours: {
        enabled: false,
        start: '23:00',
        end: '07:00',
        continueFarm: true,
        ...(settings.value.friendStealQuietHours || {}),
      },
    }))
    savedStrategySnapshot.value = JSON.stringify(localStrategySettings.value)
  }
}

async function loadStrategyData(accountId = currentAccountId.value): Promise<boolean> {
  if (!accountId)
    return false
  const requestRevision = ++strategyLoadRevision
  if (accountId === currentAccountId.value)
    settingsLoadError.value = ''
  let loaded = false
  try {
    loaded = await settingStore.fetchSettings(accountId)
  }
  catch (e: any) {
    if (requestRevision === strategyLoadRevision && accountId === currentAccountId.value)
      settingsLoadError.value = getApiErrorMessage(e, '账号设置请求失败，请重试')
    return false
  }
  if (!loaded || requestRevision !== strategyLoadRevision || accountId !== currentAccountId.value) {
    if (!loaded && requestRevision === strategyLoadRevision && accountId === currentAccountId.value)
      settingsLoadError.value = '服务端未返回有效的账号设置，请重新加载本页设置'
    return false
  }
  syncLocalStrategySettings()
  syncLocalAutomationSettings()
  syncLocalOfflineSettings(true)
  if (isAccountConnected(accountId)) {
    await Promise.all([
      fetchSeedOptions(accountId),
      fetchBagSeeds(accountId),
    ])
  }
  return true
}

async function reloadCurrentAccountSettings() {
  const accountId = currentAccountId.value
  if (!accountId) {
    toast.warning('请先选择要加载设置的账号')
    return
  }
  const loaded = await loadStrategyData(accountId)
  if (accountId !== currentAccountId.value)
    return
  if (loaded)
    toast.success('本页设置已重新加载')
  else
    toast.error(settingsLoadError.value || '本页设置重新加载失败')
}

async function refreshPlantingSeedSources() {
  const accountId = currentAccountId.value
  if (!accountId)
    return
  seedOptionsLoadedAccountId = ''
  bagSeedsLoadedAccountId = ''
  await Promise.all([
    fetchSeedOptions(accountId, true),
    fetchBagSeeds(accountId, true),
  ])
}

async function saveStrategySettings() {
  const accountId = currentAccountId.value
  if (!accountId || bulkAccountSettingsSaving.value)
    return
  strategySaving.value = true
  try {
    const payload = JSON.parse(JSON.stringify(localStrategySettings.value))
    if (payload.plantingStrategy === 'bag_priority') {
      bagSortRequestRevision++
      payload.bagSeedPriority = mergeVisibleBagSeedOrder(normalizeVisibleBagSeedOrder(payload.bagSeedPriority))
    }
    const res = await settingStore.saveSettings(accountId, payload)
    if (accountId !== currentAccountId.value)
      return
    if (res.ok) {
      syncLocalStrategySettings()
      accountDraftCache.delete(String(accountId))
      hasRestoredDraft.value = false
      showAlert('策略设置已保存', 'primary')
    }
    else {
      const message = res.unconfirmed && res.saved
        ? `策略已保存，但运行进程尚未确认应用：${res.error || '请稍后重试或重启账号'}`
        : `保存失败: ${res.error}`
      showAlert(message, res.unconfirmed && res.saved ? 'primary' : 'danger')
    }
  }
  finally {
    if (accountId === currentAccountId.value)
      strategySaving.value = false
  }
}

const showBulkSaveConfirm = ref(false)
const bulkSaveCancelRequested = ref(false)
const bulkSaveProgress = ref<{ current: number, total: number, accountName: string } | null>(null)
const bulkSaveReport = ref<BulkBatchResult | null>(null)

function openBulkSaveConfirm() {
  if (bulkAccountSettingsSaving.value || strategySaving.value || automationSaving.value || accounts.value.length === 0)
    return
  showBulkSaveConfirm.value = true
}

function cancelBulkAccountSettingsSave() {
  bulkSaveCancelRequested.value = true
}

/** 将当前账号的策略与自动化设置依次保存到全部账号。 */
async function saveSettingsToAllAccounts() {
  if (bulkAccountSettingsSaving.value || accounts.value.length === 0)
    return
  showBulkSaveConfirm.value = false
  bulkAccountSettingsSaving.value = true
  bulkSaveCancelRequested.value = false
  bulkSaveReport.value = null
  const total = accounts.value.length
  bulkSaveProgress.value = { current: 0, total, accountName: '' }
  const baseConfig = {
    ...JSON.parse(JSON.stringify(localStrategySettings.value)),
    ...JSON.parse(JSON.stringify(localAutomationSettings.value)),
  }
  try {
    const report = await saveBulkAccountSettingsBatch(api, accounts.value, baseConfig, {
      onProgress(current, _total, accountName) {
        bulkSaveProgress.value = { current, total: _total, accountName }
      },
      shouldCancel: () => bulkSaveCancelRequested.value,
    })
    bulkSaveReport.value = report
    const summary = report.cancelled
      ? `批量保存已取消：成功 ${report.succeededCount}/${total} 个，失败 ${report.failedCount} 个，未执行 ${report.cancelledCount} 个`
      : `批量保存完成：成功 ${report.succeededCount}/${total} 个账号（运行中待确认 ${report.unconfirmedCount} 个、停止状态下次启动生效 ${report.stoppedCount} 个），失败 ${report.failedCount} 个`
    if (report.failedCount > 0 || report.cancelled)
      toast.warning(summary, 6000)
    else
      toast.success(summary, 5000)
  }
  catch (error: any) {
    toast.error(getApiErrorMessage(error, '批量保存失败'))
  }
  finally {
    bulkAccountSettingsSaving.value = false
  }
}

interface AccountSettingsDraft {
  strategy?: typeof localStrategySettings.value
  automation?: AutomationSettingsFormModel
  offline?: typeof localOffline.value
}

const accountDraftCache = new Map<string, AccountSettingsDraft>()
const hasRestoredDraft = ref(false)
const restoredDraftAccountId = ref('')

function discardRestoredDraft() {
  syncLocalStrategySettings()
  syncLocalAutomationSettings()
  syncLocalOfflineSettings(true)
  if (currentAccountId.value)
    accountDraftCache.delete(String(currentAccountId.value))
  hasRestoredDraft.value = false
  restoredDraftAccountId.value = ''
  toast.info('已放弃未保存草稿，恢复为已保存设置')
}

watch(currentAccountId, async (accountId, oldAccountId) => {
  // 切换前把旧账号尚未保存的草稿按账号缓存，切回时恢复
  if (oldAccountId && String(oldAccountId) !== String(accountId || '')) {
    const draft: AccountSettingsDraft = {}
    if (savedStrategySnapshot.value && JSON.stringify(localStrategySettings.value) !== savedStrategySnapshot.value)
      draft.strategy = JSON.parse(JSON.stringify(localStrategySettings.value))
    if (savedAutomationSnapshot.value && JSON.stringify(localAutomationSettings.value) !== savedAutomationSnapshot.value)
      draft.automation = JSON.parse(JSON.stringify(localAutomationSettings.value))
    if (savedOfflineSnapshot.value && getOfflineGeneralSnapshot(localOffline.value) !== savedOfflineSnapshot.value)
      draft.offline = JSON.parse(JSON.stringify(localOffline.value))
    if (draft.strategy || draft.automation || draft.offline)
      accountDraftCache.set(String(oldAccountId), draft)
    else
      accountDraftCache.delete(String(oldAccountId))
  }

  hasRestoredDraft.value = false
  restoredDraftAccountId.value = ''
  savedOfflineSnapshot.value = ''
  savedAutomationSnapshot.value = ''
  savedStrategySnapshot.value = ''
  strategySaving.value = false
  automationSaving.value = false
  draggingBagSeedId.value = null
  bagSeeds.value = []
  bagSeedsError.value = null
  bagSeedsLoading.value = false
  bagSeedsRequestRevision++
  bagSeedsRequestAccountId = ''
  bagSeedsLoadedAccountId = ''
  seedOptions.value = []
  seedOptionsError.value = null
  seedOptionsLoading.value = false
  seedOptionsRequestRevision++
  seedOptionsRequestAccountId = ''
  seedOptionsLoadedAccountId = ''
  strategyPreviewLabel.value = null
  fertilizerBuyResult.value = null
  automationSaveNotice.value = null
  lastFertilizerBuyRequest = null
  settingsLoadError.value = ''

  if (accountId) {
    const loadedOk = await loadStrategyData(accountId)
    if (accountId !== currentAccountId.value)
      return
    const draft = accountDraftCache.get(String(accountId))
    if (draft && loadedOk) {
      if (draft.strategy)
        localStrategySettings.value = JSON.parse(JSON.stringify(draft.strategy))
      if (draft.automation)
        localAutomationSettings.value = JSON.parse(JSON.stringify(draft.automation))
      if (draft.offline) {
        localOffline.value = {
          ...localOffline.value,
          ...JSON.parse(JSON.stringify(draft.offline)),
        }
      }
      hasRestoredDraft.value = true
      restoredDraftAccountId.value = String(accountId)
      toast.info('已恢复你上次未保存的草稿', 6000)
    }
  }
})

watch(() => [
  runtimeStatus.value?.accountId,
  runtimeStatus.value?.connection?.connected,
  currentAccountId.value,
] as const, ([statusAccountId, connected, accountId]) => {
  if (!connected || !accountId || String(statusAccountId || '') !== String(accountId))
    return
  fetchSeedOptions(accountId)
  if (localStrategySettings.value.plantingStrategy === 'bag_priority')
    fetchBagSeeds(accountId)
})

// ==================== 自动控制 ====================
const allFertilizerLandTypes = ['blue-crystal', 'purple-gold', 'gold', 'black', 'red', 'normal']
const defaultFertilizerLandTypes = allFertilizerLandTypes.filter(type => type !== 'blue-crystal')

function normalizeFertilizerLandTypes(input: unknown) {
  const source = Array.isArray(input) ? input : defaultFertilizerLandTypes
  const normalized: string[] = []
  for (const item of source) {
    const value = String(item || '').trim().toLowerCase()
    if (!allFertilizerLandTypes.includes(value))
      continue
    if (normalized.includes(value))
      continue
    normalized.push(value)
  }
  return normalized
}

function automationDefaults(): AutomationSettingsFormModel['automation'] {
  return {
    farm: false,
    farm_harvest_tiangong: true,
    task: false,
    sell: false,
    friend: false,
    friend_auto_accept: true,
    farm_push: false,
    land_upgrade: false,
    friend_steal: false,
    friend_help: false,
    friend_bad: false,
    friend_help_exp_limit: false,
    friend_help_protect_dog_ignore_exp_limit: true,
    pet_food_auto_buy: false,
    pet_food_auto_feed: false,
    friend_item_auto_place: false,
    close_friend_auto_reward: false,
    close_friend_auto_enabled: false,
    close_friend_auto_interval_minutes: 30,
    close_friend_auto_place_item: true,
    close_friend_auto_claim_reward: true,
    close_friend_auto_gids: [] as number[],
    fertilizer_gift: false,
    fertilizer_buy_organic: false,
    fertilizer_buy_normal: false,
    mystery_shop_auto_buy: false,
    mystery_shop_allow_gold: true,
    mystery_shop_allow_coupon: false,
    mystery_shop_allow_gold_bean: false,
    mystery_shop_allow_diamond: false,
    mystery_shop_arrival_notify: false,
    mystery_shop_purchase_notify: false,
    rare_shop_auto_refresh: false,
    rare_shop_allow_gold: false,
    rare_shop_purchase_notify: false,
    rare_shop_execute_time: '',
    rare_shop_stagger_minutes: 0,
    rare_shop_only_missing_illustrated: false,
    fertilizer: 'none',
    auto_weed_bug: true,
    auto_clean_social_cleanup: true,
    fertilizer_multi_season: false,
    fertilizer_land_types: [...allFertilizerLandTypes],
    fertilizer_smart_seconds: 300,
    show_manual_fertilizer: true,
  }
}

const localAutomationSettings = ref<AutomationSettingsFormModel>({
  automation: {
    ...automationDefaults(),
    sell: true,
    land_upgrade: true,
    friend_bad: true,
    fertilizer_land_types: [...defaultFertilizerLandTypes],
  },
  stealMatureDelayMinutes: 0,
  fertilizerBuyOrganicCount: 10,
  fertilizerBuyOrganicThresholdHours: 10,
  fertilizerBuyNormalCount: 10,
  fertilizerBuyNormalThresholdHours: 10,
  fertilizerBuyCheckIntervalMinutes: 30,
  emailClaimHour: 10 as number | string,
  autoAcceptFriendMinLevel: 0,
  autoAcceptRequireOwnLevel: false,
  autoAcceptHarvestStealEnabled: true,
  autoAcceptHarvestStealHarvest: 8,
  autoAcceptHarvestStealSteal: 1,
  friendItemAutoPlaceGids: [] as number[],
  friendItemAutoPlaceItemIds: [] as number[],
  friendItemAutoPlaceIntervalMinutes: 30,
  kickoutRelogin: true,
  kickoutDelayMinutes: null as number | string | null,
})

const fertilizerOptions = [
  { label: '不施肥', value: 'none' },
  { label: '普通 + 有机', value: 'both' },
  { label: '仅普通化肥', value: 'normal' },
  { label: '仅有机化肥', value: 'organic' },
  { label: '仅普通化肥催熟', value: 'normal_ripen' },
  { label: '仅有机化肥催熟', value: 'organic_ripen' },
  { label: '智能施肥（普通 + 有机催熟）', value: 'smart' },
]

function syncLocalAutomationSettings() {
  if (settings.value) {
    const savedAutomation = settings.value.automation
    const automation = { ...automationDefaults(), ...savedAutomation }
    automation.fertilizer_land_types = normalizeFertilizerLandTypes(automation.fertilizer_land_types)
    automation.fertilizer_smart_seconds ??= 300
    automation.show_manual_fertilizer ??= true
    automation.friend_item_auto_place ??= false
    localAutomationSettings.value.automation = automation
    localAutomationSettings.value.stealMatureDelayMinutes = settings.value.stealMatureDelayMinutes ?? 0
    if (savedAutomation && typeof savedAutomation.ranch_friend_enabled !== 'boolean') {
      const ranchFriendKeys = ['ranch_stroke', 'ranch_friend_steal', 'ranch_friend_produce', 'ranch_friend_clean', 'ranch_friend_mosquito'] as const
      automation.ranch_friend_enabled = ranchFriendKeys.some(key => key in savedAutomation)
        ? ranchFriendKeys.some(key => savedAutomation[key] === true)
        : true
    }
    localAutomationSettings.value.fertilizerBuyOrganicCount = settings.value.fertilizerBuyOrganicCount ?? 10
    localAutomationSettings.value.fertilizerBuyOrganicThresholdHours = settings.value.fertilizerBuyOrganicThresholdHours ?? 10
    localAutomationSettings.value.fertilizerBuyNormalCount = settings.value.fertilizerBuyNormalCount ?? 10
    localAutomationSettings.value.fertilizerBuyNormalThresholdHours = settings.value.fertilizerBuyNormalThresholdHours ?? 10
    localAutomationSettings.value.fertilizerBuyCheckIntervalMinutes = settings.value.fertilizerBuyCheckIntervalMinutes ?? 30
    localAutomationSettings.value.emailClaimHour = settings.value.emailClaimHour
    localAutomationSettings.value.autoAcceptFriendMinLevel = settings.value.autoAcceptFriendMinLevel ?? 0
    localAutomationSettings.value.autoAcceptRequireOwnLevel = settings.value.autoAcceptRequireOwnLevel ?? false
    localAutomationSettings.value.autoAcceptHarvestStealEnabled = settings.value.autoAcceptHarvestStealEnabled ?? true
    localAutomationSettings.value.autoAcceptHarvestStealHarvest = settings.value.autoAcceptHarvestStealHarvest ?? 8
    localAutomationSettings.value.autoAcceptHarvestStealSteal = settings.value.autoAcceptHarvestStealSteal ?? 1
    localAutomationSettings.value.friendItemAutoPlaceGids = [...(settings.value.friendItemAutoPlaceGids ?? [])]
    localAutomationSettings.value.friendItemAutoPlaceItemIds = [...(settings.value.friendItemAutoPlaceItemIds ?? [])]
    localAutomationSettings.value.friendItemAutoPlaceIntervalMinutes = settings.value.friendItemAutoPlaceIntervalMinutes ?? 30
    localAutomationSettings.value.kickoutRelogin = settings.value.kickoutRelogin !== false
    localAutomationSettings.value.kickoutDelayMinutes = settings.value.kickoutDelayMinutes ?? null
    savedAutomationSnapshot.value = JSON.stringify(localAutomationSettings.value)
  }
}

const showFertilizerBuyConfirm = ref(false)
const automationSaveNotice = ref<{ type: 'primary' | 'danger', text: string } | null>(null)
const fertilizerBuyResult = ref<{ status: 'loading' | 'success' | 'error', text: string } | null>(null)
const fertilizerBuyRetrying = ref(false)
let lastFertilizerBuyRequest: { accountId: string, payload: Record<string, any> } | null = null

function willTriggerFertilizerBuy() {
  return !inRanch.value && !isRestaurantSpace.value && Boolean(
    localAutomationSettings.value.automation.fertilizer_buy_organic
    || localAutomationSettings.value.automation.fertilizer_buy_normal,
  )
}

function buildFertilizerBuyPayload(source = localAutomationSettings.value) {
  return {
    buyOrganic: Boolean(source.automation.fertilizer_buy_organic),
    buyNormal: Boolean(source.automation.fertilizer_buy_normal),
    organicCount: source.fertilizerBuyOrganicCount,
    organicThresholdHours: source.fertilizerBuyOrganicThresholdHours,
    normalCount: source.fertilizerBuyNormalCount,
    normalThresholdHours: source.fertilizerBuyNormalThresholdHours,
  }
}

async function saveAutomationSettings() {
  const accountId = currentAccountId.value
  if (!accountId || automationSaving.value || bulkAccountSettingsSaving.value)
    return
  if (willTriggerFertilizerBuy()) {
    showFertilizerBuyConfirm.value = true
    return
  }
  await executeSaveAutomationSettings()
}

async function confirmSaveAutomationWithFertilizer() {
  if (automationSaving.value)
    return
  showFertilizerBuyConfirm.value = false
  await executeSaveAutomationSettings()
}

async function executeSaveAutomationSettings() {
  const accountId = currentAccountId.value
  if (!accountId)
    return
  automationSaving.value = true
  try {
    const source = localAutomationSettings.value
    const automation = Object.fromEntries(Object.entries(source.automation).filter(([key]) => {
      if (isRestaurantSpace.value)
        return key.startsWith('restaurant_')
      return (key.startsWith('ranch_') || key.startsWith('rare_shop_')) === inRanch.value
    }))
    const payload = (inRanch.value || isRestaurantSpace.value) ? { automation } : { ...JSON.parse(JSON.stringify(source)), automation }
    if (!inRanch.value && !isRestaurantSpace.value) {
      payload.automation.fertilizer_land_types = normalizeFertilizerLandTypes(payload.automation.fertilizer_land_types)
      const rawDelay = payload.kickoutDelayMinutes
      if (rawDelay === '' || rawDelay === null || rawDelay === undefined) {
        payload.kickoutDelayMinutes = null
      }
      else {
        const parsedDelay = Number(rawDelay)
        payload.kickoutDelayMinutes = Number.isFinite(parsedDelay) ? Math.max(0, Math.min(120, Math.round(parsedDelay))) : null
      }
    }
    const res = await settingStore.saveSettings(accountId, payload)
    if (accountId !== currentAccountId.value)
      return
    if (res.ok) {
      syncLocalAutomationSettings()
      accountDraftCache.delete(String(accountId))
      hasRestoredDraft.value = false
      // 保存结果固定在「保存结果区」展示，不被化肥购买结果覆盖
      automationSaveNotice.value = { type: 'primary', text: '自动控制设置已保存' }
      toast.success('自动控制设置已保存')

      if (!inRanch.value && !isRestaurantSpace.value && (payload.automation.fertilizer_buy_organic || payload.automation.fertilizer_buy_normal)) {
        const buyPayload = buildFertilizerBuyPayload()
        lastFertilizerBuyRequest = { accountId, payload: buyPayload }
        await runFertilizerAutoBuy(accountId, buyPayload)
      }
    }
    else {
      const message = res.unconfirmed && res.saved
        ? `自动控制已保存，但运行进程尚未确认应用：${res.error || '请稍后重试或重启账号'}`
        : `保存失败: ${res.error}`
      automationSaveNotice.value = { type: 'danger', text: message }
      if (res.unconfirmed && res.saved)
        toast.warning(message, 6000)
      else
        toast.error(message)
    }
  }
  finally {
    if (accountId === currentAccountId.value)
      automationSaving.value = false
  }
}

async function runFertilizerAutoBuy(accountId: string, buyPayload: Record<string, any>) {
  fertilizerBuyResult.value = { status: 'loading', text: '正在检查并按配置自动购买化肥…' }
  try {
    const buyRes = await api.post('/api/fertilizer/check-and-buy', buyPayload, {
      headers: { 'x-account-id': accountId },
      skipErrorToast: true,
    } as any)
    if (accountId !== currentAccountId.value)
      return
    if (buyRes.data?.ok === true) {
      const totalBought = (buyRes.data.organicBought || 0) + (buyRes.data.normalBought || 0)
      const text = totalBought > 0
        ? `已自动购买 ${totalBought} 个化肥`
        : '化肥余量充足，本次无需购买'
      fertilizerBuyResult.value = { status: 'success', text }
    }
    else {
      // ok:false 与异常一样进入常驻失败区，支持原地重试
      const reason = getApiErrorMessage(buyRes.data, '服务端未确认化肥购买成功')
      console.error('检测购买化肥失败', buyRes.data)
      fertilizerBuyResult.value = { status: 'error', text: reason }
      toast.error(`化肥自动购买失败：${reason}`, 6000)
    }
  }
  catch (e: any) {
    console.error('检测购买化肥失败', e)
    if (accountId === currentAccountId.value) {
      const reason = getApiErrorMessage(e, '化肥购买请求失败')
      fertilizerBuyResult.value = { status: 'error', text: reason }
      toast.error(`化肥自动购买失败：${reason}`, 6000)
    }
  }
}

async function retryFertilizerAutoBuy() {
  if (fertilizerBuyRetrying.value || fertilizerBuyResult.value?.status === 'loading')
    return
  const accountId = currentAccountId.value
  if (!accountId)
    return
  const request = lastFertilizerBuyRequest?.accountId === accountId
    ? lastFertilizerBuyRequest
    : { accountId, payload: buildFertilizerBuyPayload() }
  lastFertilizerBuyRequest = request
  fertilizerBuyRetrying.value = true
  try {
    await runFertilizerAutoBuy(request.accountId, request.payload)
  }
  finally {
    fertilizerBuyRetrying.value = false
  }
}

// ==================== 系统设置 ====================
const passwordSaving = ref(false)
const offlineSaving = ref(false)
const offlineTesting = ref(false)

const passwordForm = ref({
  old: '',
  new: '',
  confirm: '',
})

const localOffline = ref(normalizeOfflineConfig())
const hasActivePushChannel = computed(() =>
  localOffline.value.channels.some(c => c.enabled),
)

function getOfflineGeneralSnapshot(cfg = localOffline.value): string {
  return JSON.stringify({
    notificationTypes: cfg.notificationTypes,
    title: cfg.title,
    msg: cfg.msg,
    offlineDeleteSec: cfg.offlineDeleteSec,
  })
}

function syncLocalOfflineSettings(force = false) {
  if (!settings.value?.offlineReminder)
    return
  const next = normalizeOfflineConfig(settings.value.offlineReminder)
  if (!force && savedOfflineSnapshot.value && getOfflineGeneralSnapshot(localOffline.value) !== savedOfflineSnapshot.value) {
    localOffline.value = {
      ...localOffline.value,
      channel: next.channel,
      endpoint: next.endpoint,
      token: next.token,
      secret: next.secret,
      channels: next.channels,
    }
    return
  }
  localOffline.value = next
  savedOfflineSnapshot.value = getOfflineGeneralSnapshot(next)
}

watch(settings, () => {
  syncLocalOfflineSettings(false)
}, { deep: true })

async function handleChangePassword() {
  if (!passwordForm.value.old || !passwordForm.value.new) {
    showAlert('请填写完整', 'danger')
    return
  }
  if (passwordForm.value.new !== passwordForm.value.confirm) {
    showAlert('两次密码输入不一致', 'danger')
    return
  }
  const strengthError = validatePasswordStrength(passwordForm.value.new)
  if (strengthError) {
    showAlert(strengthError, 'danger')
    return
  }

  passwordSaving.value = true
  try {
    const res = await userStore.changePassword(passwordForm.value.old, passwordForm.value.new)

    if (res.ok) {
      localStorage.removeItem('mustChangeAdminPassword')
      passwordCardHighlight.value = false
      showAlert('密码修改成功，请重新登录', 'primary')
      passwordForm.value = { old: '', new: '', confirm: '' }
      setTimeout(() => {
        userStore.logout()
        window.location.href = '/login'
      }, 1500)
    }
    else {
      showAlert(`修改失败: ${res.error || '未知错误'}`, 'danger')
    }
  }
  finally {
    passwordSaving.value = false
  }
}

async function handleSaveChannel(change: PushChannelChange, onDone: (ok: boolean) => void) {
  offlineSaving.value = true
  try {
    const result = await settingStore.saveOfflineConfig(change)
    if (!result.ok)
      showAlert(`保存推送渠道失败: ${result.error || '未知错误'}`, 'danger')
    onDone(result.ok)
  }
  finally {
    offlineSaving.value = false
  }
}

async function handleSaveOffline() {
  offlineSaving.value = true
  try {
    const { title, msg, offlineDeleteSec, notificationTypes } = localOffline.value
    const res = await settingStore.saveOfflineConfig({ title, msg, offlineDeleteSec, notificationTypes })

    if (res.ok) {
      localOffline.value = normalizeOfflineConfig(settingStore.settings.offlineReminder)
      savedOfflineSnapshot.value = getOfflineGeneralSnapshot(localOffline.value)
      showAlert('通知设置已保存', 'primary')
    }
    else {
      showAlert(`保存失败: ${res.error || '未知错误'}`, 'danger')
    }
  }
  finally {
    offlineSaving.value = false
  }
}

async function handleTestOffline() {
  if (!hasActivePushChannel.value) {
    showAlert('请先配置并启用至少一个推送渠道', 'danger')
    return
  }

  offlineTesting.value = true
  try {
    const { data } = await api.post('/api/settings/offline-reminder/test', {
      title: localOffline.value.title,
      msg: localOffline.value.msg,
    })
    if (data?.ok) {
      const failed = Array.isArray(data.data) ? data.data.filter((item: { ok: boolean }) => !item.ok) : []
      const message = data.message || '测试消息发送成功'
      if (failed.length)
        showAlert(`${message}。${failed.map((item: { channel: string, msg: string }) => `${getPushChannelLabel(item.channel)}：${item.msg}`).join('；')}`, 'danger')
      else
        showAlert(message, 'primary')
    }
    else {
      showAlert(`测试失败: ${getApiErrorMessage(data, '未知错误')}`, 'danger')
    }
  }
  catch (e: any) {
    const msg = getApiErrorMessage(e, '请求失败')
    showAlert(`测试失败: ${msg}`, 'danger')
  }
  finally {
    offlineTesting.value = false
  }
}

const systemConfigSaving = ref(false)
const systemConfigResetting = ref(false)
const systemConfigLoading = ref(true)
const systemConfigLoaded = ref(false)
const systemConfigError = ref('')
const showResetSystemConfigConfirm = ref(false)
const resetSystemConfigError = ref('')
const loginSettingsSaving = ref(false)
const savedSystemConfigSnapshot = ref('')
const savedLoginSettingsSnapshot = ref('')

const defaultDeviceInfo = {
  os: 'Windows',
  clientVersion: '',
  sysSoftware: 'Windows 10',
  network: 'wifi',
  memory: '16384',
  deviceId: 'DESKTOP-PC<WPC>',
  userAgent: '',
}

const localSystemConfig = ref({
  serverUrl: '',
  clientVersion: '',
  wxClientVersion: '',
  platform: 'qq',
  os: 'Windows',
  timeZone: 'Asia/Shanghai',
  deviceInfo: { ...defaultDeviceInfo },
})
const defaultSystemConfig = ref({
  serverUrl: '',
  clientVersion: '',
  wxClientVersion: '',
  platform: 'qq',
  os: 'Windows',
  timeZone: 'Asia/Shanghai',
  deviceInfo: { ...defaultDeviceInfo },
})
const localLoginSettings = ref({
  wechatQrLogin: true,
  qqQrLogin: false,
  napCatEndpoint: '',
  napCatSignature: '',
})
const devicePresets = ref<any[]>([])
const selectedPresetId = ref('')
const timeZoneOptions = ref([
  { label: '北京时间 / 上海（UTC+8）', value: 'Asia/Shanghai' },
])
const platformOptions = [
  { label: 'QQ', value: 'qq' },
  { label: '微信', value: 'wx' },
]
const osOptions = [
  { label: 'Windows', value: 'Windows' },
  { label: 'iOS', value: 'iOS' },
  { label: 'Android', value: 'Android' },
]

function normalizeSystemConfig(source: any, fallback: any) {
  return {
    serverUrl: source?.serverUrl || '',
    clientVersion: source?.clientVersion || '',
    wxClientVersion: source?.wxClientVersion || fallback.wxClientVersion || '',
    platform: source?.platform || 'qq',
    os: source?.os || 'Windows',
    timeZone: source?.timeZone || fallback.timeZone || 'Asia/Shanghai',
    deviceInfo: source?.deviceInfo ? { ...fallback.deviceInfo, ...source.deviceInfo } : { ...fallback.deviceInfo },
  }
}

function normalizeLoginSettings(source: any) {
  return {
    wechatQrLogin: typeof source?.wechatQrLogin === 'boolean' ? source.wechatQrLogin : true,
    qqQrLogin: typeof source?.qqQrLogin === 'boolean' ? source.qqQrLogin : false,
    napCatEndpoint: typeof source?.napCatEndpoint === 'string' ? source.napCatEndpoint.trim() : '',
    napCatSignature: typeof source?.napCatSignature === 'string' ? source.napCatSignature.trim() : '',
  }
}

async function loadDevicePresets() {
  try {
    const { data } = await api.get('/api/settings/device-presets')
    if (data?.ok && Array.isArray(data.data))
      devicePresets.value = data.data
  }
  catch (e) {
    console.error('加载设备预设失败:', e)
  }
}

function applyDevicePreset(presetId: string) {
  const preset = devicePresets.value.find(item => item.id === presetId)
  if (!preset)
    return
  const deviceInfo = { ...defaultDeviceInfo, ...(preset.deviceInfo || {}) }
  localSystemConfig.value = {
    ...localSystemConfig.value,
    os: deviceInfo.os || 'Windows',
    clientVersion: deviceInfo.clientVersion || '',
    deviceInfo,
  }
  selectedPresetId.value = presetId
}

async function loadSystemConfig() {
  systemConfigLoading.value = true
  systemConfigError.value = ''
  try {
    const { data } = await api.get('/api/settings/system-config', { skipErrorToast: true })
    if (data?.ok === false || !data?.ok || !data.data) {
      throw new Error(getApiErrorMessage(data, '系统配置加载失败'))
    }
    if (Array.isArray(data.data.timeZones) && data.data.timeZones.length) {
      timeZoneOptions.value = data.data.timeZones.map((option: any) => ({
        label: String(option.label || option.value || ''),
        value: String(option.value || 'Asia/Shanghai'),
      }))
    }
    defaultSystemConfig.value = normalizeSystemConfig(data.data.default, defaultSystemConfig.value)
    localSystemConfig.value = normalizeSystemConfig(data.data.saved || data.data.default, defaultSystemConfig.value)
    localLoginSettings.value = normalizeLoginSettings(data.data.loginSettings)
    savedSystemConfigSnapshot.value = JSON.stringify(localSystemConfig.value)
    savedLoginSettingsSnapshot.value = JSON.stringify(localLoginSettings.value)
    systemConfigLoaded.value = true
    systemConfigError.value = ''
  }
  catch (e: any) {
    console.error('加载系统配置失败:', e)
    systemConfigError.value = getApiErrorMessage(e, '系统配置加载失败，请检查网络后重试')
    // 未成功加载过前绝不展示可保存的默认假配置
  }
  finally {
    systemConfigLoading.value = false
  }
}

async function handleSaveLoginSettings() {
  if (!systemConfigLoaded.value || loginSettingsSaving.value)
    return
  if (localLoginSettings.value.qqQrLogin
    && (!localLoginSettings.value.napCatEndpoint.trim() || !localLoginSettings.value.napCatSignature.trim())) {
    showAlert('开启 QQ 扫码登录前，请配置 NapCat 接口地址和接口签名', 'danger')
    return
  }
  loginSettingsSaving.value = true
  try {
    const { data } = await api.post('/api/settings/login-config', localLoginSettings.value)
    if (data?.ok) {
      localLoginSettings.value = normalizeLoginSettings(data.data)
      savedLoginSettingsSnapshot.value = JSON.stringify(localLoginSettings.value)
    }
    showAlert(data?.ok ? '登录设置已保存' : getApiErrorMessage(data, '保存失败'), data?.ok ? 'primary' : 'danger')
  }
  catch (e: any) {
    showAlert(`保存失败: ${getApiErrorMessage(e, '未知错误')}`, 'danger')
  }
  finally {
    loginSettingsSaving.value = false
  }
}

async function handleSaveSystemConfig() {
  if (!systemConfigLoaded.value || systemConfigSaving.value || systemConfigResetting.value)
    return
  systemConfigSaving.value = true
  try {
    localSystemConfig.value.clientVersion = localSystemConfig.value.deviceInfo.clientVersion
    localSystemConfig.value.os = localSystemConfig.value.deviceInfo.os
    const { data } = await api.post('/api/settings/system-config', localSystemConfig.value)
    if (data?.ok)
      savedSystemConfigSnapshot.value = JSON.stringify(localSystemConfig.value)
    showAlert(data?.ok ? '系统配置已保存，连接参数在下次登录时生效' : getApiErrorMessage(data, '保存失败'), data?.ok ? 'primary' : 'danger')
  }
  catch (e: any) {
    showAlert(`保存失败: ${getApiErrorMessage(e, '未知错误')}`, 'danger')
  }
  finally {
    systemConfigSaving.value = false
  }
}

function openResetSystemConfigConfirm() {
  if (!systemConfigLoaded.value || systemConfigSaving.value || systemConfigResetting.value)
    return
  resetSystemConfigError.value = ''
  showResetSystemConfigConfirm.value = true
}

async function handleResetSystemConfig() {
  if (!systemConfigLoaded.value || systemConfigResetting.value)
    return
  systemConfigResetting.value = true
  resetSystemConfigError.value = ''
  try {
    const { data } = await api.post('/api/settings/system-config/reset')
    if (data?.ok) {
      localSystemConfig.value = normalizeSystemConfig(data.data.saved, defaultSystemConfig.value)
      selectedPresetId.value = ''
      savedSystemConfigSnapshot.value = JSON.stringify(localSystemConfig.value)
      showResetSystemConfigConfirm.value = false
      showAlert('系统配置已重置，连接参数在下次登录时生效', 'primary')
    }
    else {
      resetSystemConfigError.value = getApiErrorMessage(data, '重置失败')
    }
  }
  catch (e: any) {
    resetSystemConfigError.value = `重置失败: ${getApiErrorMessage(e, '未知错误')}`
  }
  finally {
    systemConfigResetting.value = false
  }
}
const isSystemConfigDirty = computed(() =>
  Boolean(savedSystemConfigSnapshot.value)
  && JSON.stringify(localSystemConfig.value) !== savedSystemConfigSnapshot.value,
)
const isLoginSettingsDirty = computed(() =>
  Boolean(savedLoginSettingsSnapshot.value)
  && JSON.stringify(localLoginSettings.value) !== savedLoginSettingsSnapshot.value,
)
const isOfflineDirty = computed(() =>
  Boolean(savedOfflineSnapshot.value)
  && getOfflineGeneralSnapshot(localOffline.value) !== savedOfflineSnapshot.value,
)
const isPasswordFormDirty = computed(() => Boolean(passwordForm.value.old || passwordForm.value.new || passwordForm.value.confirm))
const hasUnsavedSettings = computed(() =>
  showModal.value
  || (Boolean(savedStrategySnapshot.value) && JSON.stringify(localStrategySettings.value) !== savedStrategySnapshot.value)
  || (Boolean(savedAutomationSnapshot.value) && JSON.stringify(localAutomationSettings.value) !== savedAutomationSnapshot.value)
  || isSystemConfigDirty.value
  || isLoginSettingsDirty.value
  || isOfflineDirty.value
  || isPasswordFormDirty.value,
)
useUnsavedEditGuard(hasUnsavedSettings, { guardRoute: true, guardReload: true })

// ==================== 版本更新 ====================
interface IncomingCommitItem {
  hash: string
  shortHash: string
  subject: string
  author: string
  timestampMs: number
}

interface PanelUpdateJob {
  id: string
  pid?: number
  status: 'running' | 'succeeded' | 'failed'
  phase: string
  detail?: string
  startedAt: number
  updatedAt: number
  finishedAt?: number
  exitCode?: number | null
  error?: string
  fromCommit?: string
  targetCommit?: string
  recentLines: string[]
}

interface SystemUpdateState {
  mode: 'source' | 'docker' | 'binary' | 'unknown'
  gitSupported: boolean
  unsupportedReason: string
  applySupported: boolean
  applyUnsupportedReason: string
  branch: string
  detached: boolean
  commit: string
  shortCommit: string
  commitSubject: string
  startupCommit: string
  needsApply: boolean
  updateHint: string
  hostMaintenance: string
  upstream: string
  remote: string
  remoteBranch: string
  behindCount: number
  aheadCount: number
  dirtyFiles: string[]
  incomingCommits: IncomingCommitItem[]
  canCheck: boolean
  canPull: boolean
  canApply: boolean
  deployBusy: boolean
  lastCheckedAt: number | null
  lastCheckError: string
  lastPulledAt: number | null
  job: PanelUpdateJob | null
  releases: RollbackReleaseItem[]
  releasesSummary: ReleasesSummary
  keepBackups?: boolean
}

const emptyReleasesSummary: ReleasesSummary = {
  totalCount: 0,
  compatibleCount: 0,
  outdatedCount: 0,
  totalSizeBytes: 0,
  outdatedSizeBytes: 0,
  orphanHostCount: 0,
  orphanWebCount: 0,
  orphanSizeBytes: 0,
}

const updateStatus = ref<SystemUpdateState | null>(null)
const updateLoading = ref(false)
const updateChecking = ref(false)
const updatePulling = ref(false)
const updateApplying = ref(false)
const updateActionError = ref('')
const updateRequestConfig = { skipErrorToast: true, timeout: 90_000 }
let updateViewActive = true
let updatePollTimer: ReturnType<typeof setTimeout> | null = null

function handleReleaseStatusUpdated(nextStatus: SystemUpdateState) {
  updateStatus.value = nextStatus
  scheduleUpdatePollIfBusy()
}

function clearUpdatePollTimer() {
  if (updatePollTimer) {
    clearTimeout(updatePollTimer)
    updatePollTimer = null
  }
}

function scheduleUpdatePollIfBusy() {
  clearUpdatePollTimer()
  if (!updateViewActive)
    return
  const status = updateStatus.value
  if (status?.job?.status === 'running' || status?.deployBusy) {
    updatePollTimer = setTimeout(() => {
      void loadUpdateStatus({ silent: true })
    }, 2000)
  }
}

async function loadUpdateStatus(options: { silent?: boolean } = {}) {
  if (!options.silent) {
    updateActionError.value = ''
    updateLoading.value = true
  }
  try {
    const { data } = await api.get('/api/system/update/status', updateRequestConfig)
    if (data?.ok && data.data) {
      updateStatus.value = data.data
      scheduleUpdatePollIfBusy()
    }
  }
  catch (e: any) {
    if (!options.silent)
      updateActionError.value = getApiErrorMessage(e, '获取更新状态失败')
    if (updateStatus.value?.job?.status === 'running')
      scheduleUpdatePollIfBusy()
  }
  finally {
    if (!options.silent)
      updateLoading.value = false
  }
}

async function handleCheckSystemUpdates() {
  updateChecking.value = true
  updateActionError.value = ''
  try {
    const { data } = await api.post('/api/system/update/check', {}, updateRequestConfig)
    if (data?.ok && data.data) {
      updateStatus.value = data.data
      scheduleUpdatePollIfBusy()
      if (data.data.behindCount > 0)
        toast.info(`发现 ${data.data.behindCount} 个可拉取更新`)
      else if (data.data.needsApply)
        toast.info(data.data.updateHint)
      else
        toast.success('当前分支已是最新')
    }
    else {
      updateActionError.value = getApiErrorMessage(data, '检查更新失败')
    }
  }
  catch (e: any) {
    updateActionError.value = getApiErrorMessage(e, '检查更新失败')
  }
  finally {
    updateChecking.value = false
  }
}

async function handlePullSystemUpdates() {
  updatePulling.value = true
  updateActionError.value = ''
  try {
    const { data } = await api.post('/api/system/update/pull', {}, updateRequestConfig)
    if (data?.ok && data.data?.status) {
      updateStatus.value = data.data.status
      scheduleUpdatePollIfBusy()
      if (data.data.pulled)
        toast.success(`代码已更新到 ${data.data.toCommit}`)
      else
        toast.info('当前没有可拉取的提交')
    }
    else {
      updateActionError.value = getApiErrorMessage(data, '拉取更新失败')
    }
  }
  catch (e: any) {
    updateActionError.value = getApiErrorMessage(e, '拉取更新失败')
  }
  finally {
    updatePulling.value = false
  }
}

async function handleApplySystemUpdate(pullFirst: boolean) {
  updateApplying.value = true
  updateActionError.value = ''
  try {
    const { data } = await api.post('/api/system/update/apply', { pullFirst }, updateRequestConfig)
    if (data?.ok && data.data?.status) {
      updateStatus.value = data.data.status
      scheduleUpdatePollIfBusy()
      if (data.data.job)
        toast.info('已开始更新，准备新版期间可以继续使用面板')
      else
        toast.success('网页端和服务端均无需更新')
    }
    else {
      updateActionError.value = getApiErrorMessage(data, '启动在线更新失败')
    }
  }
  catch (e: any) {
    updateActionError.value = getApiErrorMessage(e, '启动在线更新失败')
  }
  finally {
    updateApplying.value = false
  }
}

/** 标题行的一句话状态，按任务、待更新、本地异常、最新的优先级取一项。 */
const updateHeadline = computed<{ label: string, tone: 'busy' | 'pending' | 'warn' | 'ok' | 'muted' }>(() => {
  const status = updateStatus.value
  if (!status)
    return { label: '', tone: 'muted' }
  if (status.job?.status === 'running' || status.deployBusy)
    return { label: '更新中', tone: 'busy' }
  if (!status.gitSupported)
    return { label: '不支持在线更新', tone: 'muted' }
  if (status.behindCount > 0)
    return { label: `${status.behindCount} 个可更新`, tone: 'pending' }
  if (status.needsApply)
    return { label: '待应用', tone: 'pending' }
  if (status.dirtyFiles.length || status.aheadCount > 0)
    return { label: '本地有改动', tone: 'warn' }
  if (status.hostMaintenance)
    return { label: '游戏连接服务', tone: 'muted' }
  if (!status.lastCheckedAt)
    return { label: '未检查', tone: 'muted' }
  return { label: '已是最新', tone: 'ok' }
})

function formatUpdateTimestamp(ms: number | null | undefined): string {
  if (!ms)
    return '未检查'
  const date = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getMonth() + 1}-${date.getDate()} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

watch(() => statusStore.realtimeReconnectCount, (count) => {
  if (count <= 0)
    return
  void loadUpdateStatus({ silent: true })
  void appUpdateStore.checkVersionNow(true)
})

onBeforeUnmount(() => {
  updateViewActive = false
  clearUpdatePollTimer()
  if (passwordHighlightTimer)
    clearTimeout(passwordHighlightTimer)
})
</script>

<template>
  <div class="settings-page page-stack">
    <div class="settings-content">
      <PageTabs :value="activeTab" @update:value="setActiveTab">
        <NTab v-for="tab in visibleTabs" :key="tab.key" :name="tab.key">
          <span class="inline-flex items-center gap-2">
            <span :class="tab.icon" />
            {{ tab.label }}
          </span>
        </NTab>
      </PageTabs>

      <div class="settings-body">
        <div
          v-if="hasRestoredDraft && currentAccountId"
          class="mb-4 flex flex-wrap items-center justify-between gap-3 border border-warning-border rounded-lg bg-warning-soft px-4 py-3 text-sm text-warning"
          role="status"
        >
          <span>已恢复你上次未保存的草稿（当前账号草稿未丢失，可继续编辑后保存）。</span>
          <BaseButton variant="secondary" size="sm" @click="discardRestoredDraft">
            放弃草稿
          </BaseButton>
        </div>

        <!-- 账号管理 -->
        <div v-if="activeTab === 'account'" class="space-y-4">
          <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <h3 class="text-lg text-ink font-bold">
              账号管理
            </h3>
            <div class="flex flex-wrap gap-2">
              <BaseButton
                variant="secondary"
                size="sm"
                :disabled="stoppedAccountsCount === 0"
                @click="openClearStoppedConfirm"
              >
                <span class="i-carbon-trash-can mr-2" />
                <span class="hidden sm:inline">一键清理</span>
                <span class="sm:hidden">清理</span>
                ({{ stoppedAccountsCount }})
              </BaseButton>
              <BaseButton
                variant="primary"
                size="sm"
                @click="openAddModal"
              >
                <span class="i-carbon-add mr-2" />
                添加账号
              </BaseButton>
            </div>
          </div>

          <div
            v-if="clearStoppedFailures.length > 0"
            class="border border-danger-border rounded-lg bg-danger-soft p-4 text-sm"
            role="alert"
          >
            <div class="flex items-center justify-between gap-2 font-medium text-danger">
              <span>部分账号清理失败（失败账号仍保留在列表中，可重试）</span>
              <button type="button" class="text-xs underline" @click="clearStoppedFailures = []">关闭</button>
            </div>
            <ul class="mt-2 space-y-1 text-xs text-danger">
              <li v-for="item in clearStoppedFailures" :key="item">
                {{ item }}
              </li>
            </ul>
          </div>

          <div v-if="accountStore.loading && accounts.length === 0" class="py-8 text-center text-ink-3">
            <span class="i-carbon-circle-dash mb-2 inline-block animate-spin text-2xl" />
            <div>正在加载账号列表…</div>
          </div>

          <div
            v-else-if="accountStore.accountsError && accounts.length === 0"
            class="farm-card rounded-2xl bg-surface1 py-10 text-center shadow-2"
            role="alert"
          >
            <div class="i-carbon-warning-alt mb-3 inline-block text-4xl text-danger" />
            <p class="mb-4 text-sm text-danger">
              账号列表加载失败：{{ accountStore.accountsError }}
            </p>
            <BaseButton variant="primary" size="sm" :loading="accountStore.loading" @click="accountStore.fetchAccounts()">
              重试
            </BaseButton>
          </div>

          <div v-else-if="accounts.length === 0" class="farm-card rounded-2xl bg-surface1 py-12 text-center shadow-2">
            <div class="i-carbon-user-avatar mb-4 inline-block text-4xl text-ink-3" />
            <p class="mb-4 text-ink-3">
              暂无账号
            </p>
            <BaseButton
              variant="text"
              size="sm"
              @click="openAddModal"
            >
              立即添加
            </BaseButton>
          </div>

          <div
            v-else-if="accountStore.accountsError"
            class="flex flex-wrap items-center justify-between gap-2 border border-warning-border rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning"
          >
            <span>账号列表刷新失败（当前显示上次列表）：{{ accountStore.accountsError }}</span>
            <BaseButton size="sm" variant="secondary" @click="accountStore.fetchAccounts()">
              重试
            </BaseButton>
          </div>

          <div v-if="accounts.length > 0" class="grid grid-cols-1 gap-4 lg:grid-cols-3 sm:grid-cols-2 xl:grid-cols-4">
            <div
              v-for="acc in accounts"
              :key="acc.id"
              class="cursor-pointer border cartoon-card rounded-2xl bg-surface1 p-3 shadow-2 transition-[border-color,box-shadow] duration-200 sm:p-4"
              :class="String(currentAccountId) === String(acc.id) ? 'ring-2' : 'border-transparent'"
              :style="String(currentAccountId) === String(acc.id)
                ? { borderColor: 'var(--theme-primary)', backgroundColor: 'rgba(var(--theme-primary-rgb, 59, 130, 246), 0.1)' }
                : {}"
              @click="selectAccount(acc)"
            >
              <div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                <div class="min-w-0 flex flex-1 items-center gap-3">
                  <div class="h-10 w-10 flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-surface2 sm:h-12 sm:w-12">
                    <img
                      v-if="canShowAccountAvatar(acc)"
                      :src="getAccountAvatar(acc)"
                      class="h-full w-full object-cover"
                      @error="handleAccountAvatarError(acc)"
                    >
                    <span v-else class="i-carbon-user text-xl text-ink-3 sm:text-2xl" />
                  </div>
                  <div class="min-w-0 flex-1">
                    <h4 class="truncate text-base font-bold sm:text-lg">
                      {{ acc.name || acc.nick || acc.id }}
                    </h4>
                    <div class="mt-0.5 flex flex-wrap items-center gap-1.5">
                      <span
                        v-if="acc.platform"
                        class="rounded px-1.5 py-0.5 text-[10px] leading-tight font-medium"
                        :class="getPlatformClass(acc.platform)"
                      >
                        {{ getPlatformLabel(acc.platform) }}
                      </span>
                      <span class="truncate text-xs text-ink-3 sm:text-sm">
                        {{ acc.uin || '未绑定' }}
                      </span>
                    </div>
                  </div>
                </div>
                <div class="flex items-center justify-end gap-2 sm:flex-col sm:items-end">
                  <span class="flex items-center gap-1 text-xs text-ink-3 sm:hidden">
                    <div class="h-2 w-2 rounded-full" :class="getAccountRuntimeStatus(acc).dotClass" />
                    {{ getAccountRuntimeStatus(acc).text }}
                  </span>
                  <BaseButton
                    variant="secondary"
                    size="sm"
                    class="border rounded-full shadow-1 transition-[background-color,color,border-color,transform] duration-500 ease-in-out sm:w-24 active:scale-95"
                    :class="isAccountActive(acc) ? 'border-danger-border bg-danger-soft text-danger hover:bg-danger-hover focus:ring-danger active:border-danger-border ' : 'border-success-border bg-success-soft text-success hover:bg-success-hover focus:ring-success active:border-success-border '"
                    :loading="togglingIds.has(String(acc.id))"
                    :disabled="isAccountToggleDisabled(acc)"
                    @click.stop="toggleAccount(acc)"
                  >
                    <span v-if="!isAccountToggleDisabled(acc)" class="mr-1" :class="isAccountActive(acc) ? 'i-carbon-stop-filled' : 'i-carbon-play-filled'" />
                    {{ getAccountToggleLabel(acc) }}
                  </BaseButton>
                </div>
              </div>

              <div class="mt-3 flex items-center justify-between border-t border-line pt-3 sm:mt-4 sm:pt-4">
                <div class="hidden items-center gap-2 text-sm text-ink-3 sm:flex">
                  <span class="flex items-center gap-1">
                    <div class="h-2 w-2 rounded-full" :class="getAccountRuntimeStatus(acc).dotClass" />
                    {{ getAccountRuntimeStatus(acc).text }}
                  </span>
                </div>

                <div class="flex flex-1 justify-end gap-1 sm:flex-initial sm:gap-2">
                  <BaseButton
                    variant="ghost"
                    class="min-h-[36px] min-w-[36px] !p-2"
                    title="设置"
                    @click.stop="openSettings(acc)"
                  >
                    <span class="i-carbon-settings" />
                  </BaseButton>
                  <BaseButton
                    variant="ghost"
                    class="min-h-[36px] min-w-[36px] !p-2"
                    title="编辑"
                    @click.stop="openEditModal(acc)"
                  >
                    <span class="i-carbon-edit" />
                  </BaseButton>
                  <BaseButton
                    variant="ghost"
                    class="min-h-[36px] min-w-[36px] text-danger !p-2 hover:text-danger"
                    title="删除"
                    @click.stop="handleDelete(acc)"
                  >
                    <span class="i-carbon-trash-can" />
                  </BaseButton>
                </div>
              </div>
            </div>
          </div>

          <AccountModal
            :show="showModal"
            :edit-data="editingAccount"
            @close="showModal = false"
            @saved="handleSaved"
          />

          <ConfirmModal
            :show="showDeleteConfirm"
            :loading="deleteLoading"
            title="删除账号"
            :message="accountToDelete ? `确定要删除账号 ${accountToDelete.name || accountToDelete.id} 吗?` : ''"
            confirm-text="删除"
            type="danger"
            @close="!deleteLoading && (showDeleteConfirm = false)"
            @cancel="!deleteLoading && (showDeleteConfirm = false)"
            @confirm="confirmDelete"
          />

          <ConfirmModal
            :show="showClearStoppedConfirm"
            :loading="clearStoppedLoading"
            title="一键清理已停止账号"
            :message="`确定要清理 ${stoppedAccountsCount} 个已停止的账号吗？此操作不可恢复！`"
            confirm-text="确认清理"
            type="danger"
            @close="!clearStoppedLoading && (showClearStoppedConfirm = false)"
            @cancel="!clearStoppedLoading && (showClearStoppedConfirm = false)"
            @confirm="confirmClearStopped"
          />
        </div>

        <!-- 策略设置 -->
        <div v-else-if="activeTab === 'strategy' && !inRanch" class="space-y-4">
          <div class="flex items-center justify-between">
            <h3 class="flex items-center gap-2 text-lg text-ink font-bold">
              <div class="i-fas-cog text-lg" />
              策略设置
              <span v-if="currentAccountName" class="ml-2 text-sm text-ink-3 font-normal">
                ({{ currentAccountName }})
              </span>
            </h3>
          </div>

          <div v-if="settingsLoading" class="py-4 text-center text-ink-3">
            <span class="i-carbon-circle-dash mx-auto mb-2 inline-block animate-spin text-2xl" />
            <p>加载中…</p>
          </div>

          <div v-else-if="!currentAccountId" class="py-8 text-center text-ink-3">
            <div class="i-carbon-settings mx-auto mb-2 text-3xl text-ink-3" />
            <p>请先选择账号</p>
          </div>

          <div
            v-else-if="loadedAccountId !== currentAccountId"
            class="farm-card space-y-3 rounded-2xl border border-danger-border p-6 text-center shadow-2"
            role="alert"
          >
            <div class="i-carbon-warning-alt mx-auto text-3xl text-danger" />
            <p class="text-sm text-danger font-medium">
              当前账号（{{ currentAccountName || currentAccountId }}）设置加载失败
            </p>
            <p class="text-xs text-ink-3">
              {{ settingsLoadError || '读取账号设置未成功，可点击下方按钮就地重新加载，无需切换账号或刷新页面。' }}
            </p>
            <BaseButton variant="primary" size="sm" @click="reloadCurrentAccountSettings">
              重新加载本页设置
            </BaseButton>
          </div>

          <div
            v-else
            class="space-y-4"
            :class="{ 'bulk-save-lock': bulkAccountSettingsSaving }"
            :inert="bulkAccountSettingsSaving"
          >
            <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
              <BaseSelect
                v-model="localStrategySettings.plantingStrategy"
                label="种植策略"
                :options="plantingStrategyOptions"
                :disabled="bulkAccountSettingsSaving"
              />
              <div v-if="localStrategySettings.plantingStrategy === 'preferred'">
                <BaseSelect
                  v-model="localStrategySettings.preferredSeedId"
                  label="优先种植种子"
                  :options="preferredSeedOptions"
                  :disabled="seedOptionsUnavailable || bulkAccountSettingsSaving"
                />
                <button
                  v-if="seedOptionsUnavailable"
                  type="button"
                  class="mt-1 text-xs text-success underline"
                  @click="retrySeedOptions"
                >
                  种子数据未加载（点击重试）
                </button>
              </div>
              <div v-else-if="localStrategySettings.plantingStrategy === 'bag_priority' && localStrategySettings.bagSeedFallbackStrategy === 'preferred'">
                <BaseSelect
                  v-model="localStrategySettings.preferredSeedId"
                  label="优先种植种子"
                  :options="preferredSeedOptions"
                  :disabled="seedOptionsUnavailable || bulkAccountSettingsSaving"
                  @change="handlePreferredSeedChange"
                />
                <button
                  v-if="seedOptionsUnavailable"
                  type="button"
                  class="mt-1 text-xs text-success underline"
                  @click="retrySeedOptions"
                >
                  种子数据未加载（点击重试）
                </button>
              </div>
              <div v-else class="flex flex-col gap-1.5">
                <label class="text-sm text-ink-2 font-medium">
                  {{ localStrategySettings.plantingStrategy === 'bag_priority' ? '第二优先策略预览' : '策略选种预览' }}
                </label>
                <div
                  class="w-full flex items-center justify-between border border-line rounded-lg bg-surface2 px-3 py-2 text-ink-3"
                  :class="{ 'cursor-pointer hover:border-success': strategyPreviewRetryable }"
                  :role="strategyPreviewRetryable ? 'button' : undefined"
                  @click="strategyPreviewRetryable && retrySeedOptions()"
                >
                  <span class="truncate">{{ strategyPreviewDisplayText }}</span>
                  <span class="shrink-0 text-lg text-ink-3">{{ strategyPreviewRetryable ? '↻' : '▼' }}</span>
                </div>
                <p v-if="seedOptionsError" class="text-xs text-danger">
                  {{ seedOptionsError }}
                </p>
              </div>
            </div>

            <div v-if="localStrategySettings.plantingStrategy === 'bag_priority'" class="space-y-3">
              <BaseSelect
                v-model="localStrategySettings.bagSeedFallbackStrategy"
                label="第二优先策略"
                :options="BAG_FALLBACK_STRATEGY_OPTIONS"
                @change="handleBagFallbackStrategyChange"
              />
              <div class="border border-line rounded-lg bg-surface-inset p-3">
                <BaseSwitch
                  v-model="localStrategySettings.bagSeedMultiLandReservationEnabled"
                  label="为高优先级多格种子预留土地"
                />
                <p class="mt-1 text-xs text-ink-3">
                  开启后可能暂时留空部分土地，直到明确排在前面的多格种子凑齐连续布局。默认关闭。
                </p>
              </div>
              <div class="border border-line rounded-lg bg-surface-inset p-3 space-y-2">
                <div>
                  <div class="text-sm text-ink font-semibold">
                    默认种植土地
                  </div>
                  <p class="mt-1 text-xs text-ink-3">
                    没有单独设置土地的背包种子，按这里勾选的类型种植；种子卡片上的单独设置优先级更高。不勾或勾满即为不限制。
                  </p>
                </div>
                <NCheckboxGroup
                  :value="localStrategySettings.bagSeedDefaultLandTypes"
                  @update:value="setBagSeedDefaultLandTypes"
                >
                  <div class="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                    <NCheckbox
                      v-for="option in fertilizerLandTypeOptions"
                      :key="option.value"
                      :value="option.value"
                      size="small"
                    >
                      <span class="text-xs">{{ option.label }}</span>
                    </NCheckbox>
                  </div>
                </NCheckboxGroup>
                <p class="text-[11px] text-ink-3">
                  当前：{{ localStrategySettings.bagSeedDefaultLandTypes.length === 0
                    ? '不限制'
                    : `仅种 ${fertilizerLandTypeOptions.filter(option => localStrategySettings.bagSeedDefaultLandTypes.includes(option.value)).map(option => option.label).join('、')}` }}
                </p>
              </div>
              <div class="border border-line rounded-lg bg-surface-inset p-3 space-y-3">
                <div class="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div class="text-sm text-ink font-semibold">
                      背包种子优先顺序
                    </div>
                    <p class="mt-1 text-xs text-ink-3">
                      先按下方顺序消耗背包中的 1x1 / 2x2 种子；背包种子不足时，再按“第二优先策略”补种。切换第二优先策略或重置时会据此重新排序。
                    </p>
                    <p class="mt-1 text-xs text-ink-3">
                      配了土地限制的种子会先占用它能种的地块，再由不限制的种子使用剩余空地。
                    </p>
                  </div>
                  <NButton
                    size="tiny"
                    secondary
                    @click="resetBagSeedPriority"
                  >
                    重置顺序
                  </NButton>
                </div>
                <div v-if="bagSeedsLoading" class="py-4 text-center text-sm text-ink-3">
                  加载中…
                </div>
                <div v-else-if="bagSeedsError" class="py-4 text-center text-sm text-danger space-y-2">
                  <p>{{ bagSeedsError }}</p>
                  <BaseButton size="sm" variant="secondary" @click="retryBagSeeds">
                    重试
                  </BaseButton>
                </div>
                <div v-else-if="bagSeeds.length === 0" class="py-4 text-center text-sm text-ink-3">
                  背包中暂无 1x1 / 2x2 种子
                </div>
                <div v-else class="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                  <BagSeedPriorityItem
                    v-for="(seed, index) in sortedBagSeeds"
                    :key="seed.seedId"
                    :seed="seed"
                    :index="index"
                    :land-types="localStrategySettings.bagSeedLandTypes[String(seed.seedId)]"
                    :land-type-options="fertilizerLandTypeOptions"
                    :dragging="draggingBagSeedId === seed.seedId"
                    :can-move-up="index > 0"
                    :can-move-down="index < sortedBagSeeds.length - 1"
                    @move-up="moveBagSeedUp(seed.seedId)"
                    @move-down="moveBagSeedDown(seed.seedId)"
                    @update:land-types="setBagSeedLandTypes(seed.seedId, $event)"
                    @drag-start="startBagSeedDrag(seed.seedId, $event)"
                    @drag-end="endBagSeedDrag"
                    @drag-over="dragOverBagSeed(seed.seedId, $event)"
                    @drop="dropBagSeed(seed.seedId, $event)"
                  />
                </div>
                <div v-if="orphanRestrictedSeeds.length > 0" class="border-t border-warning-border pt-2">
                  <div class="text-xs text-warning">
                    未持有但已配限制
                  </div>
                  <p class="mt-1 text-[11px] text-warning">
                    这些种子当前不在背包中，限制已保留，重新入库后仍生效。
                  </p>
                  <div class="mt-2 flex flex-wrap gap-1.5">
                    <span
                      v-for="item in orphanRestrictedSeeds"
                      :key="item.seedId"
                      class="inline-flex items-center gap-1 rounded-full bg-warning-soft px-2 py-1 text-[11px] text-warning"
                    >
                      {{ item.name }} · {{ item.scope }}
                      <button
                        type="button"
                        class="i-carbon-close text-warning hover:text-warning"
                        :title="`清除 ${item.name} 的土地限制`"
                        :aria-label="`清除 ${item.name} 的土地限制`"
                        @click="setBagSeedLandTypes(item.seedId, [])"
                      />
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <LandTypeSeedSettings
              v-model:overrides="localStrategySettings.plantingLandOverrides"
              :land-type-options="fertilizerLandTypeOptions"
              :available-seeds="seedOptions"
              :bag-seeds="bagSeeds"
              :loading="bagSeedsLoading"
              :error="bagSeedsError"
              @refresh="refreshPlantingSeedSources"
            />

            <TwoByTwoRegionSettings
              v-model:region="localStrategySettings.twoByTwoRegion"
            />

            <div class="grid grid-cols-2 gap-3 md:grid-cols-4">
              <BaseInput
                v-model.number="localStrategySettings.intervals.farmMin"
                label="农场巡查最小 (秒)"
                type="number"
                min="1"
              />
              <BaseInput
                v-model.number="localStrategySettings.intervals.farmMax"
                label="农场巡查最大 (秒)"
                type="number"
                min="1"
              />
            </div>

            <div class="grid grid-cols-2 gap-3 md:grid-cols-2">
              <BaseInput
                v-model.number="localStrategySettings.intervals.friendMin"
                label="好友任务最小 (秒)"
                type="number"
                min="1"
              />
              <BaseInput
                v-model.number="localStrategySettings.intervals.friendMax"
                label="好友任务最大 (秒)"
                type="number"
                min="1"
              />
            </div>

            <div class="flex flex-wrap items-center gap-4 border-t pt-3">
              <BaseSwitch
                v-model="localStrategySettings.friendQuietHours.enabled"
                label="启用静默时段"
              />
              <div class="flex items-center gap-2">
                <NTimePicker
                  v-model:formatted-value="localStrategySettings.friendQuietHours.start"
                  class="w-28"
                  format="HH:mm"
                  value-format="HH:mm"
                  :clearable="false"
                  :disabled="!localStrategySettings.friendQuietHours.enabled"
                  size="small"
                />
                <span class="text-xs text-ink-3">-</span>
                <NTimePicker
                  v-model:formatted-value="localStrategySettings.friendQuietHours.end"
                  class="w-28"
                  format="HH:mm"
                  value-format="HH:mm"
                  :clearable="false"
                  :disabled="!localStrategySettings.friendQuietHours.enabled"
                  size="small"
                />
              </div>
              <BaseSwitch
                v-model="localStrategySettings.friendQuietHours.continueFarm"
                label="静默时继续农场巡查"
                :disabled="!localStrategySettings.friendQuietHours.enabled"
              />
            </div>

            <div class="flex flex-wrap items-center gap-4 border-t pt-3">
              <BaseSwitch
                v-model="localStrategySettings.friendStealQuietHours.enabled"
                label="偷菜独立静默时段"
              />
              <div class="flex items-center gap-2">
                <NTimePicker
                  v-model:formatted-value="localStrategySettings.friendStealQuietHours.start"
                  class="w-28"
                  format="HH:mm"
                  value-format="HH:mm"
                  :clearable="false"
                  :disabled="!localStrategySettings.friendStealQuietHours.enabled"
                  size="small"
                />
                <span class="text-xs text-ink-3">-</span>
                <NTimePicker
                  v-model:formatted-value="localStrategySettings.friendStealQuietHours.end"
                  class="w-28"
                  format="HH:mm"
                  value-format="HH:mm"
                  :clearable="false"
                  :disabled="!localStrategySettings.friendStealQuietHours.enabled"
                  size="small"
                />
              </div>
              <span class="text-xs text-ink-3">只停偷菜，帮忙与捣乱照旧；与上面的静默时段独立。</span>
            </div>

            <div class="border-t pt-3 space-y-3">
              <h4 class="text-sm text-ink-2 font-medium">
                种植与偷菜延迟设置
              </h4>
              <div class="grid grid-cols-1 gap-3 md:grid-cols-3">
                <BaseSwitch
                  v-model="localStrategySettings.plantOrderRandom"
                  label="种植顺序随机"
                />
                <BaseInput
                  v-model.number="localStrategySettings.plantDelaySeconds"
                  label="种植延迟 (秒)"
                  type="number"
                  min="0"
                  max="60"
                />
                <BaseInput
                  v-model.number="localStrategySettings.stealDelaySeconds"
                  label="偷菜延迟 (秒)"
                  type="number"
                  min="0"
                  max="300"
                />
              </div>
            </div>

            <div v-if="bulkSaveReport" class="border border-line rounded-lg bg-surface-inset p-3 text-xs space-y-2">
              <div class="font-medium text-ink">
                批量保存结果：共 {{ bulkSaveReport.total }} 个账号，成功 {{ bulkSaveReport.succeededCount }} 个，失败 {{ bulkSaveReport.failedCount }} 个<template v-if="bulkSaveReport.cancelledCount">
                  ，已取消未执行 {{ bulkSaveReport.cancelledCount }} 个
                </template>
              </div>
              <div v-if="bulkSaveReport.successes.length" class="text-success">
                <span class="font-medium">成功账号：</span>{{ bulkSaveReport.successes.join('、') }}
              </div>
              <div v-if="bulkSaveReport.failures.some(f => f.kind !== 'write')" class="text-warning">
                <div class="font-medium">已写入但校验不一致（请到对应账号核对）：</div>
                <ul class="list-disc pl-5">
                  <li v-for="item in bulkSaveReport.failures.filter(f => f.kind !== 'write')" :key="item.name">
                    {{ item.name }}（{{ item.kindLabel }}）：{{ item.reason }}
                  </li>
                </ul>
              </div>
              <div v-if="bulkSaveReport.failures.some(f => f.kind === 'write')" class="text-danger">
                <div class="font-medium">写入失败账号（未写入成功，可重试）：</div>
                <ul class="list-disc pl-5">
                  <li v-for="item in bulkSaveReport.failures.filter(f => f.kind === 'write')" :key="item.name">
                    {{ item.name }}：{{ item.reason }}
                  </li>
                </ul>
              </div>
            </div>

            <div class="flex flex-wrap items-center justify-end gap-2 border-t pt-3">
              <span v-if="bulkAccountSettingsSaving && bulkSaveProgress" class="mr-auto text-xs text-info" role="status">
                正在保存 {{ bulkSaveProgress.current }}/{{ bulkSaveProgress.total }}<template v-if="bulkSaveProgress.accountName">：{{ bulkSaveProgress.accountName }}</template>
              </span>
              <BaseButton
                v-if="bulkAccountSettingsSaving"
                variant="danger"
                size="sm"
                :disabled="bulkSaveCancelRequested"
                @click="cancelBulkAccountSettingsSave"
              >
                {{ bulkSaveCancelRequested ? '正在取消…' : '取消后续保存' }}
              </BaseButton>
              <BaseButton
                variant="secondary"
                size="sm"
                :loading="bulkAccountSettingsSaving"
                :disabled="strategySaving || automationSaving || accounts.length === 0 || bulkAccountSettingsSaving"
                @click="openBulkSaveConfirm"
              >
                一键保存到所有账号
              </BaseButton>
              <BaseButton
                variant="primary"
                size="sm"
                :loading="strategySaving"
                :disabled="bulkAccountSettingsSaving"
                @click="saveStrategySettings"
              >
                保存策略设置
              </BaseButton>
            </div>
          </div>
        </div>

        <!-- 自动控制 -->
        <div v-else-if="activeTab === 'automation'" class="space-y-4">
          <div class="flex items-center justify-between">
            <h3 class="text-lg text-ink font-bold">
              自动控制
              <span v-if="currentAccountName" class="ml-2 text-sm text-ink-3 font-normal">
                ({{ currentAccountName }})
              </span>
            </h3>
          </div>

          <div v-if="settingsLoading || (isRestaurantSpace && initializingSettings)" class="py-4 text-center text-ink-3">
            <span class="i-carbon-circle-dash mx-auto mb-2 inline-block animate-spin text-2xl" />
            <p>加载中…</p>
          </div>

          <div v-else-if="!currentAccountId" class="py-8 text-center text-ink-3">
            <div class="i-carbon-settings mx-auto mb-2 text-3xl text-ink-3" />
            <p>请先选择账号</p>
          </div>

          <div
            v-else-if="loadedAccountId !== currentAccountId"
            class="farm-card space-y-3 rounded-2xl border border-danger-border p-6 text-center shadow-2"
            role="alert"
          >
            <div class="i-carbon-warning-alt mx-auto text-3xl text-danger" />
            <p class="text-sm text-danger font-medium">
              当前账号（{{ currentAccountName || currentAccountId }}）自动控制设置加载失败
            </p>
            <p class="text-xs text-ink-3">
              {{ settingsLoadError || '读取账号设置未成功，可点击下方按钮就地重新加载，无需切换账号或刷新页面。' }}
            </p>
            <BaseButton variant="primary" size="sm" @click="reloadCurrentAccountSettings">
              重新加载本页设置
            </BaseButton>
          </div>

          <template v-else>
            <div class="space-y-2">
              <div
                v-if="automationSaveNotice"
                class="flex items-center justify-between gap-3 rounded-lg px-4 py-2.5 text-sm"
                :class="automationSaveNotice.type === 'danger' ? 'border border-danger-border bg-danger-soft text-danger' : 'border border-success-border bg-success-soft text-success'"
                role="status"
              >
                <span>设置保存结果：{{ automationSaveNotice.text }}</span>
                <button type="button" class="text-xs underline" @click="automationSaveNotice = null">关闭</button>
              </div>
              <div
                v-if="fertilizerBuyResult"
                class="flex flex-wrap items-center justify-between gap-3 rounded-lg px-4 py-2.5 text-sm"
                :class="fertilizerBuyResult.status === 'error' ? 'border border-danger-border bg-danger-soft text-danger' : fertilizerBuyResult.status === 'success' ? 'border border-success-border bg-success-soft text-success' : 'border border-line bg-surface-inset text-ink-2'"
                role="status"
              >
                <span>化肥自动购买结果：{{ fertilizerBuyResult.text }}</span>
                <BaseButton
                  v-if="fertilizerBuyResult.status === 'error'"
                  size="sm"
                  variant="secondary"
                  :loading="fertilizerBuyRetrying"
                  @click="retryFertilizerAutoBuy"
                >
                  重试
                </BaseButton>
              </div>
            </div>

            <div :class="{ 'bulk-save-lock': bulkAccountSettingsSaving }" :inert="bulkAccountSettingsSaving">
              <AutomationSettingsForm
                v-model="localAutomationSettings"
                :saving="automationSaving || bulkAccountSettingsSaving"
                :in-ranch="inRanch"
                :scope="isRestaurantSpace ? 'restaurant' : 'default'"
                :account-id="currentAccountId || ''"
                :connected="!!currentAccountId && isAccountConnected(currentAccountId)"
                :fertilizer-land-type-options="fertilizerLandTypeOptions"
                :fertilizer-options="fertilizerOptions"
                @save="saveAutomationSettings"
              />
            </div>
          </template>
        </div>

        <!-- 系统设置 -->
        <div v-else-if="activeTab === 'system'" class="space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h3 class="text-lg text-ink font-bold">
              系统设置
            </h3>
            <BaseButton variant="secondary" size="sm" title="跳转到本页底部的密码修改表单" @click="scrollToPasswordCard(true)">
              <span class="i-carbon-password mr-1" />
              修改管理员密码
            </BaseButton>
          </div>
          <PanelUserTokenCards />
          <AccountKeepAliveCard @notify="(message, type) => type === 'danger' ? toast.error(message) : toast.success(message)" />
          <GameResourceSyncPanel />
          <GiftCodeRedeemPanel />

          <div class="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
            <div class="min-w-0 space-y-4">
              <section class="farm-card rounded-lg p-4">
                <div class="mb-4 flex items-start gap-3">
                  <div class="h-9 w-9 flex shrink-0 items-center justify-center rounded-lg bg-info-soft text-info">
                    <span class="i-carbon-settings-adjust text-xl" />
                  </div>
                  <div>
                    <h4 class="text-base text-ink font-bold">
                      运行环境
                    </h4>
                    <p class="mt-0.5 text-xs text-ink-3">
                      服务器连接、时区与客户端设备参数
                    </p>
                  </div>
                </div>

                <div v-if="systemConfigLoading && !systemConfigLoaded" class="py-8 text-center text-ink-3">
                  <span class="i-svg-spinners-90-ring-with-bg inline-block text-2xl" />
                  <p class="mt-2 text-xs">正在加载系统配置…</p>
                </div>
                <div
                  v-else-if="!systemConfigLoaded"
                  class="space-y-3 rounded-lg border border-danger-border bg-danger-soft p-4 text-center"
                  role="alert"
                >
                  <p class="text-sm text-danger font-medium">
                    系统配置加载失败
                  </p>
                  <p class="text-xs text-danger">
                    {{ systemConfigError || '未能从服务器读取系统配置，请重试。加载成功前不可保存默认配置。' }}
                  </p>
                  <BaseButton variant="primary" size="sm" :loading="systemConfigLoading" @click="loadSystemConfig()">
                    重试
                  </BaseButton>
                </div>
                <div v-else class="space-y-3">
                  <div
                    v-if="systemConfigError"
                    class="flex flex-wrap items-center justify-between gap-2 border border-warning-border rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning"
                  >
                    <span>系统配置刷新失败（显示上次已加载配置）：{{ systemConfigError }}</span>
                    <BaseButton size="sm" variant="secondary" :loading="systemConfigLoading" @click="loadSystemConfig()">
                      重试
                    </BaseButton>
                  </div>
                  <div v-if="devicePresets.length" class="border border-line rounded-lg bg-surface-inset p-3">
                    <label class="mb-2 block text-sm text-ink-2 font-medium">设备预设</label>
                    <div class="flex flex-wrap gap-2">
                      <NButton
                        v-for="preset in devicePresets"
                        :key="preset.id"
                        size="small"
                        :type="selectedPresetId === preset.id ? 'primary' : 'default'"
                        :secondary="selectedPresetId !== preset.id"
                        :title="preset.description"
                        @click="applyDevicePreset(preset.id)"
                      >
                        {{ preset.name }}
                      </NButton>
                    </div>
                  </div>

                  <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <BaseInput
                      v-model="localSystemConfig.serverUrl"
                      label="服务器地址"
                      type="text"
                      placeholder="wss://..."
                    />
                    <div>
                      <BaseSelect
                        v-model="localSystemConfig.timeZone"
                        label="系统时区"
                        :options="timeZoneOptions"
                      />
                      <p class="mt-1 text-xs text-ink-3 leading-relaxed">
                        礼包、任务、安静时段和日志均以此时区为准。
                      </p>
                    </div>
                  </div>

                  <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div class="border border-line rounded-lg bg-surface-inset p-3">
                      <label class="mb-2 block text-sm text-ink-2 font-medium">平台</label>
                      <div class="flex flex-wrap gap-2">
                        <NButton
                          v-for="option in platformOptions"
                          :key="option.value"
                          size="small"
                          :type="localSystemConfig.platform === option.value ? 'primary' : 'default'"
                          :secondary="localSystemConfig.platform !== option.value"
                          @click="localSystemConfig.platform = option.value"
                        >
                          {{ option.label }}
                        </NButton>
                      </div>
                    </div>
                    <div class="border border-line rounded-lg bg-surface-inset p-3">
                      <label class="mb-2 block text-sm text-ink-2 font-medium">系统</label>
                      <div class="flex flex-wrap gap-2">
                        <NButton
                          v-for="option in osOptions"
                          :key="option.value"
                          size="small"
                          :type="localSystemConfig.deviceInfo.os === option.value ? 'primary' : 'default'"
                          :secondary="localSystemConfig.deviceInfo.os !== option.value"
                          @click="localSystemConfig.deviceInfo.os = option.value; localSystemConfig.os = option.value"
                        >
                          {{ option.label }}
                        </NButton>
                      </div>
                    </div>
                  </div>

                  <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <BaseInput
                      v-model="localSystemConfig.deviceInfo.clientVersion"
                      label="QQ 客户端版本"
                      type="text"
                      :placeholder="defaultSystemConfig.deviceInfo.clientVersion || '从服务器加载中…'"
                    />
                    <BaseInput
                      v-model="localSystemConfig.wxClientVersion"
                      label="微信客户端版本"
                      type="text"
                      :placeholder="defaultSystemConfig.wxClientVersion || '从服务器加载中…'"
                    />
                    <BaseInput
                      v-model="localSystemConfig.deviceInfo.sysSoftware"
                      label="系统版本"
                      type="text"
                      placeholder="Windows 10"
                    />
                    <BaseInput
                      v-model="localSystemConfig.deviceInfo.deviceId"
                      label="设备标识"
                      type="text"
                      placeholder="DESKTOP-PC<WPC>"
                    />
                    <BaseInput
                      v-model="localSystemConfig.deviceInfo.memory"
                      label="内存 (MB)"
                      type="text"
                      placeholder="16384"
                    />
                    <BaseInput
                      v-model="localSystemConfig.deviceInfo.network"
                      label="网络"
                      type="text"
                      placeholder="wifi"
                    />
                    <BaseInput
                      v-model="localSystemConfig.deviceInfo.userAgent"
                      label="User-Agent"
                      type="text"
                      placeholder="Mozilla/5.0 ..."
                    />
                  </div>

                  <div class="flex justify-end gap-2 border-t pt-3">
                    <BaseButton
                      variant="secondary"
                      size="sm"
                      :loading="systemConfigResetting"
                      :disabled="systemConfigSaving || systemConfigResetting || !systemConfigLoaded"
                      @click="openResetSystemConfigConfirm"
                    >
                      重置
                    </BaseButton>
                    <BaseButton
                      variant="primary"
                      size="sm"
                      :loading="systemConfigSaving"
                      :disabled="systemConfigSaving || systemConfigResetting || systemConfigLoading || !systemConfigLoaded"
                      @click="handleSaveSystemConfig"
                    >
                      保存运行环境
                    </BaseButton>
                  </div>
                </div>
              </section>

              <section class="farm-card rounded-lg p-4">
                <div class="mb-4 flex items-start gap-3">
                  <div class="h-9 w-9 flex shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
                    <span class="i-carbon-login text-xl" />
                  </div>
                  <div>
                    <h4 class="text-base text-ink font-bold">
                      登录设置
                    </h4>
                    <p class="mt-0.5 text-xs text-ink-3">
                      控制添加账号时可用的扫码登录方式
                    </p>
                  </div>
                </div>

                <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div class="border border-line rounded-lg bg-surface-inset p-3">
                    <BaseSwitch v-model="localLoginSettings.wechatQrLogin" label="微信扫码登录" />
                  </div>
                  <div class="border border-line rounded-lg bg-surface-inset p-3">
                    <BaseSwitch v-model="localLoginSettings.qqQrLogin" label="QQ扫码登录" />
                  </div>
                </div>

                <div
                  v-if="localLoginSettings.qqQrLogin"
                  class="grid grid-cols-1 mt-4 gap-3 border border-line rounded-lg bg-surface-inset p-4 sm:grid-cols-2"
                >
                  <BaseInput
                    v-model="localLoginSettings.napCatEndpoint"
                    label="NapCat接口地址"
                    type="text"
                    placeholder="http://127.0.0.1:6099"
                  />
                  <BaseInput
                    v-model="localLoginSettings.napCatSignature"
                    label="NapCat接口签名"
                    type="password"
                    placeholder="请输入 NapCat 接口签名"
                  />
                </div>

                <div class="mt-3 flex justify-end border-t pt-3">
                  <BaseButton
                    variant="primary"
                    size="sm"
                    :loading="loginSettingsSaving"
                    :disabled="!systemConfigLoaded || loginSettingsSaving"
                    @click="handleSaveLoginSettings"
                  >
                    保存登录设置
                  </BaseButton>
                </div>
              </section>
            </div>

            <div class="min-w-0 space-y-4">
              <section
                ref="passwordCardRef"
                id="admin-password-card"
                class="farm-card rounded-lg p-4 transition-shadow"
                :class="{ 'password-card-highlight': passwordCardHighlight }"
              >
                <div class="mb-4 flex items-start gap-3">
                  <div class="h-9 w-9 flex shrink-0 items-center justify-center rounded-lg bg-warning-soft text-warning">
                    <span class="i-carbon-password text-xl" />
                  </div>
                  <div>
                    <h4 class="text-base text-ink font-bold">
                      修改管理员密码
                    </h4>
                    <p class="mt-0.5 text-xs text-ink-3">
                      更新后台管理登录凭据（首次部署默认 admin/admin 请及时修改）
                    </p>
                  </div>
                </div>

                <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <BaseInput
                    v-model="passwordForm.old"
                    label="当前密码"
                    type="password"
                    placeholder="当前管理员密码"
                  />
                  <BaseInput
                    v-model="passwordForm.new"
                    label="新密码"
                    type="password"
                    placeholder="请输入新密码"
                  />
                  <BaseInput
                    v-model="passwordForm.confirm"
                    label="确认新密码"
                    type="password"
                    placeholder="再次输入新密码"
                  />
                </div>
                <p class="mt-2 text-xs text-ink-3">{{ PASSWORD_RULE_HINT }}</p>

                <div class="mt-3 flex items-center justify-end border-t pt-3">
                  <BaseButton
                    variant="primary"
                    size="sm"
                    :loading="passwordSaving"
                    @click="handleChangePassword"
                  >
                    修改管理员密码
                  </BaseButton>
                </div>
              </section>

              <section class="farm-card rounded-lg p-4">
                <div class="mb-4 flex items-start gap-3">
                  <div class="h-9 w-9 flex shrink-0 items-center justify-center rounded-lg bg-success-soft text-success">
                    <span class="i-carbon-notification text-xl" />
                  </div>
                  <div>
                    <h4 class="text-base text-ink font-bold">
                      通知设置
                    </h4>
                    <p class="mt-0.5 text-xs text-ink-3">
                      商人提醒需在对应账号的「自动控制」中开启。
                    </p>
                  </div>
                </div>

                <fieldset v-if="localOffline.notificationTypes" class="mb-4 min-w-0">
                  <legend class="notification-type-label mb-3">
                    通知类型
                  </legend>
                  <div class="flex flex-wrap gap-2">
                    <div class="notification-type-option">
                      <BaseSwitch v-model="localOffline.notificationTypes.offline" label="账号下线" />
                    </div>
                    <div class="notification-type-option flex-wrap justify-between gap-x-3 gap-y-2" role="group" aria-labelledby="notification-merchant-label">
                      <span id="notification-merchant-label" class="notification-type-label">神秘商人</span>
                      <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
                        <BaseSwitch v-model="localOffline.notificationTypes.mysteryArrival" label="到货" />
                        <BaseSwitch v-model="localOffline.notificationTypes.mysteryPurchase" label="自动购买" />
                      </div>
                    </div>
                  </div>
                </fieldset>

                <PushChannelsManager
                  :config="localOffline"
                  :saving="offlineSaving || settingStore.supportsPushChannels === null"
                  :supports-channels="settingStore.supportsPushChannels !== false"
                  @save-channel="handleSaveChannel"
                />

                <SmtpSettings class="mt-3" />

                <div id="settings-qqbot" class="mt-3">
                  <QQBotPushSettings />
                </div>

                <div class="grid grid-cols-1 mt-3 gap-3 sm:grid-cols-2">
                  <BaseInput
                    v-model="localOffline.title"
                    label="下线通知标题"
                    type="text"
                    placeholder="提醒标题"
                  />
                  <BaseInput
                    v-model.number="localOffline.offlineDeleteSec"
                    label="离线删除账号 (秒)"
                    type="number"
                    min="0"
                    placeholder="0 表示不删除"
                  />
                  <BaseInput
                    v-model="localOffline.msg"
                    label="下线通知内容"
                    type="text"
                    placeholder="提醒内容"
                    class="sm:col-span-2"
                  />
                </div>

                <div class="mt-3 flex justify-end gap-2 border-t pt-3">
                  <BaseButton
                    variant="secondary"
                    size="sm"
                    :loading="offlineTesting"
                    :disabled="offlineSaving || !hasActivePushChannel"
                    @click="handleTestOffline"
                  >
                    测试已启用渠道
                  </BaseButton>
                  <BaseButton
                    variant="primary"
                    size="sm"
                    :loading="offlineSaving"
                    :disabled="offlineTesting || settingStore.supportsPushChannels === null"
                    @click="handleSaveOffline"
                  >
                    保存通知设置
                  </BaseButton>
                </div>
              </section>
            </div>

            <section class="system-update-card min-w-0 farm-card rounded-lg p-4 xl:col-span-2">
              <div class="mb-4 flex items-start gap-3">
                <div class="h-9 w-9 flex shrink-0 items-center justify-center rounded-lg bg-info-soft text-info">
                  <span class="i-carbon-renew text-xl" />
                </div>
                <div>
                  <h4 class="text-base text-ink font-bold">
                    版本更新
                  </h4>
                  <p class="mt-0.5 text-xs text-ink-3">
                    检查分支更新、拉取代码与回滚历史版本
                  </p>
                </div>
              </div>

              <div v-if="updateLoading && !updateStatus" class="py-6 text-center text-ink-3">
                <span class="i-svg-spinners-90-ring-with-bg inline-block text-2xl" />
              </div>
              <div v-else-if="updateStatus" class="update-workspace">
                <section class="update-pane update-pane--status" aria-labelledby="update-status-title">
                  <header class="update-pane__head">
                    <div class="update-pane__heading">
                      <h5 id="update-status-title" class="update-pane__title">
                        当前版本
                      </h5>
                      <span class="update-state" :class="`update-state--${updateHeadline.tone}`">
                        <span v-if="updateHeadline.tone === 'busy'" class="i-svg-spinners-90-ring-with-bg" aria-hidden="true" />
                        {{ updateHeadline.label }}
                      </span>
                    </div>
                    <div class="update-pane__actions">
                      <BaseButton
                        variant="secondary"
                        size="sm"
                        :loading="updateChecking"
                        :disabled="!updateStatus.canCheck || updatePulling || updateApplying || updateStatus.deployBusy"
                        @click="handleCheckSystemUpdates"
                      >
                        <span class="i-carbon-renew mr-1" aria-hidden="true" />检查更新
                      </BaseButton>
                      <BaseButton
                        v-if="updateStatus.canPull"
                        variant="secondary"
                        size="sm"
                        :loading="updatePulling"
                        :disabled="updateChecking || updateApplying || updateStatus.deployBusy"
                        @click="handlePullSystemUpdates"
                      >
                        仅拉取代码
                      </BaseButton>
                      <BaseButton
                        v-if="updateStatus.applySupported && updateStatus.behindCount > 0"
                        variant="primary"
                        size="sm"
                        :loading="updateApplying"
                        :disabled="!updateStatus.canApply || updateChecking || updatePulling"
                        @click="handleApplySystemUpdate(true)"
                      >
                        拉取并更新
                      </BaseButton>
                      <BaseButton
                        v-else-if="updateStatus.applySupported && updateStatus.needsApply"
                        variant="primary"
                        size="sm"
                        :loading="updateApplying"
                        :disabled="!updateStatus.canApply || updateChecking || updatePulling"
                        @click="handleApplySystemUpdate(false)"
                      >
                        应用更新
                      </BaseButton>
                    </div>
                  </header>

                  <dl class="update-facts">
                    <div class="update-fact">
                      <dt>分支</dt>
                      <dd class="update-fact__value font-mono">
                        <span>{{ updateStatus.detached ? '游离 HEAD' : (updateStatus.branch || '-') }}</span>
                        <span class="update-fact__muted" aria-label="跟踪">→</span>
                        <span :class="{ 'update-fact__muted': !updateStatus.upstream }">{{ updateStatus.upstream || '未关联远程' }}</span>
                      </dd>
                    </div>
                    <div class="update-fact">
                      <dt>提交</dt>
                      <dd class="update-fact__value" :title="updateStatus.commitSubject || undefined">
                        <code class="update-fact__sha">{{ updateStatus.shortCommit || '-' }}</code>
                        <span v-if="updateStatus.commitSubject" class="update-fact__subject">{{ updateStatus.commitSubject }}</span>
                      </dd>
                    </div>
                    <div class="update-fact">
                      <dt>最近检查</dt>
                      <dd class="update-fact__value">
                        {{ formatUpdateTimestamp(updateStatus.lastCheckedAt) }}
                      </dd>
                    </div>
                  </dl>

                  <div v-if="!updateStatus.gitSupported" class="update-notice update-notice--muted">
                    {{ updateStatus.unsupportedReason }}
                  </div>

                  <template v-else>
                    <div v-if="updateStatus.dirtyFiles.length" class="update-notice update-notice--warn">
                      检测到未提交的本地修改（{{ updateStatus.dirtyFiles.slice(0, 3).join('，') }}{{ updateStatus.dirtyFiles.length > 3 ? ' 等' : '' }}），已禁用自动拉取以避免覆盖。
                    </div>

                    <div v-if="updateStatus.aheadCount > 0" class="update-notice update-notice--warn">
                      本地有 {{ updateStatus.aheadCount }} 个未推送的提交，无法直接自动拉取更新。
                    </div>

                    <div v-if="updateStatus.needsApply && updateStatus.behindCount === 0" class="update-notice update-notice--info">
                      {{ updateStatus.updateHint }}
                    </div>

                    <div v-if="updateStatus.hostMaintenance" class="update-notice update-notice--muted">
                      {{ updateStatus.hostMaintenance }}
                    </div>

                    <div v-if="updateStatus.behindCount > 0" class="update-block">
                      <div class="update-block__title">
                        可拉取更新<span class="update-block__count">{{ updateStatus.behindCount }}</span>
                      </div>
                      <ul class="update-commits">
                        <li v-for="item in updateStatus.incomingCommits" :key="item.hash" class="update-commits__row">
                          <code class="update-commits__sha">{{ item.shortHash }}</code>
                          <span class="update-commits__subject" :title="item.subject">{{ item.subject }}</span>
                          <span class="update-commits__author">{{ item.author }}</span>
                        </li>
                      </ul>
                    </div>

                    <div v-if="!updateStatus.applySupported && updateStatus.applyUnsupportedReason" class="update-notice update-notice--muted">
                      {{ updateStatus.applyUnsupportedReason }}
                    </div>
                  </template>

                  <div
                    v-if="updateStatus.job"
                    class="update-block update-job"
                    :class="`update-job--${updateStatus.job.status}`"
                    role="status"
                  >
                    <div class="update-block__title">
                      <span
                        v-if="updateStatus.job.status === 'running'"
                        class="update-job__icon i-svg-spinners-90-ring-with-bg"
                        aria-hidden="true"
                      />
                      <span
                        v-else-if="updateStatus.job.status === 'succeeded'"
                        class="update-job__icon i-carbon-checkmark-filled"
                        aria-hidden="true"
                      />
                      <span v-else class="update-job__icon i-carbon-warning-filled" aria-hidden="true" />
                      <span class="min-w-0 truncate">
                        {{ updateStatus.job.phase || '更新任务' }}{{ updateStatus.job.detail ? ` · ${updateStatus.job.detail}` : '' }}
                      </span>
                    </div>
                    <div v-if="updateStatus.job.error" class="update-job__error">
                      {{ updateStatus.job.error }}
                    </div>
                    <pre v-if="updateStatus.job.recentLines?.length" class="update-job__log">{{ updateStatus.job.recentLines.slice(-6).join('\n') }}</pre>
                  </div>

                  <div v-if="updateActionError || updateStatus.lastCheckError" role="alert" class="update-error">
                    {{ updateActionError || updateStatus.lastCheckError }}
                  </div>
                </section>

                <ReleaseRollbackPanel
                  class="update-pane update-pane--releases"
                  :releases="updateStatus.releases || []"
                  :summary="updateStatus.releasesSummary || emptyReleasesSummary"
                  :mode="updateStatus.mode"
                  :apply-supported="updateStatus.applySupported"
                  :apply-unsupported-reason="updateStatus.applyUnsupportedReason"
                  :deploy-busy="updateStatus.deployBusy"
                  :keep-backups="updateStatus.keepBackups"
                  :disabled="updateChecking || updatePulling || updateApplying"
                  @status-updated="handleReleaseStatusUpdated"
                  @backup-changed="updateStatus.keepBackups = $event"
                />
              </div>
              <div v-else-if="updateActionError" class="flex flex-wrap items-center gap-2">
                <span class="text-xs text-danger">{{ updateActionError }}</span>
                <BaseButton size="sm" variant="secondary" @click="loadUpdateStatus()">
                  重新加载
                </BaseButton>
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>

    <ConfirmModal
      :show="modalVisible"
      :title="modalConfig.title"
      :message="modalConfig.message"
      :type="modalConfig.type"
      :is-alert="modalConfig.isAlert"
      confirm-text="知道了"
      @confirm="modalVisible = false"
      @cancel="modalVisible = false"
    />

    <ConfirmModal
      :show="showResetSystemConfigConfirm"
      :loading="systemConfigResetting"
      title="重置运行环境配置"
      message="确定要将运行环境配置重置为后端默认值吗？这将恢复后端默认运行环境配置并覆盖当前表单中未保存的修改。"
      confirm-text="确认重置"
      cancel-text="取消"
      type="danger"
      @close="!systemConfigResetting && (showResetSystemConfigConfirm = false)"
      @cancel="!systemConfigResetting && (showResetSystemConfigConfirm = false)"
      @confirm="handleResetSystemConfig"
    >
      <p v-if="resetSystemConfigError" class="mt-2 text-xs text-danger" role="alert">
        {{ resetSystemConfigError }}
      </p>
    </ConfirmModal>

    <ConfirmModal
      :show="showFertilizerBuyConfirm"
      :loading="automationSaving"
      title="保存自动控制并检查化肥购买"
      message="保存后将立即检查并按配置自动购买化肥（会消耗游戏货币）。确定保存并立即执行一次购买检查吗？"
      confirm-text="保存并立即检查购买"
      cancel-text="取消"
      type="primary"
      @close="!automationSaving && (showFertilizerBuyConfirm = false)"
      @cancel="!automationSaving && (showFertilizerBuyConfirm = false)"
      @confirm="confirmSaveAutomationWithFertilizer"
    />

    <ConfirmModal
      :show="showBulkSaveConfirm"
      title="保存到所有账号"
      :message="`将把当前策略 + 自动化表单中的设置应用到全部 ${accounts.length} 个账号，并覆盖各账号原有的对应配置（包含好友间隔、静默时段、自动化开关等）。确定继续吗？`"
      confirm-text="确认覆盖全部账号"
      cancel-text="取消"
      type="danger"
      @close="showBulkSaveConfirm = false"
      @cancel="showBulkSaveConfirm = false"
      @confirm="saveSettingsToAllAccounts"
    />
  </div>
</template>

<style scoped>
.notification-type-option {
  display: flex;
  min-width: 0;
  min-height: 42px;
  flex: 1 1 auto;
  align-items: center;
  padding: 10px 12px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-control);
  background: color-mix(in srgb, var(--ui-surface-strong) 58%, transparent);
}

.notification-type-label {
  color: var(--ui-ink);
  font-size: 13px;
  font-weight: var(--fw-600);
  line-height: 20px;
}

.system-update-card {
  container-type: inline-size;
}

.password-card-highlight {
  border-color: var(--ui-warning) !important;
  box-shadow: 0 0 0 4px color-mix(in srgb, var(--ui-warning) 35%, transparent), 0 8px 24px color-mix(in srgb, var(--ui-warning) 22%, transparent) !important;
}

.bulk-save-lock {
  pointer-events: none;
  opacity: 0.7;
}

/* ==================== 版本更新 ==================== */
.update-workspace {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 18px;
}

/* 两栏同一结构：标题行（标题 + 状态，右侧操作）+ 内容，网格行内等高拉伸。 */
.update-pane {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 12px;
}

.update-pane--releases {
  padding-top: 18px;
  border-top: 1px solid var(--ui-border);
}

.update-pane__head {
  display: flex;
  min-height: 32px;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
}

.update-pane__heading {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 8px;
}

.update-pane__title {
  color: var(--ui-ink);
  font-size: 14px;
  font-weight: var(--fw-600);
  line-height: 20px;
  white-space: nowrap;
}

.update-pane__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
}

.update-state {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: var(--fw-600);
  line-height: 18px;
  white-space: nowrap;
}

.update-state--ok {
  background: color-mix(in srgb, var(--ui-primary) 13%, transparent);
  color: var(--ui-primary);
}

.update-state--pending,
.update-state--busy {
  background: var(--ui-blue-soft);
  color: var(--ui-blue);
}

.update-state--warn {
  background: var(--ui-warning-soft);
  color: var(--ui-warning);
}

.update-state--muted {
  border: 1px solid var(--ui-border);
  background: var(--ui-surface-soft);
  color: var(--ui-muted);
}

.update-facts {
  margin: 0;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-control);
  background: var(--ui-surface-soft);
}

.update-fact {
  display: grid;
  grid-template-columns: 56px minmax(0, 1fr);
  align-items: baseline;
  gap: 12px;
  padding: 9px 12px;
}

.update-fact + .update-fact {
  border-top: 1px solid var(--ui-border);
}

.update-fact dt {
  color: var(--ui-muted);
  font-size: 12px;
  line-height: 20px;
}

.update-fact__value {
  display: flex;
  min-width: 0;
  align-items: baseline;
  gap: 6px;
  margin: 0;
  overflow: hidden;
  color: var(--ui-ink);
  font-size: 13px;
  font-weight: var(--fw-500);
  line-height: 20px;
  white-space: nowrap;
}

.update-fact__muted {
  color: var(--ui-subtle);
}

.update-fact__sha {
  flex-shrink: 0;
  color: var(--ui-primary);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  font-weight: var(--fw-600);
}

.update-fact__subject {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.update-notice {
  padding: 9px 12px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-control);
  font-size: 12px;
  line-height: 1.55;
}

.update-notice--muted {
  background: var(--ui-surface-soft);
  color: var(--ui-muted);
}

.update-notice--warn {
  border-color: color-mix(in srgb, var(--ui-warning) 35%, var(--ui-border));
  background: var(--ui-warning-soft);
  color: var(--ui-ink);
}

.update-notice--info {
  border-color: color-mix(in srgb, var(--ui-blue) 30%, var(--ui-border));
  background: var(--ui-blue-soft);
  color: var(--ui-ink);
}

/* 可拉取提交与任务日志共用同一种块：标题行 + 内容。 */
.update-block {
  overflow: hidden;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-control);
  background: var(--ui-surface-soft);
}

.update-block__title {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 8px;
  padding: 9px 12px;
  color: var(--ui-ink);
  font-size: 13px;
  font-weight: var(--fw-600);
  line-height: 20px;
}

.update-block__count {
  padding: 0 7px;
  border-radius: 999px;
  background: var(--ui-blue-soft);
  color: var(--ui-blue);
  font-size: 11px;
  line-height: 18px;
}

.update-commits {
  display: flex;
  max-height: 172px;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0 12px 10px;
  overflow-y: auto;
  list-style: none;
}

.update-commits__row {
  display: flex;
  align-items: baseline;
  gap: 8px;
  font-size: 12px;
  line-height: 1.45;
}

.update-commits__sha {
  flex-shrink: 0;
  color: var(--ui-primary);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}

.update-commits__subject {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  color: var(--ui-ink);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.update-commits__author {
  flex-shrink: 0;
  color: var(--ui-muted);
  font-size: 11px;
}

.update-job--running {
  border-color: color-mix(in srgb, var(--ui-blue) 35%, var(--ui-border));
}

.update-job--succeeded {
  border-color: color-mix(in srgb, var(--ui-primary) 35%, var(--ui-border));
}

.update-job--failed {
  border-color: color-mix(in srgb, var(--ui-danger) 40%, var(--ui-border));
}

.update-job__icon {
  flex-shrink: 0;
  font-size: 16px;
}

.update-job--running .update-job__icon {
  color: var(--ui-blue);
}

.update-job--succeeded .update-job__icon {
  color: var(--ui-primary);
}

.update-job--failed .update-job__icon {
  color: var(--ui-danger);
}

.update-job__error {
  padding: 0 12px 9px;
  color: var(--ui-danger);
  font-size: 12px;
  line-height: 1.5;
}

.update-job__log {
  margin: 0;
  padding: 10px 12px;
  border-top: 1px solid var(--ui-border);
  background: color-mix(in srgb, var(--ui-ink) 4%, transparent);
  color: var(--ui-muted);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  line-height: 1.65;
  white-space: pre-wrap;
  word-break: break-all;
}

.update-error {
  color: var(--ui-danger);
  font-size: 12px;
  line-height: 1.5;
}

@container (min-width: 860px) {
  .update-workspace {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr);
    gap: 0;
  }

  .update-pane--status {
    padding-right: 24px;
  }

  .update-pane--releases {
    padding-top: 0;
    padding-left: 24px;
    border-top: none;
    border-left: 1px solid var(--ui-border);
  }
}
</style>
