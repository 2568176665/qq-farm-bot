<script setup lang="ts">
import type {
  CloseFriendApplicationDto,
  CloseFriendCandidateDto,
  CloseFriendDto,
  CloseFriendInteractionDto,
  CloseFriendRelationOptionDto,
} from '@/stores/close-friend'
import { storeToRefs } from 'pinia'
import { computed, onMounted, ref, watch } from 'vue'
import { getApiErrorMessage } from '@/api'
import ConfirmModal from '@/components/ConfirmModal.vue'
import BaseBadge from '@/components/ui/BaseBadge.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import { useModalA11y } from '@/composables/use-modal-a11y'
import { useAccountStore } from '@/stores/account'
import { useCloseFriendStore } from '@/stores/close-friend'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'

/**
 * 密友面板。
 *
 * 读四项：密友列表、收到的申请、可建立关系的好友、互助记录；写操作有
 * 申请 / 接受 / 拒绝 / 解除 / 改称谓 / 领取奖励 / 标记互动已读，
 * 全部走同一套后端接口与前置校验。
 * 关系类型和称谓是固定选项，由后端下发。互动与申请的未读徽章保留到用户主动查看或标为已读后才消除。
 * 顶部与卡片图标取自游戏内密友贴图（gui/texture/friendintimacy 图集切片）。
 */
const accountStore = useAccountStore()
const closeFriendStore = useCloseFriendStore()
const statusStore = useStatusStore()
const toast = useToastStore()

const { currentAccountId, currentAccount } = storeToRefs(accountStore)
const { status } = storeToRefs(statusStore)
const { overview, loading, error, options } = storeToRefs(closeFriendStore)

const accountConnected = computed(() => {
  const id = String(currentAccountId.value || '')
  return !!id
    && String(status.value?.accountId || '') === id
    && !!status.value?.connection?.connected
})
const accountRunning = computed(() => Boolean(currentAccount.value?.running) || accountConnected.value)

const avatarErrors = ref<Set<string>>(new Set())

const friends = computed<CloseFriendDto[]>(() => overview.value?.friends?.friends ?? [])
const applications = computed<CloseFriendApplicationDto[]>(() => overview.value?.applications?.applications ?? [])
const candidates = computed<CloseFriendCandidateDto[]>(() => overview.value?.candidates?.candidates ?? [])
const interactions = computed<CloseFriendInteractionDto[]>(() => overview.value?.interactions?.interactions ?? [])
const unreadApplications = computed(() => overview.value?.applications?.unreadCount ?? 0)
const unreadInteractions = computed(() => Number(overview.value?.interactions?.unread) || 0)
const weeklies = computed(() => overview.value?.weeklies ?? [])

function weeklyFor(gid: string) {
  return weeklies.value.find(item => String(item.gid) === String(gid)) || null
}

/**
 * 亲密度进度：抓包里 intimacy + intimacyNext 恒为 500（100+400、230+270、370+130），
 * 说明 intimacyNext 是「本级还差」，分母必须是两者之和，不能取较大值当分母。
 */
function intimacyTotal(friend: CloseFriendDto) {
  const intimacy = Number(friend.intimacy) || 0
  const next = Number(friend.intimacyNext) || 0
  return next > 0 ? intimacy + next : intimacy
}

function intimacyPercent(friend: CloseFriendDto) {
  const total = intimacyTotal(friend)
  if (total <= 0)
    return 0
  return Math.max(0, Math.min(100, Math.round((friend.intimacy / total) * 100)))
}

function formatNumber(value: number) {
  return Number(value || 0).toLocaleString('zh-CN')
}

function formatTime(seconds: number) {
  if (!seconds)
    return '—'
  const date = new Date(seconds * 1000)
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  const dd = String(date.getDate()).padStart(2, '0')
  const hh = String(date.getHours()).padStart(2, '0')
  const mi = String(date.getMinutes()).padStart(2, '0')
  return `${mm}-${dd} ${hh}:${mi}`
}

function relationLabel(type: number, name: string) {
  if (name)
    return name
  return type > 0 ? `类型 ${type}` : '未知关系'
}

/** 设置过称谓时用称谓替代关系名，与游戏内「兄弟 1 级」一致。 */
function relationText(item: { relationType: number, relationTypeName: string, relationLevel: number, remark?: string }) {
  const base = item.remark || relationLabel(item.relationType, item.relationTypeName)
  return item.relationLevel > 0 ? `${base} ${item.relationLevel} 级` : base
}

/** 只取称谓 / 关系名：列表里等级由亲密度旁的徽章单独显示，不在同一行写两遍。 */
function relationBase(item: { relationType: number, relationTypeName: string, remark?: string }) {
  return item.remark || relationLabel(item.relationType, item.relationTypeName)
}

function canShowAvatar(key: string, url: string) {
  return Boolean(url) && !avatarErrors.value.has(key)
}

function markAvatarError(key: string) {
  avatarErrors.value = new Set([...avatarErrors.value, key])
}

async function load(force = false) {
  const acc = String(currentAccountId.value || '')
  if (!acc)
    return
  avatarErrors.value = new Set()
  // 显式加载目标账号：只有这里（及首次加载）才切换 store 当前展示账号。
  closeFriendStore.setActiveAccount(acc)
  void closeFriendStore.fetchOptions()
  await closeFriendStore.fetchOverview(acc, force)
  if (acc === String(currentAccountId.value || '') && error.value)
    toast.error(error.value)
}

// ============ 未读：只有用户主动查看或点击标记后才消除徽章 ============
const applicationsSectionRef = ref<HTMLElement | null>(null)
const interactionsSectionRef = ref<HTMLElement | null>(null)
const markingUnreadKind = ref<'' | 'applications' | 'interactions'>('')
const highlightUnreadSection = ref<'' | 'applications' | 'interactions'>('')
let highlightTimer: ReturnType<typeof setTimeout> | null = null

function flashUnreadSection(kind: 'applications' | 'interactions') {
  highlightUnreadSection.value = kind
  if (highlightTimer)
    clearTimeout(highlightTimer)
  highlightTimer = setTimeout(() => { highlightUnreadSection.value = '' }, 2400)
}

