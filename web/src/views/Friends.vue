<script setup lang="ts">
import type { FriendInteractionItemDto, FriendInteractionResultDto, KnownFriendSettings } from '@/stores/friend'
import { useIntervalFn } from '@vueuse/core'
import { NButton } from 'naive-ui/es/button'
import { NButtonGroup } from 'naive-ui/es/button-group'
import { NCard } from 'naive-ui/es/card'
import { NDropdown } from 'naive-ui/es/dropdown'
import { NModal } from 'naive-ui/es/modal'
import { NPagination } from 'naive-ui/es/pagination'
import { NSpin } from 'naive-ui/es/spin'
import { NTab } from 'naive-ui/es/tabs'
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import api, { getApiErrorMessage } from '@/api'
import CareerHarvestSteal from '@/components/CareerHarvestSteal.vue'
import ConfirmModal from '@/components/ConfirmModal.vue'
import CloseFriendHelpSettings from '@/components/friends/CloseFriendHelpSettings.vue'
import {
  closeFriendHelpDisabled,
  closeFriendHelpDisabledTitle,
  closeFriendTitle,
  getCloseFriendLevel,
} from '@/components/friends/close-help-l4'
import CloseFriendPanel from '@/components/friends/CloseFriendPanel.vue'
import FriendListCard from '@/components/friends/FriendListCard.vue'
import MsgBoardPanel from '@/components/MsgBoardPanel.vue'
import LandCard from '@/components/LandCard.vue'
import PageTabs from '@/components/PageTabs.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseTextarea from '@/components/ui/BaseTextarea.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { useUnsavedEditGuard } from '@/composables/useUnsavedEditGuard'
import { useAccountStore } from '@/stores/account'
import { useFriendStore } from '@/stores/friend'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'
import { interactionItemTargetReason } from '@/utils/interaction-item-rules'

const router = useRouter()
const accountStore = useAccountStore()
const friendStore = useFriendStore()
const statusStore = useStatusStore()
const toast = useToastStore()
const { currentAccountId, currentAccount } = storeToRefs(accountStore)
const { status } = storeToRefs(statusStore)
const {
  friends,
  loading,
  friendsListState,
  friendsError,
  friendLands,
  friendLandsLoading,
  friendLandsError,
  friendLandsLoaded,
  friendCareer,
  blacklist,
  stealBlacklist,
  blacklistLoading,
  stealBlacklistLoading,
  blacklistError,
  stealBlacklistError,
  blacklistLoadedAccount,
  stealBlacklistLoadedAccount,
  interactRecords,
  interactLoading,
  interactError,
  interactionItems,
  interactionItemsLoading,
  interactionItemsError,
  interactionUsePending,
  interactionUseError,
  knownFriendGids,
  knownFriendSettings,
  knownFriendSettingsLoading,
  knownFriendSettingsSaving,
} = storeToRefs(friendStore)
const isQqAccount = computed(() => {
  const acc = currentAccount.value
  if (!acc)
    return false
  const platform = String(acc.platform || 'qq').toLowerCase()
  return platform === 'qq'
})
const currentAccountConnected = computed(() => {
  const accountId = String(currentAccountId.value || '')
  return !!accountId
    && String(status.value?.accountId || '') === accountId
    && !!status.value?.connection?.connected
})
const currentAccountRunning = computed(() => (
  !!currentAccount.value?.running || currentAccountConnected.value
))
const friendDataLoadScope = computed(() => (
  currentAccountRunning.value ? String(currentAccountId.value || '') : ''
))
const petSyncStopped = ref(false)
const petSyncStopping = ref(false)
const petSyncStarting = ref(false)
const petSyncManualStarted = ref(false)
let petSyncStatusVersion = 0

async function loadPetSyncStatus(accountId: string) {
  const version = ++petSyncStatusVersion
  try {
    const response = await api.get('/api/friends/pet-sync/status', { headers: { 'x-account-id': accountId }, skipErrorToast: true } as any)
    if (version === petSyncStatusVersion && accountId === currentAccountId.value && response.data?.ok)
      petSyncStopped.value = !!response.data.data?.stoppedToday
  }
  catch { /* 下次打开时重试 */ }
}

async function syncFriendPetsNow() {
  const accountId = String(currentAccountId.value || '')
  if (!accountId || petSyncStarting.value || !currentAccountRunning.value) return
  petSyncStarting.value = true
  try {
    const response = await api.post('/api/friends/pet-sync', {}, { headers: { 'x-account-id': accountId } })
    if (accountId !== currentAccountId.value) return
    if (!response.data?.ok)
      throw new Error(getApiErrorMessage(response.data, '好友宠物同步失败'))
    const result = response.data.data || {}
    if (result.outcome === 'started' || result.reason === 'manual_pass_started') {
      petSyncManualStarted.value = true
      toast.success('已开始后台完整同步好友宠物，可在概览页「运行日志」查看自动化进度')
      return
    }
    const checked = Number(result.checked) || 0
    const deferred = Number(result.deferred) || 0
    if (checked === 0 && deferred === 0) {
      const reasonText: Record<string, string> = {
        running: '已有宠物同步正在进行，请稍后再试',
        gateway_cooldown: '网关冷却中，请稍后再试',
        gateway_contention: '连接被其它任务占用，请稍后再试',
        gateway_busy: '网关繁忙，请稍后再试',
        friend_task_busy: '好友巡查占用中，请稍后再试',
        not_logged_in: '账号未登录',
        all_known: '当前没有需要重新确认的好友',
        done_today: '今日同步已完成，无需重复执行',
        stopped_today: '今天已停止自动同步',
      }
      toast.info(reasonText[String(result.reason || '')] || '宠物同步完成：没有需要确认的好友')
      return
    }
    toast.info(`宠物同步本轮结束：确认 ${checked} 位，待补 ${deferred} 位`)
  }
  catch (e: any) {
    toast.error(getApiErrorMessage(e, '好友宠物同步失败'))
  }
  finally { petSyncStarting.value = false }
}

function stopPetSync() {
  const accountId = String(currentAccountId.value || '')
  if (!accountId || petSyncStopping.value) return
  confirmAction('停止自动同步', '停止今天的自动好友宠物同步？手动同步仍可用', async () => {
    if (accountId !== currentAccountId.value) return
    petSyncStopping.value = true
    ++petSyncStatusVersion
    try {
      const response = await api.post('/api/friends/pet-sync/stop', {}, { headers: { 'x-account-id': accountId } })
      if (!response.data?.ok) throw new Error(getApiErrorMessage(response.data, '停止自动同步失败'))
      if (accountId === currentAccountId.value) petSyncStopped.value = true
      toast.success('已停止今日自动同步；手动同步仍可用')
    }
    finally { petSyncStopping.value = false }
  })
}

function goToRunLogs() {
  void router?.push({ path: '/' })
}

const knownFriendGidCount = computed(() => knownFriendGids.value.length)
const knownFriendGidSet = computed(() => new Set(knownFriendGids.value.map(Number)))
const friendGidSet = computed(() => new Set(friends.value.map(f => Number(f.gid))))
const blacklistConfirmed = computed(() => (
  !!currentAccountId.value
  && blacklistLoadedAccount.value === currentAccountId.value
  && !blacklistLoading.value
))
const stealBlacklistConfirmed = computed(() => (
  !!currentAccountId.value
  && stealBlacklistLoadedAccount.value === currentAccountId.value
  && !stealBlacklistLoading.value
))
const blacklistGidSet = computed(() => new Set(blacklistConfirmed.value ? blacklist.value.map(item => Number(item.gid)) : []))
const stealBlacklistGidSet = computed(() => new Set(stealBlacklistConfirmed.value ? stealBlacklist.value.map(item => Number(item.gid)) : []))
const showGidListModal = ref(false)
const gidSearchKeyword = ref('')

const allKnownFriendGidItems = computed(() => knownFriendGids.value.map(gid => ({
  gid: Number(gid),
  synced: friendGidSet.value.has(Number(gid)),
})))

const filteredKnownFriendGids = computed(() => {
  const keyword = gidSearchKeyword.value.trim().toLowerCase()
  const list = allKnownFriendGidItems.value
  if (!keyword)
    return list
  return list.filter(item => String(item.gid).includes(keyword))
})

const syncedGidCount = computed(() => allKnownFriendGidItems.value.filter(item => item.synced).length)
const unsyncedGidCount = computed(() => allKnownFriendGidItems.value.filter(item => !item.synced).length)
const filteredUnsyncedGids = computed(() => filteredKnownFriendGids.value.filter(item => !item.synced).map(item => item.gid))
const filteredUnsyncedGidCount = computed(() => filteredUnsyncedGids.value.length)
const canRemoveUnsynced = computed(() => !loading.value && ['ready', 'partial'].includes(friendsListState.value))
const friendListEmptyTitle = computed(() => ({
  unloaded: '尚未读取好友列表',
  ready: '暂无好友',
  partial: '好友详情尚未返回',
  error: '好友列表读取失败',
})[friendsListState.value])
const friendListNotice = computed(() => {
  if (friendsListState.value === 'error')
    return `好友详情读取失败：${friendsError.value}。已导入的 GID 和已有详情保留。`
  if (friendsListState.value === 'partial') {
    return isQqAccount.value
      ? '部分好友详情暂未返回。游戏漏回的好友会在 30 分钟后补查一次，仍未返回就暂停巡查。重新登录或手动刷新好友列表后再查。'
      : '部分好友详情暂未返回，已保留现有名单。'
  }
  return ''
})

function handleRemoveGidFromList(gid: number) {
  const accountId = currentAccountId.value
  if (!accountId)
    return
  confirmAction('移除 GID', `确定从列表移除 GID ${gid} 吗？`, async () => {
    if (accountId !== currentAccountId.value)
      return false
    const ok = await friendStore.removeKnownFriendGid(accountId, gid)
    if (ok)
      toast.success(`已从名单移除 GID ${gid}`)
    else
      toast.error(`移除 GID ${gid} 失败，请稍后重试`)
    return ok
  })
}

