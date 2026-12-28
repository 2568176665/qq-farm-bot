import type { ComputedRef, InjectionKey, Ref } from 'vue'
import type { RanchItem, RanchQuote, RanchView } from '@/stores/ranch'
import { useNow } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, inject, onBeforeUnmount, provide, ref, watch } from 'vue'
import { useAccountStore } from '@/stores/account'
import { useRanchStore } from '@/stores/ranch'
import { useToastStore } from '@/stores/toast'

export const RANCH_IMAGE = (id: number | string) => `/game-config/seed_images_named/seed_images/${id}.png`
/** 罐头桶在背包里按秒计量，展示时用对应罐头的图标。 */
export const BUCKETS = [
  { id: 7003, name: '普通罐头', image: RANCH_IMAGE(80021) },
  { id: 7004, name: '有机罐头', image: RANCH_IMAGE(80031) },
] as const

export interface RanchPending {
  accountId: string
  action: string
  input: Record<string, unknown>
  quote: RanchQuote
}

type RanchItemAmount = Pick<RanchItem, 'id' | 'count'>
type DirectRanchAction = 'feed' | 'produce' | 'harvest' | 'clean' | 'produceFriend'

export interface RanchPurchaseTerms {
  costItems: RanchItemAmount[]
  rewards: RanchItemAmount[]
}

function itemTotals(items: RanchItemAmount[]) {
  const totals = new Map<number, bigint>()
  for (const item of items)
    totals.set(item.id, (totals.get(item.id) ?? 0n) + BigInt(item.count))
  return [...totals].filter(([, count]) => count !== 0n).map(([id, count]) => `${id}:${count}`).sort().join('|')
}

export interface RanchActions {
  pending: Ref<RanchPending | null>
  /** 报价确认弹窗内的执行失败原因：非空时弹窗保持打开并展示原因与重新报价入口。 */
  actionError: Ref<string>
  /** 读取、报价或执行中，或确认框打开时，所有写入按钮都不可用。 */
  disabled: ComputedRef<boolean>
  request: (action: string, input?: Record<string, unknown>, acceptedTerms?: RanchPurchaseTerms) => Promise<void>
  requestDirect: (action: DirectRanchAction, input?: Record<string, unknown>) => Promise<void>
  confirm: () => Promise<void>
  requote: () => Promise<void>
  cancel: () => void
}

const actionsKey: InjectionKey<RanchActions> = Symbol('ranch-actions')

