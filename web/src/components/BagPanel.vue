<script setup lang="ts">
import { useIntervalFn } from '@vueuse/core'
import { NButton } from 'naive-ui/es/button'
import { NDropdown } from 'naive-ui/es/dropdown'
import { NInputNumber } from 'naive-ui/es/input-number'
import { storeToRefs } from 'pinia'
import { computed, onMounted, ref, toRaw, watch } from 'vue'
import { getApiErrorMessage } from '@/api'
import ConfirmModal from '@/components/ConfirmModal.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { useAccountStore } from '@/stores/account'
import { useBagStore } from '@/stores/bag'
import { useFarmStore } from '@/stores/farm'
import { useFriendStore } from '@/stores/friend'
import { usePetStore } from '@/stores/pet'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'

const accountStore = useAccountStore()
const bagStore = useBagStore()
const farmStore = useFarmStore()
const friendStore = useFriendStore()
const petStore = usePetStore()
const statusStore = useStatusStore()
const toastStore = useToastStore()

const { currentAccountId, currentAccount } = storeToRefs(accountStore)
const { items, loading: bagLoading, originalItems, bagError } = storeToRefs(bagStore)
const { snapshot: petSnapshot, activeDog, error: petError } = storeToRefs(petStore)
const { status, loading: statusLoading, error: statusError, realtimeConnected } = storeToRefs(statusStore)

const imageErrors = ref<Record<string, boolean>>({})

/**
 * 农场级道具的「投放」弹窗。
 *
 * 小兔子 / 发疯大葱 / 烟花桶这类道具服务端只认 item + target.host_gid，不绑地块；
 * 好友投放接口早就存在（/api/friend/:gid/interaction-items/use-farm），但背包里一直没入口，
 * 只能在好友页逐个好友卡片里去找。这里补上「选好友投放」。
 *
 * 能放自己农场还是只能放好友农场由服务端清单决定（小兔子只写了好友农场，
 * 烟花桶/大葱写了自己农场或好友农场），前端不猜描述文本。
 */
const placement = ref({
  show: false,
  loading: false,
  submitting: false,
  item: null as any,
  selfAvailable: false,
  friendAvailable: false,
  target: 'self' as 'self' | 'friend',
  friendGid: '',
  error: '',
  ready: false,
})
let placementSeq = 0
let confirmSeq = 0

const friendOptions = computed(() => (Array.isArray(friendStore.friends) ? friendStore.friends : [])
  .map((friend: any) => ({
    label: `${String(friend?.name || '好友')}（${String(friend?.gid || '')}）`,
    value: String(friend?.gid || ''),
  }))
  .filter(option => !!option.value))

const placementTitle = computed(() => `投放${placement.value.item?.name || ''}`)
const placementConfirmText = computed(() => {
  if (!placement.value.ready && !placement.value.loading)
    return '重新加载'
  return placement.value.target === 'friend' ? '投放到好友农场' : '投放到我的农场'
})

/** 农场级投放道具：type=23 且没有 interaction_type（地块级道具才有该字段）。 */
function isFarmPlacementItem(item: any) {
  return Number(item?.itemType || 0) === 23 && !String(item?.interactionType || '').trim()
}

const CATEGORY_OPTIONS = [
  { label: '全部', value: 'all' },
  { label: '果实', value: 'fruit' },
  { label: '超变果实', value: 'mutant' },
  { label: '种子', value: 'seed' },
  { label: '道具', value: 'tool' },
] as const

const DOG_FOOD_DURATIONS = new Map<number, number>([
  [90004, 86400],
  [90005, 3 * 86400],
  [90006, 5 * 86400],
])

type CategoryValue = typeof CATEGORY_OPTIONS[number]['value']

const selectedCategory = ref<CategoryValue>('fruit')

const CATEGORY_SHORT_LABELS: Record<string, string> = {
  fruit: '果实',
  mutant: '超变',
  seed: '种子',
  tool: '道具',
}

type ItemActionKey = 'use' | 'sell' | 'view'

// 主操作排在第一位直接显示，其余收进“更多”菜单，底栏宽度不随操作数量变化。
function itemActions(item: any) {
  const actions: Array<{ key: ItemActionKey, label: string, title: string }> = []
  if (canUse(item))
    actions.push({ key: 'use', label: '使用', title: '选择使用数量' })
  if (canSell(item))
    actions.push({ key: 'sell', label: '出售', title: '出售全部' })
  if (canView(item))
    actions.push({ key: 'view', label: '赠送', title: '查看赠送信息' })
  return actions
}

function runItemAction(key: ItemActionKey, item: any) {
  if (key === 'use')
    handleUseClick(item)
  else if (key === 'sell')
    handleSellClick(item)
  else
    handleViewClick(item)
}

function formatItemCount(value: unknown) {
  const count = Number(value)
  return Number.isFinite(count) ? count.toLocaleString('zh-CN') : '0'
}

function useSuccessMessage(item: any, count: number, result: any) {
  const rewards = result?.rewards || []
  return [11, 33].includes(Number(item.itemType)) && rewards.length
    ? `获得：${rewards.map((reward: any) => `${reward.name} ×${formatItemCount(reward.count)}`).join('、')}`
    : `已使用 ${item.name || `物品${item.id}`} x${count}`
}

function getItemCategory(item: any): CategoryValue {
  const itemType = Number(item?.itemType || 0)
  if (itemType === 6)
    return 'fruit'
  if (itemType === 17)
    return 'mutant'
  if (itemType === 5)
    return 'seed'
  return 'tool'
}

const filteredItems = computed(() => {
  if (selectedCategory.value === 'all')
    return items.value
  return items.value.filter((item: any) => getItemCategory(item) === selectedCategory.value)
})

const categoryCounts = computed(() => {
  const counts: Record<CategoryValue, number> = { all: items.value.length, fruit: 0, mutant: 0, seed: 0, tool: 0 }
  for (const item of items.value) {
    const cat = getItemCategory(item)
    counts[cat]++
  }
  return counts
})

const confirmModal = ref({
  show: false,
  title: '',
  message: '',
  type: 'primary' as 'primary' | 'danger',
  loading: false,
  action: '' as 'sell' | 'use' | 'batchSell' | 'batchLock' | 'batchUnlock' | '',
  item: null as any,
  useCount: 1,
  selectedItems: [] as any[],
  error: '',
})

const viewModal = ref({
  show: false,
  item: null as any,
})

function isDogFood(item: any) {
  return DOG_FOOD_DURATIONS.has(Number(item?.id || 0))
}

function isFertilizer(item: any) {
  const interactionType = String(item?.interactionType || '').trim().toLowerCase()
  return interactionType === 'fertilizer' || interactionType === 'fertilizerpro'
}