function handleRemoveUnsyncedGids() {
  const accountId = currentAccountId.value
  if (!accountId || !canRemoveUnsynced.value)
    return
  const unsyncedGids = [...filteredUnsyncedGids.value]
  if (unsyncedGids.length === 0) {
    toast.info('当前筛选范围内没有需要删除的未同步 GID')
    return
  }
  confirmAction('批量删除未同步 GID', `确定删除当前筛选出的 ${unsyncedGids.length} 个未同步 GID 吗？`, async () => {
    if (accountId !== currentAccountId.value || !canRemoveUnsynced.value)
      return false
    const remaining = unsyncedGids.filter(gid => !friendGidSet.value.has(gid))
    const result = await friendStore.removeUnsyncedKnownFriendGids(accountId, remaining)
    if (result.ok) {
      toast.success(`已删除当前筛选出的 ${result.removedCount} 个未同步 GID`)
      await refreshFriendsAfterKnownGidChange()
    }
    else {
      toast.error('删除未同步 GID 失败，请稍后重试')
    }
    return result
  })
}

function openGidListModal() {
  gidSearchKeyword.value = ''
  showGidListModal.value = true
}

const TABS = [
  { key: 'friends', label: '好友列表', icon: 'i-carbon-user-multiple' },
  { key: 'close-friend', label: '密友', icon: 'i-carbon-friendship' },
  { key: 'blacklist', label: '好友黑名单', icon: 'i-carbon-rule-cancelled' },
  { key: 'steal-blacklist', label: '不偷的好友', icon: 'i-carbon-rule' },
  { key: 'visitors', label: '最近访客', icon: 'i-carbon-recently-viewed' },
  { key: 'msgboard', label: '留言板', icon: 'i-carbon-chat' },
] as const

type TabKey = typeof TABS[number]['key']

const activeTab = ref<TabKey>('friends')
const friendsLoadedAccount = ref('')
const interactRecordsLoadedAccount = ref('')

function setActiveTab(value: string) {
  if (TABS.some(tab => tab.key === value)) {
    activeTab.value = value as TabKey
    loadTabData()
  }
}

const showConfirm = ref(false)
const confirmMessage = ref('')
const confirmLoading = ref(false)
const pendingAction = ref<{ label: string, run: () => Promise<any> } | null>(null)
const avatarErrorKeys = ref<Set<string>>(new Set())
const searchKeyword = ref('')
const localKnownFriendGidSyncCooldownSec = ref<number | string>('')
const localFriendsListCacheTtlSec = ref<number | string>('')
const settingsBusy = computed(() => !knownFriendSettings.value || knownFriendSettingsLoading.value || knownFriendSettingsSaving.value)
const settingsBaseline = ref<KnownFriendSettings | null>(null)
const settingsChanged = computed(() => !!settingsBaseline.value && (
  localKnownFriendGidSyncCooldownSec.value !== settingsBaseline.value.knownFriendGidSyncCooldownSec
  || localFriendsListCacheTtlSec.value !== settingsBaseline.value.friendsListCacheTtlSec
))
const settingsDraftsByAccount = new Map<string, { cooldown: number | string, ttl: number | string }>()
useUnsavedEditGuard(computed(() => !!settingsChanged.value), { guardRoute: true, guardReload: true })

const showBatchAddGidModal = ref(false)
const batchGidInput = ref('')
interface BatchGidAddReport {
  submitted: number
  added: number
  skipped: number
  unsuccessful: number
  invalid: string[]
  message: string
}
const batchAddReport = ref<BatchGidAddReport | null>(null)
const interactFilter = ref('all')
const interactFilters = [
  { key: 'all', label: '全部' },
  { key: 'steal', label: '偷菜' },
  { key: 'help', label: '帮忙' },
  { key: 'bad', label: '捣乱' },
]

let confirmActionSequence = 0

function confirmAction(label: string, msg: string, run: () => Promise<any>) {
  if (confirmLoading.value)
    return
  confirmMessage.value = msg
  pendingAction.value = { label, run }
  showConfirm.value = true
}

async function onConfirm() {
  if (confirmLoading.value)
    return
  if (pendingAction.value) {
    const sequence = ++confirmActionSequence
    const action = pendingAction.value
    try {
      confirmLoading.value = true
      await action.run()
    }
    catch (e: any) {
      toast.error(getApiErrorMessage(e, `${action.label}失败，请刷新列表确认结果`))
    }
    finally {
      if (sequence === confirmActionSequence) {
        confirmLoading.value = false
        pendingAction.value = null
        showConfirm.value = false
      }
    }
  }
  else {
    showConfirm.value = false
  }
}

const expandedFriends = ref<Set<string>>(new Set())
const selectedInteractionItemId = ref('')
const selectedInteractionLandIds = ref<Record<string, string[]>>({})
const lastInteractionResults = ref<Record<string, FriendInteractionResultDto[]>>({})
const currentPage = ref(1)
const pageSize = 25

const selectedInteractionItem = computed<FriendInteractionItemDto | null>(() => {
  return interactionItems.value.find(item => String(item.itemId) === selectedInteractionItemId.value) || null
})

const sortedFriends = computed(() => {
  return friends.value.toSorted((a: any, b: any) => {
    const levelA = Number(a?.level || 0)
    const levelB = Number(b?.level || 0)
    return levelB - levelA
  })
})

const filteredFriends = computed(() => {
  const keyword = searchKeyword.value.trim().toLowerCase()
  const list = sortedFriends.value
  if (!keyword)
    return list

  return list.filter((friend: any) => {
    const name = String(friend?.name || '').toLowerCase()
    const gid = String(friend?.gid || '')
    const uin = String(friend?.uin || '')
    return name.includes(keyword) || gid.includes(keyword) || uin.includes(keyword)
  })
})

const totalPages = computed(() => Math.ceil(filteredFriends.value.length / pageSize) || 1)

const paginatedFriends = computed(() => {
  const start = (currentPage.value - 1) * pageSize
  const end = start + pageSize
  return filteredFriends.value.slice(start, end)
})

// 好友上场宠物徽标：后端按天缓存，进好友农场时顺手更新，另有每日同步补齐，展示不触发任何请求
const PET_BADGE_CLASSES: Record<string, string> = {
  protect: 'bg-success-soft text-success',
  other: 'bg-info-soft text-info',
  none: 'bg-surface2 text-ink-3',
  unknown: 'bg-surface2 text-ink-3',
}

function buildFriendPetBadge(friend: any) {
  const state = String(friend?.petState || 'unknown')
  const name = String(friend?.pet?.name || '').trim()
  const image = String(friend?.pet?.image || '')
  const badgeClass = PET_BADGE_CLASSES[state] || PET_BADGE_CLASSES.unknown
  if (state === 'protect')
    return { state, text: name || '护主犬', title: '看家宠物：护主犬（经验满仍会帮忙）', image, class: badgeClass }
  if (state === 'other')
    return { state, text: name || '未知宠物', title: `看家宠物：${name || '未知'}`, image, class: badgeClass }
  if (state === 'none')
    return { state, text: '无宠物', title: '今天已确认：好友没有上场看家宠物', image: '', class: badgeClass }
  return { state, text: '宠物待确认', title: '今天还没进过这位好友的农场，宠物信息由每日同步补齐', image: '', class: badgeClass }
}

const friendPetBadges = computed(() => {
  const map: Record<string, ReturnType<typeof buildFriendPetBadge>> = {}
  for (const friend of friends.value)
    map[String(friend?.gid ?? '')] = buildFriendPetBadge(friend)
  return map
})

function friendPetBadge(friend: any) {
  return friendPetBadges.value[String(friend?.gid ?? '')] || buildFriendPetBadge(friend)
}

watch(searchKeyword, () => {
  currentPage.value = 1
})

const filteredInteractRecords = computed(() => {
  if (interactFilter.value === 'all')
    return interactRecords.value

  const actionTypeMap: Record<string, number> = {
    steal: 1,
    help: 2,
    bad: 3,
  }
  const targetActionType = actionTypeMap[interactFilter.value] || 0
  return interactRecords.value.filter((record: any) => Number(record?.actionType) === targetActionType)
})

const visibleInteractRecords = computed(() => filteredInteractRecords.value.slice(0, 50))

function friendKey(friendId: unknown) {
  return String(friendId || '')
}

function interactionSelectionKey(friendId: unknown, itemId: unknown = selectedInteractionItemId.value) {
  return `${String(itemId || '')}:${friendKey(friendId)}`
}

function toggleInteractionItem(itemId: unknown) {
  const nextItemId = String(itemId || '')
  selectedInteractionItemId.value = selectedInteractionItemId.value === nextItemId ? '' : nextItemId
}

function selectedInteractionIds(friendId: unknown, itemId: unknown = selectedInteractionItemId.value) {
  return selectedInteractionLandIds.value[interactionSelectionKey(friendId, itemId)] || []
}

function usedInteractionIdSet(friendId: unknown, itemId: unknown = selectedInteractionItemId.value) {
  if (!currentAccountId.value || !itemId)
    return new Set<string>()
  return new Set(friendStore.getInteractionUsedLandIds(currentAccountId.value, itemId, friendKey(friendId)))
}

function hasConfirmedInteractionEffect(land: any, itemId: unknown = selectedInteractionItemId.value) {
  const normalizedItemId = String(itemId || '')
  return !!normalizedItemId && (Array.isArray(land?.interactionEffects) ? land.interactionEffects : [])
    .some((effect: any) => effect?.confirmed && String(effect?.itemId || '') === normalizedItemId)
}

function isInteractionLandCandidate(land: any) {
  if (selectedInteractionItem.value?.targetKind === 'farm')
    return false
  return !!selectedInteractionItem.value
    && !interactionItemTargetReason(selectedInteractionItem.value.itemId, land)
}

function isInteractionLandSelected(friendId: unknown, land: any) {
  return selectedInteractionIds(friendId).includes(String(land?.id || ''))
}

function isInteractionLandDisabled(friendId: unknown, land: any) {
  const item = selectedInteractionItem.value
  return !item
    || item.count < 1
    || interactionUsePending.value
    || !isInteractionLandCandidate(land)
    || hasConfirmedInteractionEffect(land, item.itemId)
    || usedInteractionIdSet(friendId, item.itemId).has(String(land?.id || ''))
}