/** 数量弹窗可以确认消耗，提交前仍会核对服务端报价。 */
export function provideRanchActions(): RanchActions {
  const ranch = useRanchStore()
  const toast = useToastStore()
  const { currentAccountId } = storeToRefs(useAccountStore())
  const { loading, busy, notice, noticeTone } = storeToRefs(ranch)
  const pending = ref<RanchPending | null>(null)
  const actionError = ref('')
  const disabled = computed(() => loading.value || busy.value || !!pending.value)

  function closePending() {
    pending.value = null
    actionError.value = ''
  }

  async function execute(chosen: RanchPending) {
    actionError.value = ''
    const result = await ranch.submit(chosen.accountId, chosen.action, chosen.input, { expected: chosen.quote.expected }, {})
    // 只有明确业务成功才关闭确认弹窗；失败或 skipped 保留弹窗展示原因，方便重试或重新报价。
    const succeeded = !!result && result.status === 'confirmed'
    if (!succeeded) {
      const reason = result?.notice || ranch.error || '操作未完成，请重试或重新报价'
      const stale = /过期|已变|条件|变化|不匹配|signature|报价/i.test(reason)
      actionError.value = stale && !reason.includes('请重新报价') ? `操作条件已变化，请重新报价（${reason}）` : reason
      if (pending.value !== chosen)
        toast.error(actionError.value)
      return
    }
    if (pending.value === chosen)
      pending.value = null
    const hostGid = typeof chosen.input.hostGid === 'string' && chosen.input.hostGid ? chosen.input.hostGid : undefined
    if (chosen.accountId === String(currentAccountId.value || ''))
      await ranch.reload(chosen.accountId, hostGid ? { hostGid } : undefined)
  }

  async function requestDirect(action: DirectRanchAction, input: Record<string, unknown> = {}) {
    const accountId = String(currentAccountId.value || '')
    if (!accountId || disabled.value)
      return
    const result = await ranch.executeDirect(accountId, action, input)
    if (!result) {
      if (ranch.error)
        toast.error(ranch.error)
      return
    }
    if (result.status === 'skipped') {
      toast.info(result.notice || '当前没有可操作项目')
      if (result.refreshRequired)
        await ranch.reload(accountId)
      return
    }
    const partial = result.status === 'partial' || result.sceneRestored === false
      || /部分完成|已完成\s*\d+\s*\/\s*\d+\s*项/.test(result.notice || '')
    if (partial) {
      const fallback = result.sceneRestored === false ? '牧场场景恢复未确认，请刷新核对操作结果' : '部分操作已完成，其余状态已变化，建议刷新核对'
      toast.warning(result.notice || fallback)
    }
    else if (result.notice) {
      toast.success(result.notice)
    }
    else if (action === 'feed' && result.bucketRemainingSeconds !== undefined) {
      const can = input.bucketType === 1 ? '有机罐头' : '普通罐头'
      const remaining = Number(result.bucketRemainingSeconds)
      const duration = remaining > 0 && remaining < 3600 ? formatDuration(remaining) : formatHours(remaining)
      let message = `喂养完成，${can}剩余 ${duration}`
      if (input.produceAfterFeed)
        message += result.autoProduced ? `，已开始生产 ${result.autoProduced} 只` : '，当前没有可生产的动物'
      if (result.autoProductionNotice)
        toast.warning(`${message}。${result.autoProductionNotice}`)
      else
        toast.success(message)
    }
    else if (result.completed !== undefined && Number(result.completed) <= 0) {
      toast.info('本次没有实际完成的操作')
    }
    else {
      const labels = { feed: '喂养完成', produce: '已开始生产', harvest: '收获完成', clean: '清理完成', produceFriend: '已帮好友开始生产' }
      toast.success(labels[action])
    }
    if (result.refreshRequired)
      await ranch.reload(accountId)
  }

  async function request(action: string, input: Record<string, unknown> = {}, acceptedTerms?: RanchPurchaseTerms) {
    const accountId = String(currentAccountId.value || '')
    if (!accountId || disabled.value)
      return
    actionError.value = ''
    const quote = await ranch.quote(accountId, action, input)
    if (!quote || accountId !== String(currentAccountId.value || ''))
      return
    if (quote.skipped) {
      toast.info(quote.message || '当前没有可操作项目')
      return
    }
    const chosen = { accountId, action, input, quote }
    if (!acceptedTerms) {
      pending.value = chosen
      return
    }
    if (itemTotals(quote.costItems) !== itemTotals(acceptedTerms.costItems) || itemTotals(quote.rewards) !== itemTotals(acceptedTerms.rewards)) {
      toast.error('操作内容或消耗已变化，请重新选择')
      const hostGid = typeof input.hostGid === 'string' && input.hostGid ? input.hostGid : undefined
      await ranch.reload(accountId, hostGid ? { hostGid } : undefined)
      return
    }
    await execute(chosen)
  }

  async function confirm() {
    const chosen = pending.value
    if (!chosen || busy.value || chosen.accountId !== String(currentAccountId.value || ''))
      return
    await execute(chosen)
  }

  /** 报价过期或条件变化时原地重发 quote，无需关掉弹窗从头点按钮。 */
  async function requote() {
    const chosen = pending.value
    if (!chosen || busy.value || chosen.accountId !== String(currentAccountId.value || ''))
      return
    const fresh = await ranch.quote(chosen.accountId, chosen.action, chosen.input)
    if (pending.value !== chosen || chosen.accountId !== String(currentAccountId.value || ''))
      return
    if (!fresh)
      return
    if (fresh.skipped) {
      toast.info(fresh.message || '当前没有可操作项目')
      return
    }
    actionError.value = ''
    pending.value = { ...chosen, quote: fresh }
  }

  // 操作反馈按后端结果分级：全部成功 success，部分完成 warning，skipped 仅作 info 提示。
  watch(notice, (message) => {
    if (!message)
      return
    const type = noticeTone.value === 'warning' ? 'warning' : noticeTone.value === 'info' ? 'info' : 'success'
    toast[type](message)
    notice.value = ''
  })
  watch(currentAccountId, () => {
    closePending()
  })

  const actions: RanchActions = { pending, actionError, disabled, request, requestDirect, confirm, requote, cancel: closePending }
  provide(actionsKey, actions)
  return actions
}

export function useRanchActions(): RanchActions {
  const actions = inject(actionsKey)
  if (!actions)
    throw new Error('牧场操作需要在牧场页面内使用')
  return actions
}

/** 面板挂载后按视图读取牧场数据，账号或参数变化时重新读取。 */
export function useRanchLoader(view: RanchView, params: () => { shopId?: number, hostGid?: string } = () => ({})) {
  const ranch = useRanchStore()
  const { currentAccountId } = storeToRefs(useAccountStore())

  async function refresh() {
    const id = String(currentAccountId.value || '')
    if (!id)
      return
    const { shopId, hostGid } = params()
    await ranch.load(id, view, shopId, hostGid)
  }

  watch([currentAccountId, () => JSON.stringify(params())], ([id]) => {
    if (id)
      void refresh()
    else ranch.reset()
  }, { immediate: true })

  return { refresh }
}