function dogFoodMaxUseCount(item: any) {
  const inventory = Math.max(0, Math.trunc(Number(item?.count || 0)))
  const duration = DOG_FOOD_DURATIONS.get(Number(item?.id || 0)) || 0
  if (!duration || !petSnapshot.value)
    return inventory
  const currentDuration = Math.max(0, Number(petSnapshot.value.protectDuration || 0))
  const maxDuration = Math.max(currentDuration, Number(petSnapshot.value.maxProtectDuration || 30 * 86400))
  return Math.max(0, Math.min(inventory, Math.floor((maxDuration - currentDuration) / duration)))
}

const maxUseCount = computed(() => {
  const item = confirmModal.value.item
  const count = isDogFood(item) ? dogFoodMaxUseCount(item) : Number(item?.count || 1)
  return Math.max(1, count)
})

function setUseCount(value: unknown) {
  const count = Math.trunc(Number(value) || 1)
  confirmModal.value.useCount = Math.max(1, Math.min(count, maxUseCount.value))
}

type BatchAction = 'sell' | 'lock' | 'unlock'

const batchAction = ref<BatchAction | null>(null)
const batchMode = computed(() => batchAction.value !== null)
const selectedForBatch = ref<Set<string>>(new Set())
const batchSellResult = ref<{ gold: number, goldBean: number } | null>(null)

const selectedBatchCount = computed(() => {
  return selectedForBatch.value.size
})

/** 当前分类里可见的已勾选数量（跨分类勾选时与 selectedBatchCount 不同）。 */
const batchSelectedVisibleCount = computed(() => {
  return filteredItems.value.filter((item: any) => selectedForBatch.value.has(itemKey(item))).length
})

const lockModeAvailable = computed(() => ['fruit', 'mutant', 'seed'].includes(selectedCategory.value))
const sellModeAvailable = computed(() => ['all', 'fruit', 'mutant'].includes(selectedCategory.value))

const batchActionLabel = computed(() => {
  if (batchAction.value === 'sell')
    return '出售'
  if (batchAction.value === 'lock')
    return '锁定'
  return '解锁'
})

const confirmButtonText = computed(() => {
  if (confirmModal.value.action === 'sell' || confirmModal.value.action === 'batchSell')
    return '确认出售'
  if (confirmModal.value.action === 'batchLock')
    return '确认锁定'
  if (confirmModal.value.action === 'batchUnlock')
    return '确认解锁'
  if (confirmModal.value.action === 'use' && isDogFood(confirmModal.value.item))
    return '确认喂食'
  return '确认使用'
})

function mutantTypeLabel(item: any) {
  const names = Array.isArray(item?.mutantTypeNames) ? item.mutantTypeNames.map(String).filter(Boolean) : []
  if (names.length)
    return names.join(' + ')
  const effects = Array.isArray(item?.mutantEffects) ? item.mutantEffects.map((effect: any) => String(effect?.name || '')).filter(Boolean) : []
  if (effects.length)
    return effects.join(' + ')
  const ids = Array.isArray(item?.mutantTypes) ? item.mutantTypes : []
  return ids.join(' + ')
}

function getPriceClass(item: any) {
  const priceId = Number(item?.priceId || 0)
  if (priceId === 1005)
    return 'text-warning '
  if (priceId === 1002)
    return 'text-info '
  return 'text-ink-3'
}

function canSell(item: any) {
  return item?.sellable === true && item?.locked !== true
}

function getSellStatusText(item: any) {
  if (item?.locked === true)
    return '已锁定'
  if (canSell(item))
    return '可出售'
  if (item?.sellStatus === 'conditional')
    return '条件出售'
  return '不可出售'
}

function canBatchSell(item: any) {
  return canSell(item) && Number(item.count || 0) > 0
}

function canUse(item: any) {
  const itemType = Number(item?.itemType || 0)
  return ([11, 33].includes(itemType) || isDogFood(item) || isFertilizer(item) || isFarmPlacementItem(item)) && item?.locked !== true
}

function isLockable(item: any) {
  return [17, 6, 5].includes(Number(item?.itemType || 0))
}

function canLock(item: any) {
  return isLockable(item) && item?.locked !== true
}

function canUnlock(item: any) {
  return isLockable(item) && item?.locked === true
}

// 批量模式下不可选的物品给出原因，避免用户以为“点了没反应”。
function batchIneligibleReason(item: any) {
  if (batchAction.value === 'sell')
    return getSellStatusText(item)
  if (batchAction.value === 'lock')
    return item?.locked === true ? '已锁定' : '不可锁定'
  if (batchAction.value === 'unlock')
    return item?.locked === true ? '不可解锁' : '未锁定'
  return ''
}

function isBatchEligible(item: any) {
  if (batchAction.value === 'sell')
    return canBatchSell(item)
  if (batchAction.value === 'lock')
    return canLock(item)
  if (batchAction.value === 'unlock')
    return canUnlock(item)
  return false
}

function canView(item: any) {
  return item?.viewable === true && !!item?.sourceInfo
}

function handleViewClick(item: any) {
  viewModal.value = { show: true, item }
}

function closeViewModal() {
  viewModal.value.show = false
}

function formatSentAt(value: unknown) {
  const timestamp = Number(value || 0)
  if (timestamp <= 0)
    return '未记录'
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(timestamp * 1000))
}

function viewDescription(item: any) {
  const senderName = String(item?.sourceInfo?.senderName || '好友')
  const description = String(item?.description || '')
  return description ? description.replace('{0}', senderName) : `${senderName}赠送的鹊羽香囊`
}

function sachetMessage(messageTextId: unknown) {
  const id = Number(messageTextId || 0)
  return id > 0 ? `寄语编号 ${id}` : '未记录'
}

function itemKey(item: any) {
  return String(item?.key || item?.groupKey || item?.id || '')
}

function toggleBatchSelection(item: any) {
  if (!isBatchEligible(item))
    return
  const key = itemKey(item)
  if (selectedForBatch.value.has(key))
    selectedForBatch.value.delete(key)
  else
    selectedForBatch.value.add(key)
}

function handleSellClick(item: any) {
  if (batchMode.value) {
    toggleBatchSelection(item)
    return
  }
  confirmSeq++
  const totalPrice = (Number(item.count) || 0) * (Number(item.price) || 0)
  const priceUnit = item.priceUnit || '金'
  const messages = [
    `确定要出售全部${item.name || `物品${item.id}`}吗?`,
    `数量：${item.count || 0}`,
  ]
  if (totalPrice > 0) {
    messages.push(`售出总金币：${totalPrice}${priceUnit}`)
  }
  confirmModal.value = {
    show: true,
    title: '确认出售',
    message: messages.join('\n'),
    type: 'danger',
    loading: false,
    action: 'sell',
    item,
    useCount: 1,
    selectedItems: [],
    error: '',
  }
}