function interactionLandSelectionLabel(friendId: unknown, land: any) {
  const landId = String(land?.id || '')
  if (hasConfirmedInteractionEffect(land))
    return '已生效'
  if (usedInteractionIdSet(friendId).has(landId))
    return '本次已用'
  return selectedInteractionItem.value
    ? interactionItemTargetReason(selectedInteractionItem.value.itemId, land)
    : ''
}

function setSelectedInteractionIds(friendId: unknown, ids: string[], itemId: unknown = selectedInteractionItemId.value) {
  const key = interactionSelectionKey(friendId, itemId)
  selectedInteractionLandIds.value = {
    ...selectedInteractionLandIds.value,
    [key]: Array.from(new Set(ids.map(String))).toSorted((left, right) => Number(left) - Number(right)),
  }
}

/** 当前好友名下仍然有效（仍是可选目标、未用过）的已勾地块，切好友记忆互不干扰。 */
function validSelectedInteractionIds(friendId: unknown, itemId: unknown = selectedInteractionItemId.value): string[] {
  const item = interactionItems.value.find(candidate => String(candidate.itemId) === String(itemId))
  if (!item || item.targetKind === 'farm')
    return []
  const lands = friendLands.value[friendKey(friendId)] || []
  const landById = new Map(lands.map(land => [String(land?.id || ''), land]))
  const used = usedInteractionIdSet(friendId, item.itemId)
  return selectedInteractionIds(friendId, item.itemId).filter((landId) => {
    const land = landById.get(landId)
    return !!land
      && !interactionItemTargetReason(item.itemId, land)
      && !hasConfirmedInteractionEffect(land, item.itemId)
      && !used.has(landId)
  })
}

function toggleInteractionLand(friendId: unknown, land: any) {
  const item = selectedInteractionItem.value
  if (!item || isInteractionLandDisabled(friendId, land))
    return
  const landId = String(land?.id || '')
  const next = new Set(selectedInteractionIds(friendId, item.itemId))
  if (next.has(landId)) {
    next.delete(landId)
  }
  else {
    if (next.size >= item.count) {
      toast.info(`当前只有 ${item.count} 个${item.name}`)
      return
    }
    next.add(landId)
  }
  setSelectedInteractionIds(friendId, [...next], item.itemId)
}

function selectAllInteractionLands(friendId: unknown) {
  const item = selectedInteractionItem.value
  if (!item)
    return
  const key = friendKey(friendId)
  const used = usedInteractionIdSet(key, item.itemId)
  const candidates = (friendLands.value[key] || [])
    .filter(land => isInteractionLandCandidate(land) && !hasConfirmedInteractionEffect(land, item.itemId) && !used.has(String(land.id)))
    .sort((left, right) => Number(left.id) - Number(right.id))
    .slice(0, item.count)
    .map(land => String(land.id))
  setSelectedInteractionIds(key, candidates, item.itemId)
}

function requestUseInteractionItem(friend: any) {
  const accountId = currentAccountId.value
  const item = selectedInteractionItem.value
  if (!accountId || !item)
    return
  const key = friendKey(friend?.gid)
  const landIds = validSelectedInteractionIds(key, item.itemId)
  if (landIds.length === 0) {
    toast.info('当前好友没有可用的已选地块，请先勾选')
    return
  }
  const friendName = String(friend?.name || `GID ${key}`)
  const saleConditionWarning = item.saleConditionSatisfiedCount > 0
    ? `该道具库存中有 ${item.saleConditionSatisfiedCount} 个已满足游戏配置的出售条件，可能已过活动或有效期，`
    : ''
  confirmAction(
    '批量使用道具',
    `${saleConditionWarning}当前好友已选 ${landIds.length} 块有效地块，将在 ${friendName} 的这些土地上按编号依次使用“${item.name}”。若期间作物状态发生变化，部分地块可能使用失败；是否继续？`,
    async () => {
      const result = await friendStore.useInteractionItemBatch(accountId, key, item.itemId, landIds)
      if (!result)
        throw new Error(interactionUseError.value || `${item.name}使用失败`)
      lastInteractionResults.value = {
        ...lastInteractionResults.value,
        [interactionSelectionKey(key, item.itemId)]: result.results || [],
      }
      const used = new Set(result.usedLandIds || [])
      setSelectedInteractionIds(key, landIds.filter(landId => !used.has(landId)), item.itemId)
      const successCount = Number(result.successCount || 0)
      const failureCount = Number(result.failureCount || 0)
      if (successCount > 0 && failureCount === 0)
        toast.success(result.message || `已按顺序使用 ${successCount} 个${item.name}`)
      else if (successCount > 0)
        toast.warning(result.message || `成功 ${successCount} 块，跳过 ${failureCount} 块`)
      else
        toast.warning(result.message || `所选地块当前均不可使用${item.name}`)
      return result
    },
  )
}

function interactionFailures(friendId: unknown) {
  const results = lastInteractionResults.value[interactionSelectionKey(friendId)] || []
  return results.filter(result => !result.ok)
}

async function loadData() {
  const accountId = currentAccountId.value
  if (!accountId || !currentAccountRunning.value || activeTab.value !== 'friends' || friendsLoadedAccount.value === accountId)
    return

  friendsLoadedAccount.value = accountId
  avatarErrorKeys.value.clear()
  await friendStore.fetchFriends(accountId)
}

function ensureFriendBlacklistsLoaded(force = false) {
  const accountId = currentAccountId.value
  if (!accountId)
    return
  if ((force || blacklistLoadedAccount.value !== accountId) && !blacklistLoading.value)
    void friendStore.fetchBlacklist(accountId)
  if ((force || stealBlacklistLoadedAccount.value !== accountId) && !stealBlacklistLoading.value)
    void friendStore.fetchStealBlacklist(accountId)
}

function handleFriendMoreVisible(visible: boolean) {
  if (visible)
    ensureFriendBlacklistsLoaded()
}

function loadTabData() {
  const accountId = currentAccountId.value
  if (!accountId || !currentAccountRunning.value)
    return

  if (activeTab.value === 'friends') {
    void loadData()
    void loadPetSyncStatus(accountId)
    // 好友列表页也预取当前账号黑名单，确保「已屏蔽」标签与更多菜单基于本账号数据。
    ensureFriendBlacklistsLoaded()
  }
  if (activeTab.value === 'blacklist' && blacklistLoadedAccount.value !== accountId && !blacklistLoading.value)
    void friendStore.fetchBlacklist(accountId)
  if (activeTab.value === 'steal-blacklist' && stealBlacklistLoadedAccount.value !== accountId && !stealBlacklistLoading.value)
    void friendStore.fetchStealBlacklist(accountId)
  if (activeTab.value === 'visitors' && interactRecordsLoadedAccount.value !== accountId) {
    interactRecordsLoadedAccount.value = accountId
    void friendStore.fetchInteractRecords(accountId)
  }
}

useIntervalFn(() => {
  if (petSyncStopped.value && activeTab.value === 'friends' && currentAccountRunning.value && currentAccountId.value)
    void loadPetSyncStatus(currentAccountId.value)
}, 5 * 60 * 1000)

function requestUseFarmInteractionItem(friend: any) {
  const accountId = currentAccountId.value
  const item = selectedInteractionItem.value
  if (!accountId || !item || item.targetKind !== 'farm' || item.count < 1)
    return
  const key = friendKey(friend?.gid)
  const name = String(friend?.name || `GID ${key}`)
  confirmAction('放出互动道具', `确定在 ${name} 的农场放出 1 个“${item.name}”吗？`, async () => {
    const result = await friendStore.useFarmInteractionItem(accountId, key, item.itemId)
    if (!result)
      throw new Error(interactionUseError.value || `${item.name}使用失败`)
    toast.success(result.message || `已在${name}的农场使用${item.name}`)
    return result
  })
}
useIntervalFn(() => {
  for (const gid of expandedFriends.value) {
    for (const land of friendLands.value[gid] || []) {
      if (land.matureInSec > 0)
        land.matureInSec--
    }
  }
}, 1000)

watch(currentAccountId, (_newId, oldId) => {
  if (oldId && settingsBaseline.value && (
    localKnownFriendGidSyncCooldownSec.value !== settingsBaseline.value.knownFriendGidSyncCooldownSec
    || localFriendsListCacheTtlSec.value !== settingsBaseline.value.friendsListCacheTtlSec
  )) {
    settingsDraftsByAccount.set(String(oldId), {
      cooldown: localKnownFriendGidSyncCooldownSec.value,
      ttl: localFriendsListCacheTtlSec.value,
    })
  }
  settingsBaseline.value = null
  ++petSyncStatusVersion
  petSyncStopped.value = false
  petSyncManualStarted.value = false
  expandedFriends.value.clear()
  selectedInteractionItemId.value = ''
  selectedInteractionLandIds.value = {}
  lastInteractionResults.value = {}
  friendsLoadedAccount.value = ''
  interactRecordsLoadedAccount.value = ''
  ++confirmActionSequence
  confirmLoading.value = false
  showConfirm.value = false
  pendingAction.value = null
  showGidListModal.value = false
  showBatchAddGidModal.value = false
  batchAddReport.value = null
  batchGidInput.value = ''
  friendStore.resetBlacklistState()
  friendStore.resetInteractionState()
  friendStore.resetFriendLandState()
})
watch(friendDataLoadScope, (scope) => {
  if (!scope) {
    friendsLoadedAccount.value = ''
    interactRecordsLoadedAccount.value = ''
  }
  void loadData()
  loadTabData()
}, { immediate: true })

watch(interactionItems, (items) => {
  if (!items.some(item => String(item.itemId) === selectedInteractionItemId.value))
    selectedInteractionItemId.value = ''
}, { immediate: true })

async function handleRefreshFriends() {
  if (currentAccountId.value)
    await friendStore.fetchFriends(currentAccountId.value, true)
}

async function refreshFriendLands(friendId: unknown) {
  const accountId = currentAccountId.value
  const key = friendKey(friendId)
  if (!accountId || !key || friendLandsLoading.value[key])
    return
  await friendStore.fetchFriendLands(accountId, key)
}