/** 按服务器时间倒计时：回包携带 serverTime，本地只累计经过的时长。 */
export function useRanchClock() {
  const { state, receivedAt } = storeToRefs(useRanchStore())
  const now = useNow({ interval: 1000 })
  const serverNow = computed(() => {
    const local = now.value.getTime()
    return (state.value?.serverTime || local) + local - (receivedAt.value || local)
  })
  function remainingSeconds(time: number | string) {
    const value = Number(time)
    const ms = value < 100_000_000_000 ? value * 1000 : value
    return Math.max(0, Math.ceil((ms - serverNow.value) / 1000))
  }
  return { serverNow, remainingSeconds }
}

/** 设施固定顺序：窝（6）、棚（7）、牧草机（8）、动物培育所（10）。服务器返回顺序不固定，列表统一按此排列。 */
const FACILITY_ORDER: Record<number, number> = { 6: 0, 7: 1, 8: 2, 10: 3 }
export function sortFacilities<T extends { moduleType?: number | string, id?: number | string }>(list: T[]): T[] {
  return list.toSorted((a, b) => (FACILITY_ORDER[Number(a.moduleType)] ?? 9) - (FACILITY_ORDER[Number(b.moduleType)] ?? 9)
    || String(a.id ?? '').localeCompare(String(b.id ?? ''), undefined, { numeric: true }))
}

export function formatDuration(seconds: number | string) {
  const n = Math.max(0, Math.ceil(Number(seconds) || 0))
  const d = Math.floor(n / 86400)
  const h = Math.floor(n % 86400 / 3600)
  const m = Math.floor(n % 3600 / 60)
  const s = n % 60
  if (d > 0)
    return `${d}天${h}小时`
  if (h > 0)
    return `${h}小时${m}分`
  if (m > 0)
    return `${m}分${s}秒`
  return `${s}秒`
}

/** 罐头桶按秒存量折算成小时，与农场化肥桶的“27.8h”写法一致。 */
export function formatHours(seconds: number | string) {
  return `${((Number(seconds) || 0) / 3600).toFixed(1)}h`
}

/** 数量字段可能超出安全整数，按 BigInt 加千分位。 */
export function formatRanchReward(item: RanchItem) {
  return Number(item.id) === 1006 ? formatDuration(item.count) : `×${formatCount(item.count)}`
}

export function formatCount(value: unknown) {
  const text = String(value ?? '0')
  try {
    return BigInt(text).toLocaleString('zh-CN')
  }
  catch {
    const n = Number(text)
    return Number.isFinite(n) ? n.toLocaleString('zh-CN') : text
  }
}

/** 罐头桶容量上限（秒），对齐物品配置 7003/7004 的 max_count。 */
export const CAN_BUCKET_CAPACITY = 3_599_999

/** 罐头桶可填数量：按桶剩余可填秒数 ÷ 单罐加速秒数向下取整，再与持有量取小。 */
export function canBucketFillMax(item: any, buckets?: any[]): number {
  const owned = Math.min(2147483647, Number(item?.count) || 1)
  const per = Number(item?.can?.speed_up_secs) || 1
  const bucketId = item?.can?.feed_type === '有机罐头' ? 7004 : 7003
  const bucket = (buckets || []).find((b: any) => Number(b.id) === bucketId)
  const current = Math.max(0, Number(bucket?.seconds ?? 0) || 0)
  const room = Math.max(0, CAN_BUCKET_CAPACITY - current)
  return Math.min(owned, Math.floor(room / per))
}

/** 闪耀成色的色系圆点：1 黄金 / 2 紫晶 / 3 蓝晶 / 4 白晶 / 5 黑晶。 */
export function shineColorClass(colorId: number): string {
  switch (Number(colorId) || 0) {
    case 1: return 'bg-amber-400'
    case 2: return 'bg-purple-500'
    case 3: return 'bg-sky-500'
    case 4: return 'bg-gray-200'
    case 5: return 'bg-gray-800'
    default: return 'bg-gray-400'
  }
}

/** 背包卡片上的一句话成色：「黄金·流光 320」；没有成色返回空串。 */
export function shineScoreLabel(shine: { colorName?: string, tierName?: string, score?: number } | null | undefined): string {
  if (!shine)
    return ''
  const name = [shine.colorName, shine.tierName].filter(Boolean).join('·')
  const score = Number(shine.score) || 0
  return [name, score > 0 ? String(score) : ''].filter(Boolean).join(' ')
}

export function useRanchUnmountReset() {
  const ranch = useRanchStore()
  onBeforeUnmount(() => ranch.reset())
}