async function handleUseClick(item: any) {
  if (isFarmPlacementItem(item)) {
    await openPlacementModal(item)
    return
  }
  if (isDogFood(item)) {
    const accountId = String(currentAccountId.value || '')
    const hasCurrentSnapshot = petStore.accountId === accountId && !!petSnapshot.value
    const loaded = hasCurrentSnapshot || await petStore.fetchPetInfo(accountId)
    if (!loaded || !petSnapshot.value) {
      toastStore.error(petError.value || '读取宠物看护时间失败')
      return
    }
    if (!activeDog.value) {
      toastStore.warning('请先在宠物页选择一只已获得的宠物上场')
      return
    }
    if (dogFoodMaxUseCount(item) <= 0) {
      toastStore.warning('当前看护时间已接近 30 天上限，无法再使用这份狗粮')
      return
    }
  }
  confirmSeq++
  confirmModal.value = {
    show: true,
    title: `${isDogFood(item) ? '喂食' : '使用'}${item.name || `物品${item.id}`}`,
    message: '',
    type: 'primary',
    loading: false,
    action: 'use',
    item,
    useCount: 1,
    selectedItems: [],
    error: '',
  }
}

function isPlacementContextCurrent(seq: number, item: any, accountId: string) {
  const currentItem = toRaw(placement.value.item)
  return seq === placementSeq
    && placement.value.show
    && (currentItem === toRaw(item) || (currentItem && item && currentItem.id === item.id && Number(currentItem.uid || 0) === Number(item.uid || 0)))
    && accountId === String(currentAccountId.value || '')
}

async function openPlacementModal(item: any) {
  const accountId = String(currentAccountId.value || '')
  if (!accountId)
    return
  const seq = ++placementSeq
  placement.value = {
    show: true,
    loading: true,
    submitting: false,
    item,
    selfAvailable: false,
    friendAvailable: false,
    target: 'self',
    friendGid: '',
    error: '',
    ready: false,
  }
  // 两份清单都读：自己农场清单只含「描述里写了自己农场」的道具，好友清单含全部农场级道具。
  let settled: PromiseSettledResult<any>[] | null = null
  try {
    settled = await Promise.allSettled([
      farmStore.fetchInteractionItems(accountId),
      friendStore.fetchInteractionItems(accountId),
    ])
  }
  catch {
    settled = null
  }
  if (!isPlacementContextCurrent(seq, item, accountId))
    return
  const loadFailed = !settled || settled.some(result => result.status === 'rejected' || result.value === false)
  if (loadFailed) {
    placement.value.loading = false
    placement.value.error = '读取可投放农场失败，请检查网络后点击重试'
    toastStore.error(placement.value.error)
    return
  }

  const itemId = String(item?.id ?? '')
  const available = (list: any[]) => Array.isArray(list) && list.some((entry: any) => (
    String(entry?.itemId || '') === itemId && entry?.targetKind === 'farm' && Number(entry?.count) > 0
  ))
  const selfAvailable = available(farmStore.interactionItems)
  const friendAvailable = available(friendStore.interactionItems)
  if (friendAvailable && !friendStore.friends.length) {
    try {
      await friendStore.fetchFriends(accountId)
    }
    catch {
      // fetchFriends 失败不阻塞已拿到的投放清单
    }
    if (!isPlacementContextCurrent(seq, item, accountId))
      return
  }
  if (!isPlacementContextCurrent(seq, item, accountId))
    return
  placement.value = {
    ...placement.value,
    loading: false,
    error: '',
    ready: true,
    selfAvailable,
    friendAvailable,
    // 只能放好友农场时直接切到好友模式（小兔子就是这样）。
    target: selfAvailable || !friendAvailable ? 'self' : 'friend',
  }
  if (!selfAvailable && !friendAvailable) {
    placement.value.show = false
    toastStore.warning(`${item?.name || `物品${item?.id}`}当前没有可投放的农场`)
  }
}

function closePlacementModal() {
  if (placement.value.loading || placement.value.submitting)
    return
  placementSeq++
  placement.value.show = false
  placement.value.error = ''
  placement.value.ready = false
}

async function confirmPlacement() {
  const { item, target, friendGid } = placement.value
  const accountId = String(currentAccountId.value || '')
  if (!accountId || !item || placement.value.loading || placement.value.submitting)
    return
  if (!placement.value.ready) {
    await openPlacementModal(item)
    return
  }
  if (target === 'friend' && !friendGid) {
    toastStore.warning('请选择要投放的好友')
    return
  }
  const seq = placementSeq
  const itemName = item.name || `物品${item.id}`
  placement.value.submitting = true
  placement.value.error = ''
  try {
    if (target === 'self') {
      const result = await farmStore.useSelfFarmItem(accountId, String(item.id))
      if (seq !== placementSeq || accountId !== String(currentAccountId.value || ''))
        return
      if (!result) {
        const message = farmStore.interactionUseError || `投放${itemName}失败`
        placement.value.error = message
        toastStore.error(message)
        return
      }
      finishPlacement(result)
      return
    }
    const result = await friendStore.useFarmInteractionItem(accountId, friendGid, String(item.id))
    if (seq !== placementSeq || accountId !== String(currentAccountId.value || ''))
      return
    if (!result) {
      const message = friendStore.interactionUseError || `投放${itemName}失败`
      placement.value.error = message
      toastStore.error(message)
      return
    }
    finishPlacement(result)
  }
  catch (e: any) {
    if (seq === placementSeq) {
      const message = getApiErrorMessage(e, `投放${itemName}失败`)
      placement.value.error = message
      toastStore.error(message)
    }
  }
  finally {
    if (seq === placementSeq)
      placement.value.submitting = false
  }
}

/** 业务失败也可能 HTTP 200（successCount=0 + limitReached），不能一律当成功。 */
function finishPlacement(result: any) {
  if (Number(result?.successCount) > 0) {
    toastStore.success(result?.message || '投放成功')
    placement.value.show = false
    void loadBag()
    return
  }
  toastStore.warning(result?.message || '未能投放')
}