async function markUnreadApplicationsByUser(showToast = true): Promise<boolean> {
  if (markingUnreadKind.value || !currentAccountId.value)
    return false
  const gids = applications.value.filter(item => item.unread).map(item => String(item.gid))
  if (gids.length === 0) {
    if (showToast)
      toast.info('当前列表没有未读申请')
    return false
  }
  markingUnreadKind.value = 'applications'
  try {
    const ok = await closeFriendStore.markApplicationsViewed(gids)
    if (!ok && showToast)
      toast.warning('标记申请已读失败，请稍后重试')
    else if (ok && showToast)
      toast.success('已将申请标为已读')
    return ok
  }
  finally {
    markingUnreadKind.value = ''
  }
}

async function markUnreadInteractionsByUser(showToast = true): Promise<boolean> {
  if (markingUnreadKind.value || !currentAccountId.value)
    return false
  if (unreadInteractions.value <= 0) {
    if (showToast)
      toast.info('当前没有未读互动记录')
    return false
  }
  markingUnreadKind.value = 'interactions'
  try {
    const ok = await closeFriendStore.markInteractionsViewed(Number(overview.value?.interactions?.page) || 1)
    if (!ok && showToast)
      toast.warning('标记互动已读失败，请稍后重试')
    else if (ok && showToast)
      toast.success('已将互动记录标为已读')
    return ok
  }
  finally {
    markingUnreadKind.value = ''
  }
}

function viewUnreadApplications() {
  applicationsSectionRef.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  flashUnreadSection('applications')
  void markUnreadApplicationsByUser(false).then(ok => {
    if (!ok)
      toast.warning('未能自动标记已读，可点击「全部标为已读」重试')
  })
}

function viewUnreadInteractions() {
  interactionsSectionRef.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  flashUnreadSection('interactions')
  void markUnreadInteractionsByUser(false).then(ok => {
    if (!ok)
      toast.warning('未能自动标记已读，可点击「全部标为已读」重试')
  })
}

// ============ 写操作 ============
const busyGid = ref('')

/** 选项接口不可用时的兜底选项。 */
const FALLBACK_RELATIONS: CloseFriendRelationOptionDto[] = [
  { type: 1, name: '恋人', verified: true, maxCount: 1, minIntimacy: 100 },
  { type: 2, name: '姐妹', verified: true, maxCount: 5, minIntimacy: 100 },
  { type: 3, name: '兄弟', verified: true, maxCount: 5, minIntimacy: 100 },
  { type: 4, name: '农友', verified: true, maxCount: 5, minIntimacy: 100 },
]

const relationOptions = computed(() => (options.value?.relations?.length ? options.value.relations : FALLBACK_RELATIONS))

/**
 * 关系图标取自游戏内密友面板贴图（gui/texture/friendintimacy 图集）。
 * 只有恋人 / 姐妹有独立插画，兄弟 / 农友沿用首字圆形兜底，保证四个选项视觉对齐。
 */
const RELATION_ICONS: Record<number, string> = {
  1: '/friend-assets/relation-lover.png',
  2: '/friend-assets/relation-sister.png',
}

function relationIcon(type: number) {
  return RELATION_ICONS[Number(type)] || ''
}

/** 关系标签四色区分：恋人粉 / 姐妹紫 / 兄弟蓝 / 农友绿，配色取自游戏内贴图色调。 */
function relationTagClass(type: number) {
  switch (Number(type)) {
    case 1:
      return 'bg-danger-soft text-danger'
    case 2:
      return 'bg-accent-soft text-accent'
    case 3:
      return 'bg-info-soft text-info'
    case 4:
      return 'bg-success-soft text-success'
    default:
      return 'bg-surface2 text-ink-3'
  }
}

function remarkOptionsOf(relationType: number) {
  const group = options.value?.remarks?.find(item => Number(item.relationType) === Number(relationType))
  return group?.options ?? []
}

/** 返回空字符串表示成功，否则返回错误信息；弹窗由调用方确认成功后自行关闭。 */
async function runAction(
  gid: string,
  action: () => Promise<void>,
  okText: string,
  onError?: (message: string) => void,
): Promise<string | null> {
  if (busyGid.value)
    return '已有操作正在进行，请稍候'
  busyGid.value = gid
  try {
    await action()
    toast.success(okText)
    return null
  }
  catch (cause: unknown) {
    const message = getApiErrorMessage(cause, '操作失败')
    toast.error(message)
    onError?.(message)
    return message
  }
  finally {
    busyGid.value = ''
  }
}

// ============ 建立关系弹窗 ============
const relationModal = ref({ show: false, gid: '', name: '', type: 3, intimacy: 0, error: '' })
const relationModalRef = ref<HTMLElement | null>(null)

function closeRelationModal(force = false) {
  if (!force && busyGid.value)
    return
  relationModal.value = { ...relationModal.value, show: false, error: '' }
}
const relationModalA11y = useModalA11y(relationModalRef, () => relationModal.value.show, () => closeRelationModal())

const relationCounts = computed(() => {
  const counts: Record<number, number> = {}
  for (const friend of friends.value) {
    const type = Number(friend.relationType) || 0
    counts[type] = (counts[type] || 0) + 1
  }
  return counts
})

function relationOptionState(option: CloseFriendRelationOptionDto) {
  const maxCount = Number(option.maxCount ?? 5)
  const minIntimacy = Number(option.minIntimacy ?? 100)
  const currentCount = relationCounts.value[Number(option.type)] || 0
  const currentIntimacy = Number(relationModal.value.intimacy) || 0
  const reasons: string[] = []
  if (currentCount >= maxCount)
    reasons.push('已达关系人数上限')
  if (currentIntimacy < minIntimacy)
    reasons.push(`需亲密度 ${minIntimacy}（当前 ${currentIntimacy}）`)
  return { maxCount, minIntimacy, currentCount, currentIntimacy, disabled: reasons.length > 0, reason: reasons.join('；') }
}

function relationOptionDisabled(type: number) {
  const option = relationOptions.value.find(item => Number(item.type) === Number(type))
  return !option || relationOptionState(option).disabled
}