function toggleFriend(friendId: string) {
  const key = friendKey(friendId)
  if (expandedFriends.value.has(key)) {
    expandedFriends.value.delete(key)
  }
  else {
    expandedFriends.value.clear()
    // 勾选按「道具 + 好友」键保存在 selectedInteractionLandIds，切好友或收起不再清空。
    expandedFriends.value.add(key)
    if (currentAccountId.value && currentAccountRunning.value) {
      void Promise.allSettled([
        friendStore.fetchFriendLands(currentAccountId.value, key),
        friendStore.fetchInteractionItems(currentAccountId.value),
      ])
    }
  }
}

async function handleOp(friendId: string, type: string, e: Event) {
  e.stopPropagation()
  const accountId = currentAccountId.value
  if (!accountId)
    return

  const opNames: Record<string, string> = {
    steal: '偷取',
    farming: '一键务农',
    bad: '捣乱',
    helpHarvest: '帮收',
    helpPlant: '帮种',
  }
  const opLabel = opNames[type] || type
  const confirmText = type === 'helpPlant'
    ? '确定对该密友执行帮种吗？\n帮种会消耗自己背包里的种子。'
    : `确定对好友执行${opLabel}操作吗?`

  confirmAction(opLabel, confirmText, async () => {
    if (accountId !== currentAccountId.value) {
      toast.warning('当前账号已切换，未执行该操作')
      return null
    }
    const result = await friendStore.operate(accountId, friendId, type)
    if (result?.ok) {
      toast.success(result.message || (type === 'bad' ? '捣乱指令已执行，请稍后查看好友土地' : `${opLabel}完成`))
    }
    else {
      toast.error(result?.message || `${opLabel}失败`)
    }
    return result
  })
}

async function handleToggleBlacklist(friend: any, e: Event) {
  e.stopPropagation()
  const accountId = currentAccountId.value
  if (!accountId)
    return
  if (blacklistLoadedAccount.value !== accountId || blacklistLoading.value) {
    toast.info('正在确认当前账号的黑名单，请稍候再操作')
    await friendStore.fetchBlacklist(accountId)
  }
  if (accountId !== currentAccountId.value)
    return
  if (blacklistLoadedAccount.value !== accountId || blacklistLoading.value) {
    toast.error(blacklistError.value || '黑名单状态尚未确认，请稍后重试')
    return
  }
  const wasBlocked = blacklistGidSet.value.has(Number(friend.gid))
  const result = await friendStore.toggleBlacklist(accountId, Number(friend.gid))
  if (accountId !== currentAccountId.value)
    return
  if (result?.ok)
    toast.success(wasBlocked ? '已移出黑名单' : '已加入黑名单')
  else
    toast.error(result?.message || '黑名单操作失败')
}

async function handleToggleStealBlacklist(friend: any, e: Event) {
  e.stopPropagation()
  const accountId = currentAccountId.value
  if (!accountId)
    return
  if (stealBlacklistLoadedAccount.value !== accountId || stealBlacklistLoading.value) {
    toast.info('正在确认当前账号的不偷名单，请稍候再操作')
    await friendStore.fetchStealBlacklist(accountId)
  }
  if (accountId !== currentAccountId.value)
    return
  if (stealBlacklistLoadedAccount.value !== accountId || stealBlacklistLoading.value) {
    toast.error(stealBlacklistError.value || '不偷名单状态尚未确认，请稍后重试')
    return
  }
  const wasNoSteal = stealBlacklistGidSet.value.has(Number(friend.gid))
  const result = await friendStore.toggleStealBlacklist(accountId, Number(friend.gid))
  if (accountId !== currentAccountId.value)
    return
  if (result?.ok)
    toast.success(wasNoSteal ? '已恢复自动偷取' : '已加入不偷名单')
  else
    toast.error(result?.message || '不偷名单操作失败')
}

async function handleRemoveFromStealBlacklist(gid: number) {
  const accountId = currentAccountId.value
  if (!accountId || !stealBlacklistConfirmed.value)
    return
  const result = await friendStore.toggleStealBlacklist(accountId, gid)
  if (accountId !== currentAccountId.value)
    return
  if (result?.ok)
    toast.success('已恢复偷取')
  else
    toast.error(result?.message || '恢复偷取失败')
}

async function handleDeleteFriend(friend: any, e: Event) {
  e.stopPropagation()
  if (!currentAccountId.value)
    return
  const gid = Number(friend?.gid) || 0
  const name = String(friend?.name || `GID:${gid}`).trim()
  confirmAction(
    '删除好友',
    `确定删除好友 ${name} 吗？这会真正解除游戏好友关系且不可恢复，并加入本地黑名单。之后自动偷菜、帮忙、捣乱和自动同意申请都会跳过该好友。`,
    async () => {
      const result = await friendStore.deleteFriend(currentAccountId.value!, {
        gid,
        name: friend?.name,
        avatarUrl: friend?.avatarUrl,
      })
      if (result?.ok) {
        expandedFriends.value.delete(String(gid))
        toast.success(result.message || `已删除好友: ${name}`)
      }
      else {
        toast.error(result?.message || '删除好友失败')
      }
      return result
    },
  )
}

const FRIEND_ACTION_TAGS = [
  { key: 'stealNum', kind: 'steal', label: '可偷', icon: 'i-carbon-wheat' },
  { key: 'dryNum', kind: 'water', label: '缺水', icon: 'i-carbon-rain-drop' },
  { key: 'weedNum', kind: 'weed', label: '杂草', icon: 'i-carbon-clean' },
  { key: 'insectNum', kind: 'bug', label: '虫害', icon: 'i-carbon-debug' },
] as const

// 只展示有数量的可操作状态，“无操作”不再逐行占位。
function friendActionTags(friend: any) {
  const plant = friend?.plant || {}
  return FRIEND_ACTION_TAGS
    .map(tag => ({ ...tag, count: Number(plant[tag.key]) || 0 }))
    .filter(tag => tag.count > 0)
}

function friendCanSteal(friend: any) {
  return Number(friend?.plant?.stealNum) > 0
}

function friendNeedsCare(friend: any) {
  const plant = friend?.plant || {}
  return Number(plant.dryNum) > 0 || Number(plant.weedNum) > 0 || Number(plant.insectNum) > 0
}

function friendMoreOptions(friend: any) {
  const blocked = blacklistConfirmed.value && blacklistGidSet.value.has(Number(friend.gid))
  const noSteal = stealBlacklistConfirmed.value && stealBlacklistGidSet.value.has(Number(friend.gid))
  const options: any[] = [
    {
      key: 'blacklist',
      label: !blacklistConfirmed.value
        ? (blacklistLoading.value ? '黑名单状态加载中…' : (blacklistError.value ? '黑名单加载失败，点击重试' : '加载黑名单状态'))
        : (blocked ? '移出黑名单' : '加入黑名单'),
      disabled: !blacklistConfirmed.value && blacklistLoading.value,
    },
    {
      key: 'steal-blacklist',
      label: !stealBlacklistConfirmed.value
        ? (stealBlacklistLoading.value ? '不偷名单状态加载中…' : (stealBlacklistError.value ? '不偷名单加载失败，点击重试' : '加载不偷名单状态'))
        : (noSteal ? '恢复偷取' : '不偷此好友'),
      disabled: !stealBlacklistConfirmed.value && stealBlacklistLoading.value,
    },
  ]
  if (isQqAccount.value && knownFriendGidSet.value.has(Number(friend.gid)))
    options.push({ key: 'unsync', label: '移出同步列表' })
  options.push(
    { type: 'divider', key: 'divider' },
    { key: 'delete', label: '删除好友', disabled: !currentAccountRunning.value, props: { style: 'color: var(--ui-danger)' } },
  )
  return options
}

function handleFriendMore(key: string, friend: any) {
  const event = { stopPropagation() {} } as Event
  if (key === 'blacklist' && !blacklistConfirmed.value) {
    ensureFriendBlacklistsLoaded(true)
    return
  }
  if (key === 'steal-blacklist' && !stealBlacklistConfirmed.value) {
    ensureFriendBlacklistsLoaded(true)
    return
  }
  if (key === 'blacklist')
    handleToggleBlacklist(friend, event)
  else if (key === 'steal-blacklist')
    handleToggleStealBlacklist(friend, event)
  else if (key === 'unsync')
    handleRemoveKnownFriendGid(friend, event)
  else if (key === 'delete')
    handleDeleteFriend(friend, event)
}

function getFriendLevel(friend: any) {
  const level = Number.parseInt(String(friend?.level ?? ''), 10)
  if (!Number.isFinite(level) || level <= 0)
    return 0
  return level
}

function getFriendGold(friend: any) {
  const gold = Number.parseInt(String(friend?.gold ?? ''), 10)
  if (!Number.isFinite(gold) || gold < 0)
    return 0
  return gold
}

function formatFriendGold(value: unknown) {
  const gold = Number.parseInt(String(value ?? ''), 10)
  if (!Number.isFinite(gold) || gold < 0)
    return '0'
  // 标签里用紧凑写法，完整数值放在 title 中。
  if (gold >= 100000000)
    return `${Number((gold / 100000000).toFixed(2))}亿`
  if (gold >= 10000)
    return `${Number((gold / 10000).toFixed(1))}万`
  return gold.toLocaleString('zh-CN')
}

function getFriendAvatar(friend: any) {
  return String(friend?.avatarUrl || friend?.avatar_url || '').trim()
}

async function handleRemoveFromBlacklist(gid: number) {
  const accountId = currentAccountId.value
  if (!accountId || !blacklistConfirmed.value)
    return
  const result = await friendStore.toggleBlacklist(accountId, gid)
  if (accountId !== currentAccountId.value)
    return
  if (result?.ok)
    toast.success('已移出黑名单')
  else
    toast.error(result?.message || '移出黑名单失败')
}

async function refreshInteractRecords() {
  if (!currentAccountId.value)
    return
  await friendStore.fetchInteractRecords(currentAccountId.value)
}

function getInteractAvatar(record: any) {
  return String(record?.avatarUrl || '').trim()
}