async function handleConfirm() {
  const { action, item, selectedItems, useCount } = confirmModal.value
  const accountId = String(currentAccountId.value || '')
  if (!accountId || confirmModal.value.loading)
    return

  const seq = confirmSeq
  const fail = (message: string) => {
    if (seq !== confirmSeq)
      return
    confirmModal.value.error = message
    toastStore.error(message)
  }
  const isCurrentContext = () => seq === confirmSeq && accountId === String(currentAccountId.value || '')

  confirmModal.value.loading = true
  confirmModal.value.error = ''
  try {
    if (action === 'sell' && item) {
      const sellItems = originalItems.value
        .filter((it: any) => itemKey(it) === itemKey(item))
        .map((it: any) => ({ id: it.id, count: it.count, uid: it.uid || 0 }))

      if (sellItems.length === 0) {
        fail('未找到可出售的物品')
        return
      }

      const res = await bagStore.sellItems(accountId, sellItems)
      if (!isCurrentContext())
        return
      if (res?.ok) {
        toastStore.success(`已出售 ${item.name || `物品${item.id}`}`)
        confirmModal.value.show = false
        await loadBag()
      }
      else {
        fail(`出售失败: ${res?.error || '未知错误'}`)
      }
    }
    else if (action === 'batchSell' && selectedItems) {
      const itemsToSell = selectedItems.map((it: any) => ({ id: it.id, count: it.count, uid: it.uid || 0 }))

      if (itemsToSell.length === 0) {
        fail('未找到可出售的物品')
        return
      }

      const res = await bagStore.sellItems(accountId, itemsToSell)
      if (!isCurrentContext())
        return
      if (res?.ok) {
        let totalGold = 0
        let totalGoldBean = 0
        for (const si of selectedItems) {
          const fi = items.value.find((f: any) => itemKey(f) === itemKey(si)) || si
          const price = Number(fi.price) || 0
          const count = Number(si.count) || 0
          const priceId = Number(fi.priceId) || 0
          if (priceId === 1005) {
            totalGoldBean += price * count
          }
          else {
            totalGold += price * count
          }
        }
        batchSellResult.value = { gold: totalGold, goldBean: totalGoldBean }
        toastStore.success(`已批量出售 ${selectedItems.length} 种物品，获得 ${totalGold} 金币, ${totalGoldBean} 金豆豆`)
        selectedForBatch.value.clear()
        batchAction.value = null
        confirmModal.value.show = false
        await loadBag()
      }
      else {
        fail(`批量出售失败: ${res?.error || '未知错误'}`)
      }
    }
    else if ((action === 'batchLock' || action === 'batchUnlock') && selectedItems) {
      const locked = action === 'batchLock'
      const itemUids = selectedItems
        .map((it: any) => Number(it.uid || 0))
        .filter((uid: number) => Number.isSafeInteger(uid) && uid > 0)
      if (itemUids.length === 0) {
        fail('未找到可操作的物品 UID')
        return
      }
      const res = await bagStore.setItemsLocked(accountId, itemUids, locked)
      if (!isCurrentContext())
        return
      if (res?.ok) {
        toastStore.success(`已${locked ? '锁定' : '解锁'} ${Number(res.data?.changed || itemUids.length)} 种物品`)
        selectedForBatch.value.clear()
        batchAction.value = null
        confirmModal.value.show = false
        await loadBag()
      }
      else {
        const rawLockError = String(res?.error || '未知错误')
        const friendlyLockError = /^(?:API|Request) Timeout$|timeout of \d+ms exceeded/i.test(rawLockError) ? '后台自动化任务正在执行，请稍后重试' : rawLockError
        fail(`${locked ? '锁定' : '解锁'}失败: ${friendlyLockError}`)
      }
    }
    else if (action === 'use' && item) {
      const useLimit = isDogFood(item) ? dogFoodMaxUseCount(item) : Number(item.count || 1)
      if (useLimit <= 0) {
        const message = '当前看护时间已接近 30 天上限，无法再使用这份狗粮'
        confirmModal.value.error = message
        toastStore.warning(message)
        return
      }
      const count = Math.max(1, Math.min(Math.trunc(Number(useCount) || 1), useLimit))
      if (isDogFood(item)) {
        const result = await petStore.useDogFood(accountId, Number(item.id), count, Number(item.uid) || 0)
        if (!isCurrentContext())
          return
        if (result) {
          toastStore.success(`已喂食 ${item.name || `狗粮${item.id}`} x${count}，看护时间已增加`)
          confirmModal.value.show = false
          await loadBag()
        }
        else {
          fail(`喂食失败: ${petError.value || '未知错误'}`)
        }
      }
      else {
        const res = await bagStore.useItem(accountId, Number(item.id), count, Number(item.uid) || 0)
        if (!isCurrentContext())
          return
        if (res?.ok) {
          toastStore.success(useSuccessMessage(item, count, res.data))
          confirmModal.value.show = false
          await loadBag()
        }
        else {
          fail(`使用失败: ${res?.error || '未知错误'}`)
        }
      }
    }
    else {
      fail('当前操作已失效，请重新选择物品')
    }
  }
  catch (e: any) {
    if (isCurrentContext())
      fail(`操作失败: ${getApiErrorMessage(e, '未知错误')}`)
  }
  finally {
    if (seq === confirmSeq)
      confirmModal.value.loading = false
  }
}

function handleCancel() {
  if (confirmModal.value.loading)
    return
  confirmSeq++
  confirmModal.value.show = false
  confirmModal.value.error = ''
}

function toggleBatchMode(action: BatchAction) {
  batchAction.value = batchAction.value === action ? null : action
  selectedForBatch.value.clear()
  batchSellResult.value = null
}

const batchEligibleCount = computed(() => filteredItems.value.filter((item: any) => isBatchEligible(item)).length)

function selectAllEligible() {
  for (const item of filteredItems.value) {
    if (isBatchEligible(item)) {
      selectedForBatch.value.add(itemKey(item))
    }
  }
}

function clearBatchSelection() {
  selectedForBatch.value.clear()
}

function handleBatchSellClick() {
  const selectedList = Array.from(selectedForBatch.value)
  if (selectedList.length === 0) {
    toastStore.warning('请先选择要出售的物品')
    return
  }

  const itemsToSell = originalItems.value
    .filter((it: any) => selectedList.includes(itemKey(it)) && Number(it.count || 0) > 0)

  if (itemsToSell.length === 0) {
    toastStore.warning('选中的物品当前不可出售')
    return
  }

  let totalGold = 0
  let totalGoldBean = 0
  for (const it of itemsToSell) {
    const item = items.value.find((f: any) => itemKey(f) === itemKey(it)) || it
    const price = Number(item.price) || 0
    const count = Number(it.count) || 0
    const priceId = Number(item.priceId) || 0
    if (priceId === 1005) {
      totalGoldBean += price * count
    }
    else {
      totalGold += price * count
    }
  }

  const messages = [
    `确定要批量出售选中的 ${itemsToSell.length} 种物品吗?`,
  ]
  if (batchSelectedVisibleCount.value < selectedBatchCount.value) {
    messages.push(`包含跨分类已勾选物品（当前分类外另有 ${Math.max(0, selectedBatchCount.value - batchSelectedVisibleCount.value)} 项）`)
  }
  if (totalGold > 0) {
    messages.push(`金币：${totalGold}`)
  }
  if (totalGoldBean > 0) {
    messages.push(`金豆豆：${totalGoldBean}`)
  }

  confirmSeq++
  confirmModal.value = {
    show: true,
    title: '批量出售',
    message: messages.join('\n'),
    type: 'danger',
    loading: false,
    action: 'batchSell',
    item: null,
    useCount: 1,
    selectedItems: itemsToSell,
    error: '',
  }
}