function openRelation(gid: string, name: string, intimacy = 0) {
  if (busyGid.value)
    return
  relationModal.value = { show: true, gid, name, type: 3, intimacy: Number(intimacy) || 0, error: '' }
  if (relationOptionDisabled(relationModal.value.type)) {
    const firstAvailable = relationOptions.value.find(item => !relationOptionState(item).disabled)
    if (firstAvailable)
      relationModal.value = { ...relationModal.value, type: firstAvailable.type }
  }
}

function selectRelationType(type: number) {
  if (busyGid.value || relationOptionDisabled(type))
    return
  relationModal.value = { ...relationModal.value, type, error: '' }
}

async function confirmRelation() {
  const { gid, type, show } = relationModal.value
  if (!show || busyGid.value)
    return
  const accountAtStart = String(currentAccountId.value || '')
  const option = relationOptions.value.find(item => Number(item.type) === Number(type))
  if (!option || relationOptionState(option).disabled) {
    relationModal.value = { ...relationModal.value, error: option ? relationOptionState(option).reason : '请选择可建立的关系类型' }
    return
  }
  const name = option.name || `类型 ${type}`
  relationModal.value = { ...relationModal.value, error: '' }
  const failure = await runAction(
    gid,
    () => closeFriendStore.apply(gid, type),
    `已发送「${name}」关系申请`,
    message => {
      if (relationModal.value.show && relationModal.value.gid === gid)
        relationModal.value = { ...relationModal.value, error: message }
    },
  )
  // 只有成功且弹窗仍是本次上下文才关闭；失败保留所选关系并内联显示原因。
  if (!failure && relationModal.value.show && relationModal.value.gid === gid
    && relationModal.value.type === type && currentAccountId.value === accountAtStart)
    closeRelationModal(true)
}

function acceptFriend(gid: string) {
  return runAction(gid, () => closeFriendStore.accept(gid), '已接受密友申请')
}

const rejectTarget = ref<{ gid: string, name: string } | null>(null)
const rejectError = ref('')

function askReject(gid: string, name: string) {
  if (busyGid.value)
    return
  rejectError.value = ''
  rejectTarget.value = { gid, name }
}

async function confirmReject() {
  const target = rejectTarget.value
  if (!target || busyGid.value)
    return
  const accountAtStart = String(currentAccountId.value || '')
  rejectError.value = ''
  const failure = await runAction(
    target.gid,
    () => closeFriendStore.reject(target.gid),
    '已拒绝密友申请',
    message => { rejectError.value = message },
  )
  if (!failure && rejectTarget.value?.gid === target.gid && currentAccountId.value === accountAtStart) {
    rejectTarget.value = null
    rejectError.value = ''
  }
}

const dissolveTarget = ref<{ gid: string, name: string } | null>(null)
const dissolveError = ref('')

function cancelReject() {
  if (busyGid.value)
    return
  rejectTarget.value = null
  rejectError.value = ''
}

function cancelDissolve() {
  if (busyGid.value)
    return
  dissolveTarget.value = null
  dissolveError.value = ''
}

function askDissolve(gid: string, name: string) {
  if (busyGid.value)
    return
  dissolveError.value = ''
  dissolveTarget.value = { gid, name }
}

async function confirmDissolve() {
  const target = dissolveTarget.value
  if (!target || busyGid.value)
    return
  const accountAtStart = String(currentAccountId.value || '')
  dissolveError.value = ''
  const failure = await runAction(
    target.gid,
    () => closeFriendStore.dissolve(target.gid),
    '已解除密友关系',
    message => { dissolveError.value = message },
  )
  if (!failure && dissolveTarget.value?.gid === target.gid && currentAccountId.value === accountAtStart) {
    dissolveTarget.value = null
    dissolveError.value = ''
  }
}

// ============ 改称谓弹窗 ============
const KEEP_REMARK_VALUE = '__keep_current_remark__'
const remarkModal = ref({ show: false, gid: '', name: '', value: '', relationType: 3, currentRemark: '', error: '' })
const remarkModalRef = ref<HTMLElement | null>(null)

function closeRemarkModal(force = false) {
  if (!force && busyGid.value)
    return
  remarkModal.value = { ...remarkModal.value, show: false, error: '' }
}
const remarkModalA11y = useModalA11y(remarkModalRef, () => remarkModal.value.show, () => closeRemarkModal())

const remarkSelectOptions = computed(() => {
  const list = remarkOptionsOf(remarkModal.value.relationType).map(value => ({ label: value, value }))
  if (!remarkModal.value.currentRemark)
    return list
  return [{ label: '保持原称谓（不修改）', value: KEEP_REMARK_VALUE }, ...list]
})

const isCurrentRemarkInOptions = computed(() => remarkOptionsOf(remarkModal.value.relationType).includes(remarkModal.value.currentRemark))

const canSaveRemark = computed(() => {
  const value = String(remarkModal.value.value || '').trim()
  return !!value
    && value !== KEEP_REMARK_VALUE
    && value !== remarkModal.value.currentRemark
    && remarkOptionsOf(remarkModal.value.relationType).includes(value)
})

function openRemark(gid: string, name: string, current: string, relationType: number) {
  if (busyGid.value)
    return
  const allowed = remarkOptionsOf(relationType)
  const currentValue = String(current || '').trim()
  // 原称谓不在预设选项时绝不预填首项覆盖，默认保持原称谓；原值在选项中才默认选中原值。
  const value = allowed.includes(currentValue)
    ? currentValue
    : (currentValue ? KEEP_REMARK_VALUE : '')
  remarkModal.value = { show: true, gid, name, value, relationType, currentRemark: currentValue, error: '' }
}