function getInteractAvatarKey(record: any) {
  const key = String(record?.visitorGid || record?.key || record?.nick || '').trim()
  return key ? `interact:${key}` : ''
}

function canShowInteractAvatar(record: any) {
  const key = getInteractAvatarKey(record)
  if (!key)
    return false
  return !!getInteractAvatar(record) && !avatarErrorKeys.value.has(key)
}

function handleInteractAvatarError(record: any) {
  const key = getInteractAvatarKey(record)
  if (!key)
    return
  avatarErrorKeys.value.add(key)
}

function getInteractBadgeClass(actionType: number) {
  if (Number(actionType) === 1)
    return 'bg-info-soft text-info'
  if (Number(actionType) === 2)
    return 'bg-success-soft text-success'
  if (Number(actionType) === 3)
    return 'bg-danger-soft text-danger'
  return 'bg-surface2 text-ink-2'
}

function formatInteractTime(timestamp: number) {
  const ts = Number(timestamp) || 0
  if (!ts)
    return '--'

  const date = new Date(ts)
  const now = new Date()
  const diff = now.getTime() - date.getTime()
  const minute = 60 * 1000
  const hour = 60 * minute

  if (diff >= 0 && diff < minute)
    return '刚刚'
  if (diff >= minute && diff < hour)
    return `${Math.floor(diff / minute)} 分钟前`

  const sameDay = now.getFullYear() === date.getFullYear()
    && now.getMonth() === date.getMonth()
    && now.getDate() === date.getDate()

  if (sameDay) {
    return `今天 ${date.toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })}`
  }

  if (now.getFullYear() === date.getFullYear()) {
    return `${date.getMonth() + 1}-${date.getDate()} ${date.toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })}`
  }

  return date.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

async function handleRemoveKnownFriendGid(friend: any, e: Event) {
  e.stopPropagation()
  const accountId = currentAccountId.value
  if (!accountId)
    return
  const gid = Number(friend?.gid) || 0
  const name = String(friend?.name || `GID ${gid}`).trim()
  confirmAction(
    '移出同步列表',
    `确定将 ${name} 移出同步列表吗？后续如果最近访客再次命中，这个 GID 仍可被自动同步回来。`,
    async () => {
      if (currentAccountId.value !== accountId || !await friendStore.removeKnownFriendGid(accountId, gid))
        return
      await refreshFriendsAfterKnownGidChange()
      toast.success(`已移出同步列表: ${name}`)
    },
  )
}

async function refreshFriendsAfterKnownGidChange() {
  if (!currentAccountId.value)
    return
  await friendStore.fetchFriends(currentAccountId.value, true)
}

async function handleSaveKnownFriendSettings() {
  const accountId = currentAccountId.value
  if (!accountId || settingsBusy.value || !settingsChanged.value)
    return
  const cooldownSec = Number(localKnownFriendGidSyncCooldownSec.value)
  const cacheTtlSec = Number(localFriendsListCacheTtlSec.value)
  if (!Number.isInteger(cooldownSec) || cooldownSec < 30 || cooldownSec > 86400) {
    toast.error('访客检测入库冷却须填写 30 至 86400 的整数秒数')
    return
  }
  if (!Number.isInteger(cacheTtlSec) || cacheTtlSec < 10 || cacheTtlSec > 86400) {
    toast.error('好友列表缓存须填写 10 至 86400 的整数秒数')
    return
  }
  const saved = await friendStore.saveKnownFriendSettings(accountId, {
    knownFriendGidSyncCooldownSec: cooldownSec,
    friendsListCacheTtlSec: cacheTtlSec,
  })
  if (saved && currentAccountId.value === accountId) {
    settingsBaseline.value = saved.data || knownFriendSettings.value
    settingsDraftsByAccount.delete(accountId)
    resetSettingsDraft()
    toast.success('设置已保存')
  }
}

function resetSettingsDraft() {
  settingsBaseline.value = knownFriendSettings.value
  localKnownFriendGidSyncCooldownSec.value = knownFriendSettings.value?.knownFriendGidSyncCooldownSec ?? ''
  localFriendsListCacheTtlSec.value = knownFriendSettings.value?.friendsListCacheTtlSec ?? ''
}

async function refreshKnownFriendSettings(accountId: string) {
  const reply = await friendStore.fetchKnownFriendSettings(accountId)
  if (reply && accountId === currentAccountId.value) {
    settingsBaseline.value = reply.data
    resetSettingsDraft()
    const cached = settingsDraftsByAccount.get(accountId)
    if (cached) {
      localKnownFriendGidSyncCooldownSec.value = cached.cooldown
      localFriendsListCacheTtlSec.value = cached.ttl
      settingsDraftsByAccount.delete(accountId)
      toast.info('已恢复该账号上次未保存的设置草稿')
    }
    return true
  }
  return false
}

async function handleRefreshKnownFriendSettings() {
  const accountId = currentAccountId.value
  if (!accountId || knownFriendSettingsLoading.value)
    return
  if (settingsChanged.value) {
    const confirmed = typeof window === 'undefined' || typeof window.confirm !== 'function'
      || window.confirm('将放弃未保存的设置修改，确定重新读取？')
    if (!confirmed)
      return
  }
  settingsDraftsByAccount.delete(accountId)
  await refreshKnownFriendSettings(accountId)
}

watch(() => isQqAccount.value ? currentAccountId.value : '', (accountId) => {
  if (accountId)
    void refreshKnownFriendSettings(accountId)
  else
    settingsBaseline.value = null
}, { immediate: true })

function parseBatchGids(input: string): { valid: number[], invalid: string[] } {
  const text = String(input || '').trim()
  if (!text)
    return { valid: [], invalid: [] }
  const valid: number[] = []
  const invalid: string[] = []
  const parts = text.split(/[,，\s]+/).map(s => s.trim()).filter(Boolean)
  for (const part of parts) {
    if (/^\d+$/.test(part)) {
      const num = Number(part)
      if (Number.isSafeInteger(num) && num > 0) {
        if (!valid.includes(num))
          valid.push(num)
        continue
      }
    }
    invalid.push(part)
  }
  return { valid, invalid }
}

const batchGidParsed = computed(() => parseBatchGids(batchGidInput.value))

watch(batchGidInput, () => {
  batchAddReport.value = null
})

function closeBatchAddModal(clearResult = false) {
  if (knownFriendSettingsSaving.value)
    return
  showBatchAddGidModal.value = false
  if (clearResult) {
    batchGidInput.value = ''
    batchAddReport.value = null
  }
}

function openBatchAddModal() {
  batchAddReport.value = null
  showBatchAddGidModal.value = true
}

async function handleBatchAddKnownFriendGids() {
  const accountId = currentAccountId.value
  if (!accountId || knownFriendSettingsSaving.value)
    return
  const { valid, invalid } = parseBatchGids(batchGidInput.value)
  if (valid.length === 0) {
    toast.error('请输入有效的正整数 GID（仅支持数字，多个用逗号或空格分隔）')
    return
  }
  const beforeSet = new Set(knownFriendGids.value.map(Number))
  const result = await friendStore.batchAddKnownFriendGids(accountId, valid)
  if (accountId !== currentAccountId.value)
    return
  if (!result.ok) {
    batchAddReport.value = {
      submitted: valid.length,
      added: 0,
      skipped: 0,
      unsuccessful: valid.length,
      invalid,
      message: `提交失败：${valid.length} 个 GID 均未确认写入，请检查网络后重试`,
    }
    toast.error('批量添加 GID 失败，请稍后重试')
    return
  }

  const skipped = valid.filter(gid => beforeSet.has(gid)).length
  await refreshFriendsAfterKnownGidChange()
  const afterSet = new Set(knownFriendGids.value.map(Number))
  const failedGids = valid.filter(gid => !beforeSet.has(gid) && !afterSet.has(gid))
  const added = Math.min(Number(result.addedCount) || 0, Math.max(0, valid.length - skipped))
  const unsuccessful = Math.max(failedGids.length, valid.length - added - skipped, 0)
  const invalidNote = invalid.length ? `，忽略无效 ${invalid.length} 个` : ''
  const message = `提交 ${valid.length} 个，实际新增 ${added} 个（已存在跳过 ${skipped} 个，未成功 ${unsuccessful} 个）${invalidNote}`
  batchAddReport.value = { submitted: valid.length, added, skipped, unsuccessful, invalid, message }

  if (unsuccessful > 0) {
    toast.warning(message)
  }
  else {
    batchGidInput.value = ''
    batchAddReport.value = null
    showBatchAddGidModal.value = false
    toast.success(message)
  }
}
</script>

<template>
  <div class="page-stack">
    <PageTabs :value="activeTab" @update:value="setActiveTab">
      <NTab v-for="tab in TABS" :key="tab.key" :name="tab.key">
        <span class="inline-flex items-center gap-2">
          <span :class="tab.icon" />
          {{ tab.label }}
          <span v-if="tab.key === 'blacklist' && blacklistConfirmed && blacklist.length > 0" class="text-xs text-danger">
            {{ blacklist.length }}
          </span>
          <span v-if="tab.key === 'steal-blacklist' && stealBlacklistConfirmed && stealBlacklist.length > 0" class="text-xs text-warning">
            {{ stealBlacklist.length }}
          </span>
        </span>
      </NTab>
    </PageTabs>

    <div class="page-toolbar panel-sticky panel-sticky--page">
      <span class="text-sm text-ink-3">
        <template v-if="activeTab === 'friends'">共 {{ filteredFriends.length }}/{{ friends.length }} 名好友</template>
        <template v-else-if="activeTab === 'close-friend'">密友关系与互助记录</template>
        <template v-else-if="activeTab === 'blacklist'">{{ blacklistConfirmed ? `共 ${blacklist.length} 人` : '黑名单加载中…' }}</template>
        <template v-else-if="activeTab === 'steal-blacklist'">{{ stealBlacklistConfirmed ? `共 ${stealBlacklist.length} 人` : '不偷名单加载中…' }}</template>
        <template v-else>共 {{ filteredInteractRecords.length }}/{{ interactRecords.length }} 条记录</template>
      </span>
      <div v-if="activeTab === 'friends'" class="page-toolbar__actions friends-toolbar">
        <NButton
          secondary
          :loading="petSyncStarting"
          :disabled="!currentAccountId || !currentAccountRunning"
          @click="syncFriendPetsNow"
        >
          <template #icon>
            <span class="i-carbon-pet-image-o" />
          </template>
          {{ petSyncStopped ? '仍可手动同步宠物' : '同步宠物' }}
        </NButton>
        <NButton secondary :loading="petSyncStopping" :disabled="!currentAccountRunning || petSyncStopped" @click="stopPetSync">
          {{ petSyncStopped ? '今日已停止自动同步' : '停止今日自动同步' }}
        </NButton>
        <NButton secondary title="前往概览页查看运行日志" @click="goToRunLogs">
          查看日志
        </NButton>
        <BaseInput
          v-model="searchKeyword"
          placeholder="搜索好友名称或 GID"
          clearable
          class="friends-search"
        />
        <NButton
          secondary
          :loading="loading"
          :disabled="!currentAccountId || !currentAccountRunning"
          title="刷新好友列表"
          aria-label="刷新好友列表"
          @click="handleRefreshFriends"
        >
          <template #icon>
            <span class="i-carbon-renew" />
          </template>
        </NButton>
      </div>
    </div>

    <div v-if="loading || interactLoading" class="flex justify-center py-12">
      <NSpin size="large" />
    </div>

    <EmptyState v-else-if="!currentAccountId" title="请先选择账号" description="添加并选择账号后查看好友" icon="i-carbon-user-avatar" />

    <EmptyState v-else-if="!currentAccountRunning" title="账号未运行" description="启动账号后读取好友列表" icon="i-carbon-connection-signal-off" />

    <template v-else>
      <div v-if="activeTab === 'close-friend'" class="space-y-4">
        <CloseFriendHelpSettings />
        <CloseFriendPanel />
      </div>

      <div v-else-if="activeTab === 'friends'" class="friends-list space-y-3">
        <div v-if="petSyncManualStarted" class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-info-border bg-info-soft px-3 py-2 text-xs text-ink-2">
          <span>好友宠物已在后台完整同步中，自动化进度可在概览页「运行日志」查看；「停止今日自动同步」只停止自动任务，不影响本次手动同步。</span>
          <NButton size="tiny" secondary @click="goToRunLogs">查看日志</NButton>
        </div>

        <form v-if="currentAccountId && isQqAccount" class="mb-4 border farm-card border-warning-border rounded-2xl bg-surface1 p-4 shadow-2" @submit.prevent="handleSaveKnownFriendSettings">
          <div class="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
            <div>
              <div class="flex items-center gap-2">
                <span class="i-carbon-list-checked text-lg text-warning" />
                <h3 class="text-lg text-ink-2 font-semibold">
                  QQ 好友自动同步
                </h3>
                <NButton
                  text
                  type="primary"
                  size="tiny"
                  @click="openGidListModal"
                >
                  {{ knownFriendGidCount }} 个 GID
                </NButton>
              </div>
              <p class="mt-1 text-sm text-ink-3">
                系统会从最近访客补充 GID。游戏明确提示好友关系失效时，会从扫描名单移除该 GID。
              </p>
            </div>
            <div class="flex shrink-0 gap-2">
              <BaseButton
                variant="secondary"
                size="sm"
                :loading="knownFriendSettingsLoading"
                :disabled="knownFriendSettingsSaving"
                @click="handleRefreshKnownFriendSettings"
              >
                刷新
              </BaseButton>
              <BaseButton
                variant="primary"
                size="sm"
                :loading="knownFriendSettingsSaving"
                type="submit"
                :disabled="settingsBusy || !settingsChanged"
              >
                保存设置
              </BaseButton>
              <BaseButton
                variant="secondary"
                size="sm"
                :disabled="knownFriendSettingsSaving"
                @click="openBatchAddModal"
              >
                批量新增 GID
              </BaseButton>
            </div>
          </div>

          <div class="grid mt-4 gap-3 lg:grid-cols-2">
            <BaseInput
              v-model.number="localKnownFriendGidSyncCooldownSec"
              type="number"
              label="访客检测入库冷却（秒）"
              :min="30"
              :max="86400"
              :disabled="settingsBusy"
            />
            <BaseInput
              v-model.number="localFriendsListCacheTtlSec"
              type="number"
              label="好友列表缓存（秒）"
              :min="10"
              :max="86400"
              :disabled="settingsBusy"
            />
          </div>
        </form>

        <p v-if="friends.length && friendListNotice" role="status" class="text-sm text-warning">
          {{ friendListNotice }}
        </p>

        <EmptyState
          v-if="friends.length === 0"
          :title="friendListEmptyTitle"
          :description="friendListNotice"
          :tone="friendsListState === 'error' ? 'error' : 'default'"
        >
          <NButton secondary @click="handleRefreshFriends">
            {{ friendsListState === 'error' ? '重试' : '刷新好友列表' }}
          </NButton>
        </EmptyState>

        <template v-else>
          <FriendListCard
            v-for="friend in paginatedFriends"
            :key="friend.gid"
            :name="friend.name"
            :gid="friend.gid"
            :avatar-url="getFriendAvatar(friend)"
            :expanded="expandedFriends.has(String(friend.gid))"
            :dimmed="blacklistConfirmed && blacklistGidSet.has(Number(friend.gid))"
            :toggle-aria-label="`${friend.name}，点击查看土地`"
            @toggle="toggleFriend(friend.gid)"
          >
            <template v-if="blacklistConfirmed && blacklistGidSet.has(Number(friend.gid))" #name-extra>
              <span class="f-tag f-tag--blocked">已屏蔽</span>
            </template>

            <template #tags>
              <span v-if="getFriendLevel(friend) > 0" class="f-tag f-tag--level">Lv.{{ getFriendLevel(friend) }}</span>
              <span
                v-if="getCloseFriendLevel(friend) > 0"
                class="f-tag f-tag--close-friend"
                :title="closeFriendTitle(friend)"
              >
                <span class="i-carbon-favorite" />密友 Lv.{{ getCloseFriendLevel(friend) }}
              </span>
              <span class="f-tag" :class="`f-tag--pet-${friendPetBadge(friend).state}`" :title="friendPetBadge(friend).title">
                <img v-if="friendPetBadge(friend).image" :src="friendPetBadge(friend).image" alt="" loading="lazy">
                <span v-else class="i-carbon-dog-walker" />
                {{ friendPetBadge(friend).state === 'unknown' ? '宠物未知' : friendPetBadge(friend).text }}
              </span>
              <span v-if="getFriendGold(friend) > 0" class="f-tag f-tag--gold" :title="`金币 ${getFriendGold(friend).toLocaleString('zh-CN')}`">
                <span class="i-fas-coins" />{{ formatFriendGold(friend.gold) }}
              </span>
              <span v-if="friend.intimacy > 0" class="f-tag">♡ 亲密度 {{ friend.intimacy }}</span>
              <span
                v-for="tag in friendActionTags(friend)"
                :key="tag.kind"
                class="f-tag"
                :class="`f-tag--${tag.kind}`"
              >
                <span :class="tag.icon" />{{ tag.label }} {{ tag.count }}
              </span>
            </template>

            <template #actions>
              <NButton size="small" :type="friendCanSteal(friend) ? 'primary' : 'default'" secondary @click="handleOp(friend.gid, 'steal', $event)">
                <template #icon>
                  <span class="i-carbon-shopping-bag" />
                </template>
                偷取
              </NButton>
              <NButton size="small" :type="friendNeedsCare(friend) ? 'primary' : 'default'" secondary @click="handleOp(friend.gid, 'farming', $event)">
                <template #icon>
                  <span class="i-carbon-sprout" />
                </template>
                务农
              </NButton>
              <template v-if="getCloseFriendLevel(friend) >= 4">
                <NButton
                  size="small"
                  secondary
                  :disabled="closeFriendHelpDisabled(friend, 'helpHarvest')"
                  :title="closeFriendHelpDisabledTitle(friend, 'helpHarvest') || '帮密友收获成熟作物'"
                  @click="handleOp(friend.gid, 'helpHarvest', $event)"
                >
                  <template #icon>
                    <span class="i-carbon-wheat" />
                  </template>
                  帮收
                </NButton>
                <NButton
                  size="small"
                  secondary
                  :disabled="closeFriendHelpDisabled(friend, 'helpPlant')"
                  :title="closeFriendHelpDisabledTitle(friend, 'helpPlant') || '帮密友空地播种（消耗自己背包种子）'"
                  @click="handleOp(friend.gid, 'helpPlant', $event)"
                >
                  <template #icon>
                    <span class="i-carbon-sprout" />
                  </template>
                  帮种
                </NButton>
              </template>
              <NButton size="small" secondary @click="handleOp(friend.gid, 'bad', $event)">
                <template #icon>
                  <span class="i-carbon-debug" />
                </template>
                捣乱
              </NButton>
              <NDropdown trigger="click" placement="bottom-end" :options="friendMoreOptions(friend)" @update:show="handleFriendMoreVisible" @select="(key: string) => handleFriendMore(key, friend)">
                <NButton size="small" quaternary circle title="更多操作" aria-label="更多操作">
                  <template #icon>
                    <span class="i-carbon-overflow-menu-horizontal" />
                  </template>
                </NButton>
              </NDropdown>
            </template>

            <div class="mb-3 flex items-center justify-between gap-2">
              <div class="flex items-center gap-2 text-sm text-ink-2 font-semibold">
                <span class="i-carbon-sprout" />
                土地详情
              </div>
              <NButton
                size="small"
                secondary
                :loading="!!friendLandsLoading[friend.gid]"
                :disabled="!currentAccountId"
                @click="refreshFriendLands(friend.gid)"
              >
                <template #icon>
                  <span class="i-carbon-renew" />
                </template>
                刷新土地
              </NButton>
            </div>
            <div v-if="friendLandsLoading[friend.gid]" class="flex justify-center py-6">
              <div class="i-svg-spinners-90-ring-with-bg text-2xl text-success" />
            </div>
            <EmptyState v-else-if="friendLandsError[friend.gid]" bare tone="error" title="土地读取失败" :description="friendLandsError[friend.gid]" icon="i-carbon-warning-alt">
              <NButton size="small" secondary @click="refreshFriendLands(friend.gid)">
                重新读取
              </NButton>
            </EmptyState>
            <EmptyState v-else-if="!friendLandsLoaded[friend.gid]" bare title="尚未读取土地" icon="i-carbon-data-view-alt">
              <NButton size="small" secondary @click="refreshFriendLands(friend.gid)">
                读取土地
              </NButton>
            </EmptyState>
            <template v-else>
              <div
                v-if="friendCareer[friend.gid]"
                class="mb-3 flex flex-wrap gap-x-5 gap-y-2 text-sm"
              >
                <CareerHarvestSteal :career="friendCareer[friend.gid]" />
              </div>
              <div class="mb-3 border border-warning-border rounded-xl bg-warning-soft p-3">
                <div v-if="interactionItemsLoading" class="flex items-center justify-center gap-2 py-2 text-sm text-warning">
                  <span class="i-svg-spinners-90-ring-with-bg" />
                  正在读取特殊互动道具
                </div>
                <div v-else-if="interactionItemsError" class="flex flex-wrap items-center justify-between gap-2 text-sm text-danger">
                  <span>{{ interactionItemsError }}</span>
                  <NButton size="small" secondary type="error" @click="currentAccountId && friendStore.fetchInteractionItems(currentAccountId)">
                    重新读取
                  </NButton>
                </div>
                <template v-else-if="interactionItems.length > 0">
                  <div class="flex flex-col gap-3 xl:flex-row xl:items-start xl:justify-between">
                    <div class="min-w-0 flex-1">
                      <div class="mb-2 flex items-center gap-2 text-sm text-warning font-bold">
                        <span class="i-carbon-game-console" />
                        特殊互动道具
                        <span class="text-xs text-warning font-normal">普通种草、放虫仍由“捣乱”自动化处理</span>
                      </div>
                      <div class="flex flex-wrap gap-2">
                        <button
                          v-for="item in interactionItems"
                          :key="item.itemId"
                          type="button"
                          class="flex items-center gap-2 border rounded-lg bg-surface1 px-2.5 py-2 text-left transition"
                          :class="selectedInteractionItemId === item.itemId ? 'border-warning ring-2 ring-warning ' : 'border-warning-border hover:border-warning '"
                          :aria-pressed="selectedInteractionItemId === item.itemId"
                          @click="toggleInteractionItem(item.itemId)"
                        >
                          <img :src="item.image" alt="" class="h-8 w-8 object-contain">
                          <span>
                            <span class="block text-sm text-ink font-semibold">{{ item.name }}</span>
                            <span class="block text-xs text-warning">库存 {{ item.count }}</span>
                          </span>
                        </button>
                      </div>
                      <div v-if="selectedInteractionItem" class="mt-2 text-xs text-warning">
                        {{ selectedInteractionItem.description || (selectedInteractionItem.targetKind === 'farm' ? '作用于好友农场整体，无需选择地块' : '选择土地后按编号依次使用。') }}
                        <div v-if="selectedInteractionItem.saleConditionSatisfiedCount > 0" class="mt-1 text-danger font-medium">
                          其中 {{ selectedInteractionItem.saleConditionSatisfiedCount }} 个已满足游戏配置中的出售条件，可能已过活动或有效期，使用时可能失败。
                        </div>
                        <div v-if="selectedInteractionItem.targetKind === 'farm'" class="mt-1 text-ink-2">
                          作用于好友农场整体，无需选择地块。
                        </div>
                        <div v-else class="mt-1 text-ink-2">
                          仅可选择生长期作物（当前好友已选 {{ validSelectedInteractionIds(friend.gid).length }} 块有效地块）。
                        </div>
                      </div>
                    </div>
                    <div class="flex shrink-0 flex-wrap gap-2 xl:max-w-72 xl:justify-end">
                      <NButton v-if="selectedInteractionItem?.targetKind !== 'farm'" size="small" secondary :disabled="!selectedInteractionItem || interactionUsePending" @click="selectAllInteractionLands(friend.gid)">
                        全选可用
                      </NButton>
                      <NButton v-if="selectedInteractionItem?.targetKind !== 'farm'" size="small" secondary :disabled="validSelectedInteractionIds(friend.gid).length === 0 || interactionUsePending" @click="setSelectedInteractionIds(friend.gid, [])">
                        清空
                      </NButton>
                      <NButton v-if="selectedInteractionItem?.targetKind !== 'farm'" type="warning" size="small" :loading="interactionUsePending" :disabled="!selectedInteractionItem || validSelectedInteractionIds(friend.gid).length === 0" @click="requestUseInteractionItem(friend)">
                        按顺序使用 {{ validSelectedInteractionIds(friend.gid).length || '' }} 个
                      </NButton>
                      <NButton v-else type="warning" size="small" :loading="interactionUsePending" :disabled="!selectedInteractionItem || selectedInteractionItem.count < 1" @click="requestUseFarmInteractionItem(friend)">
                        在此农场使用
                      </NButton>
                    </div>
                  </div>
                  <div v-if="interactionFailures(friend.gid).length > 0" class="mt-3 rounded-lg bg-white/75 px-3 py-2 text-xs text-danger">
                    <div class="mb-1 font-semibold">
                      未成功的地块
                    </div>
                    <div v-for="result in interactionFailures(friend.gid)" :key="`${result.landId}:${result.message}`">
                      第 {{ result.landId }} 块：{{ result.message }}
                    </div>
                  </div>
                </template>
                <div v-else class="flex items-center gap-2 text-xs text-ink-3">
                  <span class="i-carbon-information" />
                  背包中暂无可用于好友土地的特殊互动道具。
                </div>
              </div>

              <div v-if="selectedInteractionItem?.targetKind === 'farm'" class="py-4 text-center text-ink-3">
                当前道具作用于好友农场整体，无需选择地块
              </div>
              <div v-else-if="!friendLands[friend.gid] || friendLands[friend.gid]?.length === 0" class="py-4 text-center text-ink-3">
                该好友当前没有可展示的土地
              </div>
              <div v-else class="grid grid-cols-2 gap-2 lg:grid-cols-8 md:grid-cols-5 sm:grid-cols-4">
                <LandCard
                  v-for="land in friendLands[friend.gid]"
                  :key="land.id"
                  :land="land"
                  :selectable="!!selectedInteractionItem"
                  :selected="isInteractionLandSelected(friend.gid, land)"
                  :selection-disabled="isInteractionLandDisabled(friend.gid, land)"
                  :selection-label="interactionLandSelectionLabel(friend.gid, land)"
                  @select="toggleInteractionLand(friend.gid, land)"
                />
              </div>
            </template>
          </FriendListCard>

          <!-- 分页控件 -->
          <div v-if="filteredFriends.length > pageSize" class="mt-4 flex flex-wrap items-center justify-center gap-2">
            <NPagination v-model:page="currentPage" :page-count="totalPages" />
            <span class="text-sm text-ink-3">
              共 {{ filteredFriends.length }} 位好友
            </span>
          </div>
        </template>
      </div>

      <div v-else-if="activeTab === 'blacklist'" class="space-y-4">
        <div class="farm-card rounded-2xl bg-surface1 p-4 shadow-2">
          <p class="text-sm text-ink-3">
            加入黑名单的好友在自动偷菜和帮助时会被跳过。游戏内删除好友后也会自动加入这里。
          </p>
        </div>

        <div v-if="!blacklistConfirmed" class="farm-card rounded-2xl bg-surface1 p-8 text-center text-ink-3 shadow-2">
          <template v-if="blacklistLoading">
            正在加载当前账号的黑名单…
          </template>
          <template v-else>
            <p class="text-danger">{{ blacklistError || '当前账号黑名单尚未加载成功' }}</p>
            <NButton size="small" secondary class="mt-3" @click="currentAccountId && friendStore.fetchBlacklist(currentAccountId)">重新加载黑名单</NButton>
          </template>
        </div>

        <div v-else-if="blacklist.length === 0" class="farm-card rounded-2xl bg-surface1 p-8 text-center text-ink-3 shadow-2">
          <div class="i-carbon-user-x-ray mx-auto mb-3 text-4xl text-ink-3" />
          暂无黑名单好友
        </div>

        <div v-else class="space-y-3">
          <FriendListCard
            v-for="item in blacklist"
            :key="item.gid"
            :name="item.name || `GID:${item.gid}`"
            :gid="item.gid"
            :avatar-url="item.avatarUrl"
            :expandable="false"
          >
            <template #actions>
              <NButton
                type="error"
                secondary
                size="small"
                @click="handleRemoveFromBlacklist(item.gid)"
              >
                移出黑名单
              </NButton>
            </template>
          </FriendListCard>
        </div>
      </div>

      <div v-else-if="activeTab === 'steal-blacklist'" class="space-y-4">
        <div class="farm-card rounded-2xl bg-surface1 p-4 shadow-2">
          <p class="text-sm text-ink-3">
            这里的好友仍会照常帮忙和捣乱，只是自动巡查不再偷他们的菜；手动偷取不受限制。
          </p>
        </div>

        <div v-if="!stealBlacklistConfirmed" class="farm-card rounded-2xl bg-surface1 p-8 text-center text-ink-3 shadow-2">
          <template v-if="stealBlacklistLoading">
            正在加载当前账号的不偷名单…
          </template>
          <template v-else>
            <p class="text-danger">{{ stealBlacklistError || '当前账号不偷名单尚未加载成功' }}</p>
            <NButton size="small" secondary class="mt-3" @click="currentAccountId && friendStore.fetchStealBlacklist(currentAccountId)">重新加载名单</NButton>
          </template>
        </div>

        <div v-else-if="stealBlacklist.length === 0" class="farm-card rounded-2xl bg-surface1 p-8 text-center text-ink-3 shadow-2">
          <div class="i-carbon-rule mx-auto mb-3 text-4xl text-ink-3" />
          暂无「不偷」的好友
        </div>

        <div v-else class="space-y-3">
          <FriendListCard
            v-for="item in stealBlacklist"
            :key="item.gid"
            :name="item.name || `GID:${item.gid}`"
            :gid="item.gid"
            :avatar-url="item.avatarUrl"
            :expandable="false"
          >
            <template #actions>
              <NButton
                secondary
                size="small"
                @click="handleRemoveFromStealBlacklist(item.gid)"
              >
                恢复偷取
              </NButton>
            </template>
          </FriendListCard>
        </div>
      </div>

      <div v-else-if="activeTab === 'msgboard'" class="space-y-4">
        <MsgBoardPanel />
      </div>

      <div v-else-if="activeTab === 'visitors'" class="space-y-4">
        <div class="flex flex-wrap items-center gap-2">
          <NButtonGroup size="small">
            <NButton
              v-for="item in interactFilters"
              :key="item.key"
              :type="interactFilter === item.key ? 'primary' : 'default'"
              @click="interactFilter = item.key"
            >
              {{ item.label }}
            </NButton>
          </NButtonGroup>
          <BaseButton
            variant="secondary"
            size="sm"
            :loading="interactLoading"
            @click="refreshInteractRecords"
          >
            刷新
          </BaseButton>
        </div>

        <div v-if="!!interactError" class="rounded-lg bg-danger-soft px-4 py-6 text-center text-sm text-danger">
          {{ interactError }}
        </div>

        <div v-else-if="visibleInteractRecords.length === 0" class="farm-card rounded-2xl bg-surface1 p-8 text-center text-ink-3 shadow-2">
          <div class="mx-auto mb-3 text-4xl text-ink-3">
            👀
          </div>
          暂无访客记录
        </div>

        <div v-else class="space-y-3">
          <div
            v-for="record in visibleInteractRecords"
            :key="record.key"
            class="flex items-start gap-3 cartoon-card rounded-2xl bg-surface1 p-4 shadow-2"
          >
            <div class="h-12 w-12 flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-surface3 ring-1 ring-line-strong">
              <img
                v-if="canShowInteractAvatar(record)"
                :src="getInteractAvatar(record)"
                class="h-full w-full object-cover"
                loading="lazy"
                @error="handleInteractAvatarError(record)"
              >
              <span v-else class="i-carbon-user text-xl text-ink-3" />
            </div>
            <div class="min-w-0 flex-1">
              <div class="mb-1 flex flex-wrap items-center gap-2">
                <span class="max-w-full truncate text-base text-ink font-medium">
                  {{ record.nick || `GID:${record.visitorGid}` }}
                </span>
                <span
                  class="rounded-full px-2 py-0.5 text-xs font-medium"
                  :class="getInteractBadgeClass(record.actionType)"
                >
                  {{ record.actionLabel }}
                </span>
                <span v-if="record.level" class="rounded bg-surface2 px-2 py-0.5 text-xs text-ink-3">
                  Lv.{{ record.level }}
                </span>
                <span v-if="record.visitorGid" class="text-xs text-ink-3">
                  GID {{ record.visitorGid }}
                </span>
              </div>
              <div class="text-sm text-ink-2">
                {{ record.actionDetail || record.actionLabel }}
              </div>
            </div>
            <div class="shrink-0 text-right text-xs text-ink-3">
              {{ formatInteractTime(record.serverTimeMs) }}
            </div>
          </div>

          <div v-if="filteredInteractRecords.length > visibleInteractRecords.length" class="text-center text-xs text-ink-3">
            仅展示最近 {{ visibleInteractRecords.length }} 条
          </div>
        </div>
      </div>
    </template>

    <ConfirmModal
      :show="showConfirm"
      :loading="confirmLoading"
      title="确认操作"
      :message="confirmMessage"
      @confirm="onConfirm"
      @cancel="!confirmLoading && (showConfirm = false)"
    />

    <NModal :show="showBatchAddGidModal" :mask-closable="!knownFriendSettingsSaving" :close-on-esc="!knownFriendSettingsSaving" @update:show="value => { if (!knownFriendSettingsSaving || value) closeBatchAddModal() }">
      <NCard class="gid-entry-card" title="批量新增 GID" :bordered="false" :closable="!knownFriendSettingsSaving" @close="closeBatchAddModal()">
        <p class="mb-3 mt-0 text-sm text-ink-3">
          支持一行一个或用逗号、空格分隔，提交时自动去重；仅接受纯数字正整数 GID。
        </p>
        <BaseTextarea
          v-model="batchGidInput"
          :rows="8"
          :disabled="knownFriendSettingsSaving"
          placeholder="每行一个 GID，或用逗号、空格分隔"
        />
        <div v-if="batchGidInput.trim()" class="mt-3 rounded-lg bg-surface2 px-3 py-2 text-xs" :class="batchGidParsed.invalid.length ? 'text-warning' : 'text-ink-3'">
          识别出有效 GID {{ batchGidParsed.valid.length }} 个，无效忽略 {{ batchGidParsed.invalid.length }} 个。
          <span v-if="batchGidParsed.invalid.length" class="block mt-1 text-danger break-all">
            无效项：{{ batchGidParsed.invalid.slice(0, 12).join('、') }}<template v-if="batchGidParsed.invalid.length > 12"> 等 {{ batchGidParsed.invalid.length }} 项</template>
          </span>
        </div>
        <div
          v-if="batchAddReport"
          role="status"
          class="mt-3 rounded-lg border px-3 py-2 text-xs"
          :class="batchAddReport.unsuccessful > 0 ? 'border-danger-border bg-danger-soft text-danger' : 'border-success-border bg-success-soft text-success'"
        >
          <div class="font-semibold">{{ batchAddReport.message }}</div>
          <div v-if="batchAddReport.unsuccessful > 0" class="mt-1">
            存在未成功或未确认的 GID，输入内容已保留，可核对后重试；确认无误后点「完成」关闭。
          </div>
        </div>
        <template #footer>
          <div class="flex justify-end gap-2">
            <template v-if="batchAddReport && batchAddReport.unsuccessful > 0">
              <BaseButton variant="secondary" :disabled="knownFriendSettingsSaving" @click="closeBatchAddModal(true)">
                完成
              </BaseButton>
              <BaseButton
                variant="primary"
                :loading="knownFriendSettingsSaving"
                :disabled="batchGidParsed.valid.length === 0"
                @click="handleBatchAddKnownFriendGids"
              >
                重试提交
              </BaseButton>
            </template>
            <template v-else>
              <BaseButton variant="secondary" :disabled="knownFriendSettingsSaving" @click="closeBatchAddModal()">
                取消
              </BaseButton>
              <BaseButton
                variant="primary"
                :loading="knownFriendSettingsSaving"
                :disabled="batchGidParsed.valid.length === 0 || knownFriendSettingsSaving"
                @click="handleBatchAddKnownFriendGids"
              >
                确认添加
              </BaseButton>
            </template>
          </div>
        </template>
      </NCard>
    </NModal>

    <NModal :show="showGidListModal" @update:show="showGidListModal = $event">
      <NCard class="gid-list-card" title="已导入的 GID" :bordered="false" closable @close="showGidListModal = false">
        <p class="mt-0 text-sm text-ink-3">
          共 {{ knownFriendGidCount }} 个，已同步 {{ syncedGidCount }} 个，未同步 {{ unsyncedGidCount }} 个（统计不随搜索筛选变化）。
        </p>
        <div class="mb-4 flex flex-wrap gap-2">
          <BaseInput v-model="gidSearchKeyword" placeholder="搜索 GID..." clearable class="flex-1" />
          <BaseButton
            variant="danger"
            :loading="knownFriendSettingsSaving"
            :disabled="!canRemoveUnsynced || filteredUnsyncedGidCount === 0"
            @click="handleRemoveUnsyncedGids"
          >
            删除当前筛选出的 {{ filteredUnsyncedGidCount }} 个未同步 GID
          </BaseButton>
        </div>
        <div class="gid-list-scroll dialog-scroll">
          <div v-if="filteredKnownFriendGids.length === 0" class="py-8 text-center text-ink-3">
            暂无数据
          </div>
          <div v-else class="grid gap-2 lg:grid-cols-3 sm:grid-cols-2">
            <div
              v-for="item in filteredKnownFriendGids"
              :key="item.gid"
              class="flex items-center justify-between border rounded-lg p-2"
              :class="item.synced ? 'border-success-border bg-success-soft ' : 'border-danger-border bg-danger-soft '"
            >
              <div class="min-w-0">
                <div class="truncate text-sm font-mono">
                  {{ item.gid }}
                </div>
                <div class="text-xs" :class="item.synced ? 'text-success' : 'text-danger'">
                  {{ item.synced ? '已同步' : '未同步' }}
                </div>
              </div>
              <NButton
                quaternary
                circle
                type="error"
                size="small"
                :disabled="knownFriendSettingsSaving"
                aria-label="删除 GID"
                @click="handleRemoveGidFromList(item.gid)"
              >
                <span class="i-carbon-trash-can" />
              </NButton>
            </div>
          </div>
        </div>
      </NCard>
    </NModal>
  </div>
</template>

<style scoped>
.friends-toolbar {
  flex-wrap: nowrap;
}

.friends-list :deep(.friend-card__actions) {
  flex-wrap: wrap;
}

.f-tag--close-friend {
  color: var(--ui-violet);
  background: var(--ui-violet-soft);
  font-weight: var(--fw-600);
}

.friends-search {
  width: 16rem;
}

@media (max-width: 767px) {
  /* 手机端三个常用操作等宽，更多菜单收在末尾。 */
  .friends-list :deep(.friend-card__actions > .n-button:not(.n-button--circle)) {
    flex: 1 1 0;
    min-width: 0;
  }

  .friends-toolbar {
    width: 100%;
  }

  .friends-search {
    flex: 1;
    width: auto;
  }
}

.gid-entry-card {
  width: min(520px, calc(100vw - 32px));
}

.gid-list-card {
  width: min(760px, calc(100vw - 32px));
}

.gid-list-scroll {
  max-height: min(56vh, 520px);
  overflow-y: auto;
}
</style>