function handleBatchLockClick(locked: boolean) {
  const selectedList = Array.from(selectedForBatch.value)
  if (selectedList.length === 0) {
    toastStore.warning(`请先选择要${locked ? '锁定' : '解锁'}的物品`)
    return
  }
  // 跨分类保留勾选：从全量背包中筛选合法目标，已改变状态的项自动排除并在弹窗说明。
  const selectedItems = items.value.filter((item: any) => (
    selectedList.includes(itemKey(item)) && (locked ? canLock(item) : canUnlock(item))
  ))
  if (selectedItems.length === 0) {
    toastStore.warning(`选中的物品当前均不可${locked ? '锁定' : '解锁'}`)
    return
  }
  const skipped = selectedList.length - selectedItems.length
  const messages = [`确定要${locked ? '锁定' : '解锁'}选中的 ${selectedItems.length} 种物品吗?`]
  if (batchSelectedVisibleCount.value < selectedBatchCount.value)
    messages.push(`包含跨分类勾选（当前分类可见 ${batchSelectedVisibleCount.value} 项）`)
  if (skipped > 0)
    messages.push(`另有 ${skipped} 项当前状态不可${locked ? '锁定' : '解锁'}，已自动排除`)

  confirmSeq++
  confirmModal.value = {
    show: true,
    title: `批量${locked ? '锁定' : '解锁'}`,
    message: messages.join('\n'),
    type: 'primary',
    loading: false,
    action: locked ? 'batchLock' : 'batchUnlock',
    item: null,
    useCount: 1,
    selectedItems,
    error: '',
  }
}

function handleBatchActionClick() {
  if (batchAction.value === 'sell')
    handleBatchSellClick()
  else if (batchAction.value === 'lock')
    handleBatchLockClick(true)
  else if (batchAction.value === 'unlock')
    handleBatchLockClick(false)
}

async function loadBag() {
  if (!currentAccountId.value)
    return

  const acc = currentAccount.value
  if (!acc)
    return

  if (!realtimeConnected.value)
    await statusStore.fetchStatus(currentAccountId.value)

  if (acc.running && status.value?.connection?.connected) {
    await bagStore.fetchBag(currentAccountId.value)
  }

  imageErrors.value = {}
}

async function retryBag() {
  if (!currentAccountId.value)
    return
  await bagStore.fetchBag(String(currentAccountId.value))
  imageErrors.value = {}
}

onMounted(() => {
  loadBag()
})

function resetOpenModals() {
  confirmSeq++
  placementSeq++
  confirmModal.value = {
    show: false,
    title: '',
    message: '',
    type: 'primary',
    loading: false,
    action: '',
    item: null,
    useCount: 1,
    selectedItems: [],
    error: '',
  }
  placement.value = {
    show: false,
    loading: false,
    submitting: false,
    item: null,
    selfAvailable: false,
    friendAvailable: false,
    target: 'self',
    friendGid: '',
    error: '',
    ready: false,
  }
  viewModal.value = { show: false, item: null }
}

watch(currentAccountId, (next, prev) => {
  if (String(next || '') === String(prev || ''))
    return
  const hadOpenModal = confirmModal.value.show || placement.value.show || viewModal.value.show
  resetOpenModals()
  batchAction.value = null
  selectedForBatch.value.clear()
  batchSellResult.value = null
  if (hadOpenModal)
    toastStore.warning('已切换账号，原弹窗已关闭，请勿重复提交')
  loadBag()
})

// 切换分类不再清空 batchMode 和已勾选集合：批量接口按物品/UID 提交，支持跨分类汇总执行。

useIntervalFn(loadBag, 60000)
</script>