async function saveRemark() {
  const { gid, relationType, show, value } = remarkModal.value
  if (!show || !gid || busyGid.value)
    return
  if (String(value) === KEEP_REMARK_VALUE || !value) {
    closeRemarkModal(true)
    return
  }
  const remark = String(value || '').trim()
  if (!remarkOptionsOf(relationType).includes(remark)) {
    toast.error('请从服务端下发的称谓选项里选择')
    remarkModal.value = { ...remarkModal.value, error: '请从服务端下发的称谓选项里选择' }
    return
  }
  if (remark === remarkModal.value.currentRemark) {
    closeRemarkModal(true)
    return
  }
  const accountAtStart = String(currentAccountId.value || '')
  remarkModal.value = { ...remarkModal.value, error: '' }
  const failure = await runAction(
    gid,
    () => closeFriendStore.setRemark(gid, remark),
    `称谓已改为「${remark}」`,
    message => {
      if (remarkModal.value.show && remarkModal.value.gid === gid)
        remarkModal.value = { ...remarkModal.value, error: message }
    },
  )
  if (!failure && remarkModal.value.show && remarkModal.value.gid === gid
    && currentAccountId.value === accountAtStart)
    closeRemarkModal(true)
}

// ============ 领取密友奖励（按账号 sessionStorage 持久去重 + 重复领取幂等同步） ============
const claimedKeys = ref<Set<string>>(new Set())
const claimingKey = ref('')

function claimedStorageKey(accountId: string) {
  return `close_friend_claimed_keys:${accountId}`
}

function readPersistedClaimedKeys(accountId: string): Set<string> {
  if (!accountId || typeof sessionStorage === 'undefined')
    return new Set()
  try {
    const raw = sessionStorage.getItem(claimedStorageKey(accountId))
    const parsed = raw ? JSON.parse(raw) : []
    return new Set(Array.isArray(parsed) ? parsed.map(item => String(item || '')).filter(Boolean) : [])
  }
  catch {
    return new Set()
  }
}

function persistClaimedKeys(accountId: string, keys: Set<string>) {
  if (!accountId || typeof sessionStorage === 'undefined')
    return
  try {
    sessionStorage.setItem(claimedStorageKey(accountId), JSON.stringify(Array.from(keys).slice(-300)))
  }
  catch {
    // 隐私模式或容量满时不影响本次会话内的去重。
  }
}

function rememberClaimedKey(accountId: string, key: string) {
  claimedKeys.value = new Set(claimedKeys.value).add(key)
  persistClaimedKeys(accountId, claimedKeys.value)
}

function interactionKey(item: { gid: string, createdAt: number }) {
  return `${item.gid}-${item.createdAt}`
}

function isClaimed(item: { gid: string, createdAt: number }) {
  return claimedKeys.value.has(interactionKey(item))
}

function isAlreadyClaimedError(cause: unknown, message: string) {
  const candidate = cause as any
  const combined = [
    message,
    candidate?.message,
    candidate?.response?.data?.error,
    candidate?.response?.data?.message,
  ].filter(Boolean).join(' ')
  return /已领取|已被领取|已经领取|重复领取|奖励已领|不可重复领|already\s+(?:been\s+)?claimed|already\s+received|duplicate\s+(?:claim|reward)/i.test(combined)
}

async function claimReward(item: { gid: string, createdAt: number, eventType: number }) {
  const key = interactionKey(item)
  if (claimingKey.value || claimedKeys.value.has(key))
    return
  const accountAtStart = String(currentAccountId.value || '')
  claimingKey.value = key
  try {
    await closeFriendStore.claimReward(item.gid, item.eventType || 1)
    rememberClaimedKey(accountAtStart, key)
    toast.success('奖励已领取')
  }
  catch (cause: unknown) {
    const message = getApiErrorMessage(cause, '领取失败')
    if (isAlreadyClaimedError(cause, message)) {
      // 服务端判定此前已领取（如自动领取已发过）：同步本地已领状态并刷新概览，不让用户反复重试。
      rememberClaimedKey(accountAtStart, key)
      toast.info('该奖励此前已领取，已为你同步领取状态')
      await closeFriendStore.fetchOverview(accountAtStart, true)
    }
    else {
      toast.error(message)
    }
  }
  finally {
    claimingKey.value = ''
  }
}

claimedKeys.value = readPersistedClaimedKeys(String(currentAccountId.value || ''))

/** 切账号立即关闭并重置所有弹窗输入与错误，避免把 A 的弹窗内容提交到 B。 */
function closeAllDialogsForAccountSwitch() {
  relationModal.value = { show: false, gid: '', name: '', type: 3, intimacy: 0, error: '' }
  remarkModal.value = { show: false, gid: '', name: '', value: '', relationType: 3, currentRemark: '', error: '' }
  rejectTarget.value = null
  rejectError.value = ''
  dissolveTarget.value = null
  dissolveError.value = ''
  if (highlightTimer)
    clearTimeout(highlightTimer)
  highlightUnreadSection.value = ''
  markingUnreadKind.value = ''
}

watch(currentAccountId, () => {
  closeAllDialogsForAccountSwitch()
  claimedKeys.value = readPersistedClaimedKeys(String(currentAccountId.value || ''))
  void load(false)
})
onMounted(() => load(false))
</script>