<template>
  <div class="personal-panel">
    <div class="flex shrink-0 items-center justify-between gap-3">
      <h2 class="flex items-center gap-2 text-lg font-bold">
        <span class="i-carbon-box" /> 背包
      </h2>
      <div class="flex items-center gap-2">
        <div v-if="items.length" class="text-sm text-ink-3">
          共 {{ items.length }} 种物品
        </div>
        <NButton
          circle
          quaternary
          size="small"
          title="刷新背包"
          :loading="bagLoading"
          :disabled="!currentAccountId || !status?.connection?.connected"
          @click="retryBag"
        >
          <template #icon>
            <span class="i-carbon-renew" />
          </template>
        </NButton>
      </div>
    </div>

    <div v-if="items.length === 0 && (bagLoading || statusLoading)" class="flex justify-center py-12">
      <span class="i-carbon-circle-dash animate-spin text-4xl" />
    </div>

    <div v-else-if="!currentAccountId" class="farm-card rounded-xl p-8 text-center text-ink-3">
      请选择账号后查看背包
    </div>

    <div v-else-if="statusError" class="rounded-xl bg-danger-soft p-8 text-center text-danger" style="border: 2px solid rgba(239, 68, 68, 0.2)">
      <div class="mb-2 text-lg font-bold">
        获取数据失败
      </div>
      <div class="text-sm">
        {{ statusError }}
      </div>
    </div>

    <EmptyState v-else-if="!status?.connection?.connected" title="账号未运行" description="启动账号后读取背包物品" icon="i-carbon-connection-signal-off" />

    <div v-else class="personal-panel__card bag-panel-card farm-card rounded-2xl">
      <div v-if="bagError && items.length" class="bag-error-banner" role="alert">
        <span class="bag-error-banner__text">背包刷新失败（显示上次结果）：{{ bagError }}</span>
        <NButton size="tiny" secondary :loading="bagLoading" @click="retryBag">
          重试
        </NButton>
      </div>

      <div class="bag-toolbar panel-sticky shrink-0">
          <div class="bag-categories custom-scrollbar" role="group" aria-label="背包分类">
            <NButton
              v-for="cat in CATEGORY_OPTIONS"
              :key="cat.value"
              :type="selectedCategory === cat.value ? 'primary' : 'default'"
              :secondary="selectedCategory !== cat.value"
              size="small"
              @click="selectedCategory = cat.value"
            >
              <span v-if="cat.value === 'fruit'" class="i-carbon-apple mr-1.5" />
              <span v-else-if="cat.value === 'mutant'" class="i-carbon-flash mr-1.5" />
              <span v-else-if="cat.value === 'seed'" class="i-carbon-tree mr-1.5" />
              <span v-else-if="cat.value === 'tool'" class="i-carbon-tool-box mr-1.5" />
              <span v-else class="i-carbon-list-boxes mr-1.5" />
              {{ cat.label }}
              <span class="ml-1 text-xs opacity-70">({{ categoryCounts[cat.value] || 0 }})</span>
            </NButton>
          </div>
          <div v-if="batchMode || sellModeAvailable || lockModeAvailable" class="bag-actions flex flex-wrap items-center gap-2">
            <NButton
              v-if="sellModeAvailable"
              :type="batchAction === 'sell' ? 'warning' : 'default'"
              :secondary="batchAction !== 'sell'"
              size="small"
              @click="toggleBatchMode('sell')"
            >
              <span v-if="batchAction === 'sell'" class="i-carbon-close mr-1" />
              <span v-else class="i-carbon-shopping-cart-arrow-down mr-1" />
              {{ batchAction === 'sell' ? '取消出售' : '批量出售' }}
            </NButton>
            <NButton
              v-if="lockModeAvailable"
              :type="batchAction === 'lock' ? 'primary' : 'default'"
              :secondary="batchAction !== 'lock'"
              size="small"
              @click="toggleBatchMode('lock')"
            >
              <span v-if="batchAction === 'lock'" class="i-carbon-close mr-1" />
              <span v-else class="i-carbon-locked mr-1" />
              {{ batchAction === 'lock' ? '取消锁定' : '批量锁定' }}
            </NButton>
            <NButton
              v-if="lockModeAvailable"
              :type="batchAction === 'unlock' ? 'primary' : 'default'"
              :secondary="batchAction !== 'unlock'"
              size="small"
              @click="toggleBatchMode('unlock')"
            >
              <span v-if="batchAction === 'unlock'" class="i-carbon-close mr-1" />
              <span v-else class="i-carbon-unlocked mr-1" />
              {{ batchAction === 'unlock' ? '取消解锁' : '批量解锁' }}
            </NButton>
            <template v-if="batchMode">
              <span class="bag-batch-hint" role="status">
                <template v-if="selectedBatchCount">跨分类已选 <b>{{ selectedBatchCount }}</b> 件（当前分类可见 {{ batchSelectedVisibleCount }} 件）</template>
                <template v-else-if="batchEligibleCount">当前分类可选 {{ batchEligibleCount }} 件，暂未勾选</template>
                <template v-else>当前分类没有可{{ batchActionLabel }}的物品</template>
              </span>
              <NButton type="primary" secondary size="small" :disabled="!batchEligibleCount" @click="selectAllEligible">
                <span class="i-carbon-checkmark-outline mr-1" />
                全选可{{ batchActionLabel }}项
              </NButton>
              <NButton v-if="selectedBatchCount" quaternary size="small" @click="clearBatchSelection">
                清空已选
              </NButton>
              <NButton
                :type="batchAction === 'sell' ? 'error' : 'primary'"
                size="small"
                :disabled="selectedBatchCount === 0"
                @click="handleBatchActionClick"
              >
                <span v-if="batchAction === 'sell'" class="i-carbon-shopping-cart-arrow-down mr-1" />
                <span v-else-if="batchAction === 'lock'" class="i-carbon-locked mr-1" />
                <span v-else class="i-carbon-unlocked mr-1" />
                {{ batchActionLabel }} ({{ selectedBatchCount }})
              </NButton>
            </template>
          </div>
        </div>

        <div :key="selectedCategory" class="personal-panel__scroll custom-scrollbar" role="region" aria-label="背包物品列表" tabindex="0">
          <EmptyState v-if="bagError && items.length === 0" bare tone="error" :title="`背包加载失败：${bagError}`" icon="i-carbon-warning-alt">
            <NButton size="small" secondary :loading="bagLoading" @click="retryBag">
              重试
            </NButton>
          </EmptyState>
          <EmptyState v-else-if="!filteredItems.length && !bagError" bare title="这个分类暂无物品" icon="i-carbon-box" />
          <div v-else-if="!filteredItems.length" class="py-8 text-center text-sm text-ink-3">
            当前分类暂无可见物品（背包刷新失败，可点击上方「重试」重新加载）
          </div>
          <div v-else class="bag-grid">
            <article
              v-for="item in filteredItems"
              :key="itemKey(item)"
              class="bag-item farm-card"
              :class="batchMode ? { 'bag-item--selectable': isBatchEligible(item), 'bag-item--selected': selectedForBatch.has(itemKey(item)), 'bag-item--disabled': !isBatchEligible(item), } : null"
              :role="batchMode && isBatchEligible(item) ? 'checkbox' : undefined"
              :aria-checked="batchMode && isBatchEligible(item) ? selectedForBatch.has(itemKey(item)) : undefined"
              @click="batchMode && toggleBatchSelection(item)"
            >
              <!-- 右上角只在批量模式下出现：可选项显示复选框，不可选项写明原因 -->
              <template v-if="batchMode">
                <span
                  v-if="isBatchEligible(item)"
                  class="bag-check bag-item__cue"
                  :class="{ 'is-checked': selectedForBatch.has(itemKey(item)) }"
                  aria-hidden="true"
                >
                  <span v-if="selectedForBatch.has(itemKey(item))" class="i-carbon-checkmark" />
                </span>
                <span v-else class="bag-ineligible bag-item__cue">{{ batchIneligibleReason(item) }}</span>
              </template>

              <!-- 数量以角标形式贴在图标右下角，与游戏背包的习惯一致 -->
              <div class="bag-item__thumb thumb-wrap" :data-fallback="(item.name || '物').slice(0, 1)">
                <img
                  v-if="item.image && !imageErrors[itemKey(item)]"
                  :src="item.image"
                  :alt="item.name"
                  loading="lazy"
                  @error="imageErrors[itemKey(item)] = true"
                >
                <span v-else class="bag-item__fallback">{{ (item.name || '物').slice(0, 1) }}</span>
                <span v-if="item.locked" class="bag-item__lock" title="已锁定"><span class="i-carbon-locked" /></span>
              </div>

              <strong class="bag-item__name" :title="item.name">{{ item.name || `物品${item.id}` }}</strong>

              <div class="bag-item__meta">
                <span class="bag-type" :class="`bag-type--${getItemCategory(item)}`">{{ CATEGORY_SHORT_LABELS[getItemCategory(item)] }}</span>
                <span v-if="item.level > 0">Lv{{ item.level }}</span>
                <span v-if="item.price > 0" :class="getPriceClass(item)" title="单价">{{ item.price }}{{ item.priceUnit || '金' }}</span>
                <span
                  v-if="item.sellStatus || item.locked"
                  :class="{ 'is-sellable': canSell(item), 'is-locked': item.locked }"
                  :title="item.sellCondition || ''"
                >{{ getSellStatusText(item) }}</span>
              </div>
              <div v-if="mutantTypeLabel(item)" class="bag-item__line" :title="`变异类型：${mutantTypeLabel(item)}`">
                变异 · {{ mutantTypeLabel(item) }}
              </div>
              <div class="bag-item__ids">
                #{{ item.id }}<template v-if="item.uid">
                  · UID {{ item.uid }}
                </template>
              </div>

              <!-- 每张卡都有底栏：左侧数量，右侧操作。卡片结构一致，因此等高；数量不再压在图标上。 -->
              <footer class="bag-item__foot">
                <span class="bag-item__qty" :class="{ 'is-hours': !!item.hoursText }" :title="item.hoursText ? `剩余 ${item.hoursText}` : `数量 ${formatItemCount(item.count)}`">
                  <template v-if="item.hoursText">{{ item.hoursText }}</template>
                  <template v-else><small>×</small>{{ formatItemCount(item.count) }}</template>
                </span>
                <span v-if="!batchMode && itemActions(item).length" class="bag-item__ops" @click.stop>
                  <NButton
                    size="tiny"
                    :type="itemActions(item)[0]!.key === 'use' ? 'primary' : 'default'"
                    secondary
                    :title="itemActions(item)[0]!.title"
                    @click="runItemAction(itemActions(item)[0]!.key, item)"
                  >
                    {{ itemActions(item)[0]!.label }}
                  </NButton>
                  <NDropdown
                    v-if="itemActions(item).length > 1"
                    trigger="click"
                    placement="bottom-end"
                    :options="itemActions(item).slice(1).map(action => ({ key: action.key, label: action.label }))"
                    @select="(key: ItemActionKey) => runItemAction(key, item)"
                  >
                    <NButton size="tiny" quaternary circle title="更多操作" aria-label="更多操作">
                      <template #icon>
                        <span class="i-carbon-overflow-menu-horizontal" />
                      </template>
                    </NButton>
                  </NDropdown>
                </span>
              </footer>
            </article>
          </div>
        </div>
    </div>

    <ConfirmModal
      :show="confirmModal.show"
      :title="confirmModal.title"
      :message="confirmModal.message"
      :type="confirmModal.type"
      :loading="confirmModal.loading"
      :confirm-text="confirmButtonText"
      @confirm="handleConfirm"
      @cancel="handleCancel"
    >
      <p v-if="confirmModal.error" class="confirm-inline-error" role="alert">
        {{ confirmModal.error }}
      </p>
      <div v-if="confirmModal.action === 'use' && confirmModal.item" class="use-quantity-hint">
        <template v-if="isDogFood(confirmModal.item)">
          <span>受 30 天上限影响，本次最多可喂食</span>
          <strong>{{ maxUseCount }}</strong>
          <span>个</span>
        </template>
        <template v-else>
          <span>当前拥有</span>
          <strong>{{ maxUseCount }}</strong>
          <span>个，请选择本次使用数量</span>
        </template>
      </div>
      <div v-if="confirmModal.action === 'use' && confirmModal.item" class="use-quantity">
        <span>使用数量</span>
        <div class="use-stepper">
          <NInputNumber
            :value="confirmModal.useCount"
            :min="1"
            :max="maxUseCount"
            :disabled="confirmModal.loading"
            @update:value="value => setUseCount(value ?? 1)"
          />
          <NButton size="small" :disabled="confirmModal.loading || confirmModal.useCount >= maxUseCount" @click="setUseCount(maxUseCount)">
            全部
          </NButton>
        </div>
      </div>
    </ConfirmModal>

    <ConfirmModal
      :show="placement.show"
      :title="placementTitle"
      message=""
      :loading="placement.loading || placement.submitting"
      :confirm-text="placementConfirmText"
      @confirm="confirmPlacement"
      @cancel="closePlacementModal"
    >
      <div class="placement-picker">
        <p v-if="placement.loading" class="placement-picker__hint">
          正在确认可投放的农场…
        </p>
        <template v-else-if="!placement.ready">
          <p v-if="placement.error" class="confirm-inline-error" role="alert">
            {{ placement.error }}
          </p>
          <p class="placement-picker__hint">
            尚未确认可投放农场，点击「重新加载」重试，不会盲目投放。
          </p>
        </template>
        <template v-else>
          <p v-if="placement.error" class="confirm-inline-error" role="alert">
            {{ placement.error }}
          </p>
          <p class="placement-picker__hint">
            {{ placement.item?.name }} 每次投放 1 个；同一农场同类道具同时在场上限 1 个。
          </p>
          <label v-if="placement.selfAvailable" class="placement-option">
            <input v-model="placement.target" type="radio" value="self">
            投放到我的农场
          </label>
          <label v-if="placement.friendAvailable" class="placement-option">
            <input v-model="placement.target" type="radio" value="friend">
            投放到好友农场
          </label>
          <BaseSelect
            v-if="placement.target === 'friend'"
            v-model="placement.friendGid"
            :options="friendOptions"
            filterable
            placeholder="选择要投放的好友"
          />
          <p v-if="placement.target === 'friend' && !friendOptions.length" class="placement-picker__hint">
            好友列表为空，请先在「好友」页刷新好友列表。
          </p>
        </template>
      </div>
    </ConfirmModal>

    <ConfirmModal
      :show="viewModal.show"
      title="香囊寄语"
      :message="viewDescription(viewModal.item)"
      confirm-text="关闭"
      is-alert
      @confirm="closeViewModal"
      @cancel="closeViewModal"
    >
      <div v-if="viewModal.item?.sourceInfo" class="sachet-detail">
        <div class="sachet-detail__row">
          <span>赠送人</span>
          <strong>{{ viewModal.item.sourceInfo.senderName || '未知好友' }}</strong>
        </div>
        <div class="sachet-detail__row">
          <span>赠送时间</span>
          <strong>{{ formatSentAt(viewModal.item.sourceInfo.sentAt) }}</strong>
        </div>
        <div class="sachet-detail__message">
          <span>好友寄语</span>
          <strong>{{ sachetMessage(viewModal.item.sourceInfo.messageTextId) }}</strong>
        </div>
      </div>
    </ConfirmModal>
  </div>