<template>
  <div class="space-y-4">
    <!-- 概览条：只放判断用的数字，重复的库存类信息不进这里；粉心徽章取自游戏内贴图 -->
    <div class="flex flex-wrap items-center gap-x-4 gap-y-2 border border-line rounded-lg bg-surface1 px-4 py-2.5 shadow-1">
      <img src="/friend-assets/badge-heart.png" alt="" width="32" height="25" class="shrink-0 drop-shadow-sm">
      <span class="flex items-baseline gap-1.5 text-xs text-ink-3">
        <span class="i-carbon-friendship self-center text-ink-3" />
        <strong class="text-base text-ink">{{ friends.length }}</strong> 密友
      </span>
      <span class="flex items-baseline gap-1.5 border-l border-line pl-4 text-xs text-ink-3" :class="{ 'text-warning ': unreadApplications > 0 }">
        <span class="i-carbon-user-follow self-center" />
        待处理 <strong class="text-base">{{ applications.length }}</strong> 条
        <span v-if="unreadApplications"> · {{ unreadApplications }} 未读</span>
      </span>
      <span v-if="unreadInteractions" class="flex items-baseline gap-1.5 border-l border-line pl-4 text-xs text-warning">
        <span class="i-carbon-email self-center" />
        互助记录 {{ unreadInteractions }} 未读
      </span>
      <span class="flex items-baseline gap-1.5 border-l border-line pl-4 text-xs text-ink-3">
        <span class="i-carbon-user-multiple self-center" />
        可建立 <strong class="text-base text-ink">{{ candidates.length }}</strong> 人
      </span>
      <BaseButton class="ml-auto" variant="secondary" size="sm" :loading="loading" :disabled="!currentAccountId || !accountRunning" @click="load(true)">
        刷新
      </BaseButton>
    </div>

    <!-- 加载 / 未就绪 状态必须独立，不能拿全零数据冒充成功 -->
    <div v-if="!currentAccountId" class="border border-line rounded-lg bg-surface1 px-4 py-10 text-center text-sm text-ink-3">
      <span class="i-carbon-user-avatar mb-2 block text-2xl text-ink-3" />
      请先选择账号，再读取密友数据
    </div>
    <div v-else-if="!accountRunning" class="border border-line rounded-lg bg-surface1 px-4 py-10 text-center text-sm text-ink-3">
      <span class="i-carbon-connection-signal-off mb-2 block text-2xl text-ink-3" />
      账号未运行，启动账号后才能读取密友数据
    </div>
    <div v-else-if="loading && !overview" class="border border-line rounded-lg bg-surface1 px-4 py-10 text-center text-sm text-ink-3">
      <span class="i-svg-spinners-90-ring-with-bg mb-2 block text-2xl text-info" />
      正在向游戏服务端拉取密友数据…
    </div>

    <template v-else>
      <!-- 密友关系 -->
      <section class="border border-line rounded-lg bg-surface1 shadow-1">
        <header class="flex items-center gap-2 border-b border-line px-4 py-3">
          <img src="/friend-assets/icon-relation.png" alt="" width="26" height="26" class="shrink-0 drop-shadow-sm">
          <h3 class="flex-1 text-sm text-ink-2 font-semibold">
            密友关系
          </h3>
          <span class="rounded-full bg-surface2 px-2 py-0.5 text-xs text-ink-3">{{ friends.length }} 人</span>
        </header>

        <p v-if="overview?.friendsError" class="px-4 py-3 text-xs text-danger">
          {{ overview.friendsError }}
        </p>
        <p v-else-if="friends.length === 0" class="px-4 py-6 text-center text-sm text-ink-3">
          还没有建立任何密友关系，可以在下方「可建立关系」里发起申请。
        </p>

        <ul v-else class="divide-y divide-gray-100">
          <li v-for="friend in friends" :key="friend.gid" class="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3">
            <!-- 头像 -->
            <div class="h-10 w-10 shrink-0 overflow-hidden border border-line rounded-full bg-surface2">
              <img
                v-if="canShowAvatar(friend.gid, friend.avatarUrl)"
                :src="friend.avatarUrl"
                alt=""
                class="h-full w-full object-cover"
                loading="lazy"
                @error="markAvatarError(friend.gid)"
              >
              <span v-else class="h-full w-full flex items-center justify-center text-ink-3">
                <span class="i-carbon-user" />
              </span>
            </div>

            <!-- 身份 -->
            <div class="min-w-0">
              <div class="flex items-center gap-1.5">
                <span class="truncate text-sm text-ink font-semibold">{{ friend.name || `GID:${friend.gid}` }}</span>
                <span v-if="friend.level > 0" class="shrink-0 rounded bg-surface2 px-1.5 text-[11px] text-ink-3">Lv.{{ friend.level }}</span>
              </div>
              <div class="text-[11px] text-ink-3">GID {{ friend.gid }}</div>
              <span class="mt-0.5 inline-block rounded-full px-2 py-0.5 text-[11px]" :class="relationTagClass(friend.relationType)">
                {{ relationBase(friend) }}
              </span>
            </div>

            <!-- 亲密度：数字 + 进度条 + 本周额度；粉橘果冻条配色来自游戏内贴图 -->
            <div class="min-w-[9rem] flex-1">
              <div class="flex items-baseline gap-1.5 text-xs text-ink-2">
                <img src="/friend-assets/icon-heart.png" alt="" width="16" height="13" class="self-center">
                <strong class="text-sm text-danger">{{ formatNumber(friend.intimacy) }}</strong>
                <BaseBadge v-if="friend.relationLevel > 0" tone="warning" size="xs">{{ friend.relationLevel }} 级</BaseBadge>
                <span v-if="friend.intimacyNext > 0" class="text-[11px] text-ink-3">本级还差 {{ formatNumber(friend.intimacyNext) }}</span>
              </div>
              <div class="mt-1 h-1.5 overflow-hidden rounded-full bg-danger-soft">
                <div
                  class="relative h-full min-w-[3px] overflow-hidden rounded-full bg-gradient-to-r from-pink-400 to-orange-300 shadow-[0_0_6px_rgba(232,116,154,0.35)] transition-[width]"
                  :style="{ width: `${intimacyPercent(friend)}%` }"
                >
                  <span class="absolute inset-x-0 top-0 h-1/2 rounded-full bg-white/35" />
                </div>
              </div>
              <div
                v-if="weeklyFor(friend.gid)"
                class="mt-1 text-[11px]"
                :class="(weeklyFor(friend.gid)?.remaining ?? 1) <= 0 ? 'text-warning ' : 'text-ink-3'"
              >
                本周剩余 {{ formatNumber(weeklyFor(friend.gid)!.remaining) }} / {{ formatNumber(weeklyFor(friend.gid)!.limit) }}
              </div>
            </div>

            <!-- 四项统计：与游戏「亲密详情」一致 -->
            <div class="grid shrink-0 grid-cols-4 gap-x-3 gap-y-1 text-center">
              <div>
                <div class="text-[11px] text-ink-3">天数</div>
                <div class="text-xs text-ink-2 font-medium">{{ formatNumber(friend.stats.days) }}</div>
              </div>
              <div>
                <div class="text-[11px] text-ink-3">道具</div>
                <div class="text-xs text-ink-2 font-medium">{{ formatNumber(friend.stats.itemInteractions) }}</div>
              </div>
              <div>
                <div class="text-[11px] text-ink-3">摘取</div>
                <div class="text-xs text-ink-2 font-medium">{{ formatNumber(friend.stats.stolenCrops) }}</div>
              </div>
              <div>
                <div class="text-[11px] text-ink-3">打理</div>
                <div class="text-xs text-ink-2 font-medium">{{ formatNumber(friend.stats.farmTended) }}</div>
              </div>
            </div>

            <div class="flex shrink-0 items-center gap-2">
              <BaseButton variant="secondary" size="sm" :disabled="Boolean(busyGid)" @click="openRemark(friend.gid, friend.name, friend.remark, friend.relationType)">
                改称谓
              </BaseButton>
              <BaseButton variant="ghost" size="sm" :loading="busyGid === friend.gid" :disabled="Boolean(busyGid) && busyGid !== friend.gid" @click="askDissolve(friend.gid, friend.name)">
                解除
              </BaseButton>
            </div>
          </li>
        </ul>
      </section>

      <!-- 收到的申请 -->
      <section
        ref="applicationsSectionRef"
        class="border rounded-lg bg-surface1 shadow-1 transition"
        :class="highlightUnreadSection === 'applications' ? 'border-warning ring-2 ring-warning/30' : 'border-line'"
      >
        <header class="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
          <img src="/friend-assets/icon-apply.png" alt="" width="26" height="26" class="shrink-0 drop-shadow-sm">
          <h3 class="flex-1 text-sm text-ink-2 font-semibold">
            收到的密友申请
          </h3>
          <BaseBadge v-if="unreadApplications" tone="warning">{{ unreadApplications }} 未读</BaseBadge>
          <BaseButton
            v-if="unreadApplications"
            variant="secondary"
            size="sm"
            :disabled="markingUnreadKind !== ''"
            @click="viewUnreadApplications"
          >
            查看未读
          </BaseButton>
          <BaseButton
            v-if="unreadApplications"
            variant="ghost"
            size="sm"
            :loading="markingUnreadKind === 'applications'"
            :disabled="markingUnreadKind !== '' && markingUnreadKind !== 'applications'"
            @click="markUnreadApplicationsByUser(true)"
          >
            全部标为已读
          </BaseButton>
          <span class="rounded-full bg-surface2 px-2 py-0.5 text-xs text-ink-3">{{ applications.length }} 条</span>
        </header>

        <p v-if="overview?.applicationsError" class="px-4 py-3 text-xs text-danger">
          {{ overview.applicationsError }}
        </p>
        <p v-else-if="applications.length === 0" class="px-4 py-6 text-center text-sm text-ink-3">
          当前没有待处理的密友申请。
        </p>

        <ul v-else class="divide-y divide-gray-100">
          <li v-for="app in applications" :key="app.gid" class="flex flex-wrap items-center gap-3 px-4 py-3">
            <div class="h-8 w-8 shrink-0 overflow-hidden border border-line rounded-full bg-surface2">
              <img
                v-if="canShowAvatar(`app-${app.gid}`, app.avatarUrl)"
                :src="app.avatarUrl"
                alt=""
                class="h-full w-full object-cover"
                loading="lazy"
                @error="markAvatarError(`app-${app.gid}`)"
              >
              <span v-else class="h-full w-full flex items-center justify-center text-ink-3">
                <span class="i-carbon-user" />
              </span>
            </div>
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-1.5">
                <span class="truncate text-sm text-ink font-medium">{{ app.name || `GID:${app.gid}` }}</span>
                <span v-if="app.level > 0" class="rounded bg-surface2 px-1.5 text-[11px] text-ink-3">Lv.{{ app.level }}</span>
                <span v-if="app.unread" class="h-1.5 w-1.5 rounded-full bg-warning" title="未读" />
              </div>
              <p class="text-xs text-ink-3">
                想成为<em class="not-italic text-danger">{{ relationLabel(app.relationType, app.relationTypeName) }}</em>
                <span class="ml-2 text-[11px] text-ink-3">{{ formatTime(app.createdAt) }}</span>
              </p>
            </div>
            <div class="flex shrink-0 items-center gap-2">
              <BaseButton variant="primary" size="sm" :loading="busyGid === app.gid" :disabled="Boolean(busyGid)" @click="acceptFriend(app.gid)">
                接受
              </BaseButton>
              <BaseButton variant="ghost" size="sm" :disabled="Boolean(busyGid)" @click="askReject(app.gid, app.name)">
                拒绝
              </BaseButton>
            </div>
          </li>
        </ul>
      </section>

      <!-- 可建立关系 -->
      <section class="border border-line rounded-lg bg-surface1 shadow-1">
        <header class="flex items-center gap-2 border-b border-line px-4 py-3">
          <img src="/friend-assets/icon-add.png" alt="" width="26" height="26" class="shrink-0 drop-shadow-sm">
          <h3 class="flex-1 text-sm text-ink-2 font-semibold">
            可建立关系的好友
          </h3>
          <span class="rounded-full bg-surface2 px-2 py-0.5 text-xs text-ink-3">{{ candidates.length }} 人</span>
        </header>

        <p v-if="overview?.candidatesError" class="px-4 py-3 text-xs text-danger">
          {{ overview.candidatesError }}
        </p>
        <p v-else-if="candidates.length === 0" class="px-4 py-6 text-center text-sm text-ink-3">
          当前没有可建立关系的好友。
        </p>

        <ul v-else class="divide-y divide-gray-100">
          <li v-for="cand in candidates" :key="cand.gid" class="flex flex-wrap items-center gap-3 px-4 py-3">
            <div class="h-8 w-8 shrink-0 overflow-hidden border border-line rounded-full bg-surface2">
              <img
                v-if="canShowAvatar(`cand-${cand.gid}`, cand.avatarUrl)"
                :src="cand.avatarUrl"
                alt=""
                class="h-full w-full object-cover"
                loading="lazy"
                @error="markAvatarError(`cand-${cand.gid}`)"
              >
              <span v-else class="h-full w-full flex items-center justify-center text-ink-3">
                <span class="i-carbon-user" />
              </span>
            </div>
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-1.5">
                <span class="truncate text-sm text-ink font-medium">{{ cand.name || `GID:${cand.gid}` }}</span>
                <span v-if="cand.level > 0" class="rounded bg-surface2 px-1.5 text-[11px] text-ink-3">Lv.{{ cand.level }}</span>
              </div>
              <p class="flex items-center gap-1 text-xs text-ink-3">
                <img src="/friend-assets/icon-heart.png" alt="" width="16" height="13">
                亲密度 {{ formatNumber(cand.intimacy) }}
              </p>
            </div>
            <BaseButton variant="secondary" size="sm" :loading="busyGid === cand.gid" :disabled="Boolean(busyGid)" @click="openRelation(cand.gid, cand.name, cand.intimacy)">
              建立关系
            </BaseButton>
          </li>
        </ul>
      </section>

      <!-- 互助记录 -->
      <section
        ref="interactionsSectionRef"
        class="border rounded-lg bg-surface1 shadow-1 transition"
        :class="highlightUnreadSection === 'interactions' ? 'border-warning ring-2 ring-warning/30' : 'border-line'"
      >
        <header class="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
          <img src="/friend-assets/icon-share.png" alt="" width="26" height="26" class="shrink-0 drop-shadow-sm">
          <h3 class="flex-1 text-sm text-ink-2 font-semibold">
            互助记录
          </h3>
          <BaseBadge v-if="unreadInteractions" tone="warning">{{ unreadInteractions }} 未读</BaseBadge>
          <BaseButton
            v-if="unreadInteractions"
            variant="secondary"
            size="sm"
            :disabled="markingUnreadKind !== ''"
            @click="viewUnreadInteractions"
          >
            查看未读
          </BaseButton>
          <BaseButton
            v-if="unreadInteractions"
            variant="ghost"
            size="sm"
            :loading="markingUnreadKind === 'interactions'"
            :disabled="markingUnreadKind !== '' && markingUnreadKind !== 'interactions'"
            @click="markUnreadInteractionsByUser(true)"
          >
            全部标为已读
          </BaseButton>
          <span class="rounded-full bg-surface2 px-2 py-0.5 text-xs text-ink-3">{{ interactions.length }} 条</span>
        </header>

        <p v-if="overview?.interactionsError" class="px-4 py-3 text-xs text-danger">
          {{ overview.interactionsError }}
        </p>
        <p v-else-if="interactions.length === 0" class="px-4 py-6 text-center text-sm text-ink-3">
          还没有互助记录。
        </p>

        <ul v-else class="divide-y divide-gray-100">
          <li v-for="(item, index) in interactions" :key="`${item.gid}-${item.createdAt}-${index}`" class="flex items-center gap-3 px-4 py-2.5">
            <div class="h-7 w-7 shrink-0 overflow-hidden border border-line rounded-full bg-surface2">
              <img
                v-if="canShowAvatar(`inter-${item.gid}-${index}`, item.avatarUrl)"
                :src="item.avatarUrl"
                alt=""
                class="h-full w-full object-cover"
                loading="lazy"
                @error="markAvatarError(`inter-${item.gid}-${index}`)"
              >
              <span v-else class="h-full w-full flex items-center justify-center text-ink-3">
                <span class="i-carbon-user" />
              </span>
            </div>
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-1.5">
                <span class="truncate text-sm text-ink">{{ item.name || `GID:${item.gid}` }}</span>
                <span class="rounded-full px-1.5 text-[11px]" :class="relationTagClass(item.relationType)">{{ relationText(item) }}</span>
              </div>
              <p class="text-xs text-ink-3">
                {{ item.eventLabel || `事件 ${item.eventType}` }}
                <span v-if="item.intimacy > 0" class="text-ink-3"> · 亲密度 {{ formatNumber(item.intimacy) }}</span>
              </p>
            </div>
            <span class="shrink-0 text-[11px] text-ink-3">{{ formatTime(item.createdAt) }}</span>
            <BaseButton
              class="shrink-0"
              :variant="isClaimed(item) ? 'ghost' : 'secondary'"
              size="sm"
              :loading="claimingKey === interactionKey(item)"
              :disabled="isClaimed(item) || (Boolean(claimingKey) && claimingKey !== interactionKey(item))"
              @click="claimReward(item)"
            >
              {{ isClaimed(item) ? '已领取' : '领奖' }}
            </BaseButton>
          </li>
        </ul>
      </section>
    </template>

    <!-- 建立关系：表单类弹窗沿用项目内自建弹层（ConfirmModal 只承载确认文案，不承载输入） -->
    <div
      v-if="relationModal.show"
      ref="relationModalRef"
      role="dialog"
      aria-modal="true"
      aria-label="建立密友关系"
      tabindex="-1"
      class="fixed inset-0 z-50 grid place-items-center bg-[color-mix(in_srgb,var(--text-1)_45%,transparent)] p-4 outline-none backdrop-blur-[2px]"
      @click.self="closeRelationModal()"
      @keydown="relationModalA11y.onKeydown"
    >
      <div class="max-w-md w-full overflow-hidden border border-line rounded-2xl bg-surface1 shadow-2xl">
        <div class="flex items-center gap-2 border-b border-line px-5 py-4">
          <span class="i-carbon-user-multiple text-lg text-info" />
          <h3 class="flex-1 text-base text-ink font-semibold">
            建立密友关系
          </h3>
          <button class="i-carbon-close text-ink-3 transition hover:text-ink-2" type="button" aria-label="关闭" :disabled="Boolean(busyGid)" @click="closeRelationModal()" />
        </div>
        <div class="px-5 py-4 space-y-3">
          <p class="text-sm text-ink-3">
            选择要与 <strong class="text-ink-2">{{ relationModal.name || `GID:${relationModal.gid}` }}</strong> 建立的关系。
            对方当前亲密度：<strong class="text-ink-2">{{ relationModal.intimacy }}</strong>。
          </p>
          <div class="grid grid-cols-2 gap-2">
            <button
              v-for="option in relationOptions"
              :key="option.type"
              type="button"
              :disabled="relationOptionState(option).disabled || Boolean(busyGid)"
              class="border rounded-lg px-3 py-2 text-left transition"
              :class="[
                relationModal.type === option.type && !relationOptionState(option).disabled ? 'border-danger bg-danger-soft ' : 'border-line bg-surface1 hover:border-danger-border ',
                relationOptionState(option).disabled ? 'cursor-not-allowed opacity-60' : '',
              ]"
              @click="selectRelationType(option.type)"
            >
              <span class="flex items-center gap-2">
                <img v-if="relationIcon(option.type)" :src="relationIcon(option.type)" alt="" class="h-9 w-9 shrink-0 object-contain" loading="lazy">
                <span v-else class="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-pink-400 to-orange-300 text-sm text-white">{{ option.name.slice(0, 1) }}</span>
                <span class="min-w-0">
                  <span class="block text-sm text-ink font-medium">{{ option.name }}</span>
                  <span class="block text-[11px] text-ink-3">
                    最多 {{ option.maxCount ?? 5 }} 位 · 需亲密度 {{ option.minIntimacy ?? 100 }}
                  </span>
                  <span v-if="relationOptionState(option).reason" class="mt-0.5 block text-[11px] text-danger">
                    {{ relationOptionState(option).reason }}
                  </span>
                  <span v-else class="mt-0.5 block text-[11px] text-success">已建立 {{ relationOptionState(option).currentCount }} / {{ option.maxCount ?? 5 }} 位，可建立</span>
                </span>
              </span>
            </button>
          </div>
          <p class="text-xs text-ink-3">
            每种关系有对应的亲密度门槛和人数上限，亲密度与人数条件都满足后才能选择对应关系。
          </p>
          <p v-if="relationModal.error" role="alert" class="rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">
            {{ relationModal.error }}
          </p>
        </div>
        <div class="flex justify-end gap-2 border-t border-line px-5 py-3">
          <BaseButton variant="secondary" size="sm" :disabled="Boolean(busyGid)" @click="closeRelationModal()">
            取消
          </BaseButton>
          <BaseButton variant="primary" size="sm" :disabled="relationOptionDisabled(relationModal.type) || Boolean(busyGid)" :loading="Boolean(busyGid)" @click="confirmRelation">
            发送申请
          </BaseButton>
        </div>
      </div>
    </div>

    <!-- 改称谓 -->
    <div
      v-if="remarkModal.show"
      ref="remarkModalRef"
      role="dialog"
      aria-modal="true"
      aria-label="修改称谓"
      tabindex="-1"
      class="fixed inset-0 z-50 grid place-items-center bg-[color-mix(in_srgb,var(--text-1)_45%,transparent)] p-4 outline-none backdrop-blur-[2px]"
      @click.self="closeRemarkModal()"
      @keydown="remarkModalA11y.onKeydown"
    >
      <div class="max-w-md w-full overflow-hidden border border-line rounded-2xl bg-surface1 shadow-2xl">
        <div class="flex items-center gap-2 border-b border-line px-5 py-4">
          <span class="i-carbon-edit text-lg text-danger" />
          <h3 class="flex-1 text-base text-ink font-semibold">
            修改称谓
          </h3>
          <button class="i-carbon-close text-ink-3 transition hover:text-ink-2" type="button" aria-label="关闭" :disabled="Boolean(busyGid)" @click="closeRemarkModal()" />
        </div>
        <div class="px-5 py-4 space-y-3">
          <p class="text-sm text-ink-3">
            称谓需从列表中选择，不能自由填写。当前对象：
            <strong class="text-ink-2">{{ remarkModal.name || `GID:${remarkModal.gid}` }}</strong>
          </p>
          <p v-if="remarkModal.currentRemark" class="text-sm text-ink-2">
            当前称谓：{{ remarkModal.currentRemark }}
            <span v-if="!isCurrentRemarkInOptions" class="text-xs text-ink-3">（不在常用称谓列表中，不选新称谓则保持原称谓）</span>
          </p>
          <BaseSelect
            v-model="remarkModal.value"
            :options="remarkSelectOptions"
            :disabled="remarkSelectOptions.length === 0 || Boolean(busyGid)"
            placeholder="选择一个新称谓（不选则不修改）"
          />
          <p class="text-xs text-ink-3">
            <template v-if="!isCurrentRemarkInOptions">
              保持原称谓不会发起修改；只有主动选择一个新的称谓后才会保存新值。
            </template>
            <template v-else>
              可选称谓：{{ remarkOptionsOf(remarkModal.relationType).join(' / ') }}
            </template>
          </p>
          <p v-if="remarkModal.error" role="alert" class="rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">
            {{ remarkModal.error }}
          </p>
        </div>
        <div class="flex justify-end gap-2 border-t border-line px-5 py-3">
          <BaseButton variant="secondary" size="sm" :disabled="Boolean(busyGid)" @click="closeRemarkModal()">
            取消
          </BaseButton>
          <BaseButton variant="primary" size="sm" :disabled="!canSaveRemark" :loading="Boolean(busyGid)" @click="saveRemark">
            保存
          </BaseButton>
        </div>
      </div>
    </div>

    <ConfirmModal
      :show="Boolean(rejectTarget)"
      title="拒绝密友申请"
      type="danger"
      confirm-text="拒绝"
      :loading="Boolean(rejectTarget) && busyGid === rejectTarget?.gid"
      :message="`确定拒绝 ${rejectTarget?.name || `GID:${rejectTarget?.gid}`} 的密友申请吗？`"
      @confirm="confirmReject"
      @cancel="cancelReject"
    >
      <p v-if="rejectError" role="alert" class="mt-2 rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">
        {{ rejectError }}
      </p>
    </ConfirmModal>

    <ConfirmModal
      :show="Boolean(dissolveTarget)"
      title="解除密友关系"
      type="danger"
      confirm-text="解除"
      :loading="Boolean(dissolveTarget) && busyGid === dissolveTarget?.gid"
      :message="`确定要解除与 ${dissolveTarget?.name || `GID:${dissolveTarget?.gid}`} 的密友关系吗？\n解除后亲密度与互助记录会一并失效，需要重新申请并对方同意才能恢复。`"
      @confirm="confirmDissolve"
      @cancel="cancelDissolve"
    >
      <p v-if="dissolveError" role="alert" class="mt-2 rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">
        {{ dissolveError }}
      </p>
    </ConfirmModal>
  </div>
</template>