</template>

<style scoped>
.bag-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(168px, 1fr));
  grid-auto-rows: 1fr;
  gap: 14px;
}

/* 物品卡片：图标 + 数量角标为视觉焦点，其余信息依次减弱。 */
.bag-item {
  position: relative;
  display: flex;
  min-width: 0;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 16px 12px 12px !important;
  text-align: center;
  transition:
    background-color 0.15s ease,
    opacity 0.15s ease;
}

.bag-item__cue {
  position: absolute;
  top: 8px;
  right: 8px;
}

.bag-item__thumb {
  position: relative;
  width: 72px;
  height: 72px;
  display: grid;
  margin-bottom: 8px;
  place-items: center;
  border-radius: 18px;
  background: var(--ui-surface-soft);
}

.bag-item__thumb img {
  max-width: 56px;
  max-height: 56px;
  object-fit: contain;
}

.bag-item__fallback {
  color: var(--ui-subtle);
  font-size: 24px;
  font-weight: var(--fw-700);
}

.bag-item__foot {
  display: flex;
  width: 100%;
  min-height: 34px;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: auto;
  padding-top: 10px;
  border-top: 1px dashed var(--ui-border);
}

.bag-item__qty {
  min-width: 0;
  overflow: hidden;
  color: var(--ui-ink);
  font-size: 16px;
  font-weight: var(--fw-700);
  line-height: 1.2;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.bag-item__qty small {
  margin-right: 1px;
  color: var(--ui-muted);
  font-size: 12px;
  font-weight: var(--fw-600);
}

.bag-item__qty.is-hours {
  color: var(--ui-blue);
  font-size: 14px;
}

.bag-item__ops {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 2px;
}

.bag-item__lock {
  position: absolute;
  top: -6px;
  left: -6px;
  width: 22px;
  height: 22px;
  display: grid;
  place-items: center;
  border-radius: 999px;
  color: #fff;
  background: var(--ui-warning-fill);
  box-shadow: 0 0 0 2px var(--ui-surface-strong);
  font-size: 12px;
}

.bag-item__name {
  width: 100%;
  overflow: hidden;
  color: var(--ui-ink);
  font-size: 14px;
  font-weight: var(--fw-650);
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bag-item__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 4px 8px;
  color: var(--ui-muted);
  font-size: 11px;
  line-height: 18px;
}

.bag-item__meta .is-sellable {
  color: var(--ui-primary);
}

.bag-item__meta .is-locked {
  color: var(--ui-warning);
  font-weight: var(--fw-600);
}

.bag-type {
  padding: 0 6px;
  border-radius: 5px;
  font-weight: var(--fw-600);
}

.bag-type--fruit {
  color: var(--ui-danger);
  background: var(--ui-danger-soft);
}

.bag-type--mutant {
  color: var(--ui-warning);
  background: var(--ui-warning-soft);
}

.bag-type--seed {
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}

.bag-type--tool {
  color: var(--ui-blue);
  background: var(--ui-blue-soft);
}

.bag-item__line {
  max-width: 100%;
  overflow: hidden;
  color: var(--ui-muted);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bag-item__ids {
  color: var(--ui-subtle);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}

/* 触屏上分类条横向滑动即可，隐藏滚动条。 */
@media (hover: none) {
  .bag-categories {
    scrollbar-width: none;
  }

  .bag-categories::-webkit-scrollbar {
    display: none;
  }
}

@media (max-width: 520px) {
  .bag-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }

  .bag-item__qty {
    font-size: 15px;
  }
}

.bag-panel-card {
  --bag-panel-pad: 16px;
  padding: var(--bag-panel-pad);
}

@media (min-width: 640px) {
  .bag-panel-card {
    --bag-panel-pad: 20px;
  }
}

.bag-toolbar {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: calc(-1 * var(--bag-panel-pad)) calc(-1 * var(--bag-panel-pad)) 14px;
  padding: 12px var(--bag-panel-pad);
  border-radius: var(--ui-radius-card) var(--ui-radius-card) 0 0;
  background: var(--ui-table-head);
  box-shadow: 0 1px 0 var(--ui-border);
}

.bag-batch-hint {
  color: var(--ui-muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.bag-batch-hint b {
  color: var(--ui-ink);
}

.bag-error-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 12px;
  margin-bottom: 12px;
  padding: 8px 12px;
  border: 1px solid color-mix(in srgb, var(--ui-warning) 40%, transparent);
  border-radius: 10px;
  color: var(--ui-ink);
  background: var(--ui-warning-soft);
  font-size: 12px;
}

.bag-error-banner__text {
  min-width: 0;
  flex: 1 1 200px;
}

.confirm-inline-error {
  margin: 10px 0 0;
  padding: 8px 10px;
  border-radius: 8px;
  color: var(--ui-danger);
  background: var(--ui-danger-soft);
  font-size: 12px;
  line-height: 1.5;
}

/* 批量选择：选中用 outline，避免被卡片的全局阴影覆盖。 */
.bag-item--selectable {
  cursor: pointer;
}

.bag-item--selectable:hover {
  outline: 1px solid color-mix(in srgb, var(--ui-primary) 45%, transparent);
}

.bag-item--selected,
.bag-item--selected:hover {
  outline: 2px solid var(--ui-primary);
  outline-offset: -1px;
  background: color-mix(in srgb, var(--ui-primary-soft) 70%, var(--ui-surface)) !important;
}

.bag-item--disabled {
  cursor: not-allowed;
  opacity: 0.5;
}

.bag-check {
  width: 20px;
  height: 20px;
  display: grid;
  margin: 2px;
  place-items: center;
  border: 1.5px solid var(--ui-border-strong);
  border-radius: 6px;
  color: #fff;
  background: var(--ui-surface-strong);
  font-size: 13px;
  transition:
    background-color 0.15s ease,
    border-color 0.15s ease;
}

.bag-check.is-checked {
  border-color: var(--ui-primary);
  background: var(--ui-primary-fill);
}

.bag-ineligible {
  margin: 2px;
  padding: 1px 7px;
  border-radius: 999px;
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
  font-size: 11px;
  line-height: 18px;
}

.bag-categories {
  min-width: 0;
  display: flex;
  gap: 8px;
  overflow-x: auto;
  overscroll-behavior-x: contain;
}

.bag-categories :deep(.n-button) {
  flex: none;
}

@media (max-width: 520px) {
  .bag-actions :deep(.n-button) {
    padding-inline: 6px;
  }
}

.thumb-wrap.fallback img {
  display: none;
}

.thumb-wrap.fallback::after {
  content: attr(data-fallback);
  font-size: 1.5rem;
  font-weight: var(--fw-700);
  color: #9ca3af;
  text-transform: uppercase;
}

.use-quantity {
  margin: 1rem 0 1.5rem;
  padding: 14px;
  border: 1px solid var(--n-border-color);
  border-radius: 8px;
  background: var(--n-color);
}

.use-quantity-hint {
  display: flex;
  align-items: baseline;
  justify-content: center;
  gap: 4px;
  margin: 0.9rem 0 0;
  color: var(--n-text-color-2);
  font-size: 13px;
  line-height: 1.5;
  text-align: center;
}

.use-quantity-hint strong {
  color: var(--theme-primary, #438d63);
  font-size: 18px;
  line-height: 1;
}

.use-quantity > span {
  display: block;
  margin-bottom: 8px;
  font-size: 12px;
  font-weight: var(--fw-700);
}

.use-stepper {
  display: grid;
  grid-template-columns: minmax(120px, 1fr) auto;
  gap: 8px;
  align-items: center;
}

.sachet-detail {
  display: grid;
  gap: 10px;
  margin: 0.75rem 0 1.25rem;
}

.sachet-detail__row {
  display: grid;
  grid-template-columns: 76px minmax(0, 1fr);
  align-items: baseline;
  gap: 12px;
  padding: 10px 0;
  border-bottom: 1px solid var(--n-border-color);
}

.sachet-detail__row span,
.sachet-detail__message span {
  color: var(--n-text-color-3);
  font-size: 12px;
  font-weight: var(--fw-700);
}

.sachet-detail__row strong {
  min-width: 0;
  overflow-wrap: anywhere;
}

.sachet-detail__message {
  display: grid;
  gap: 8px;
  padding: 14px;
  border: 1px solid color-mix(in srgb, var(--theme-primary, #3b82f6) 28%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--theme-primary, #3b82f6) 7%, var(--n-color));
}

.sachet-detail__message strong {
  color: var(--n-text-color);
  font-size: 15px;
  line-height: 1.55;
}

/* 投放弹窗：先选农场归属，再选好友；窄屏下下拉仍占满整行。 */
.placement-picker {
  display: grid;
  gap: 10px;
  margin: 0.75rem 0 1rem;
}

.placement-picker__hint {
  margin: 0;
  color: var(--n-text-color-3);
  font-size: 12px;
  line-height: 1.6;
}

.placement-option {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--n-text-color);
  font-size: 13px;
  cursor: pointer;
}

.placement-option input {
  width: 14px;
  height: 14px;
  accent-color: var(--theme-primary, #438d63);
}
</style>
