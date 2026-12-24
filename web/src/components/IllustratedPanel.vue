<script setup lang="ts">
import { NButton } from 'naive-ui/es/button'
import { NCard } from 'naive-ui/es/card'
import { NInputNumber } from 'naive-ui/es/input-number'
import { NModal } from 'naive-ui/es/modal'
import { storeToRefs } from 'pinia'
import { computed, nextTick, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BookOverview from '@/components/illustrated/BookOverview.vue'
import BookSection from '@/components/illustrated/BookSection.vue'
import BookTile from '@/components/illustrated/BookTile.vue'
import BookToolbar from '@/components/illustrated/BookToolbar.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { vLazySrc } from '@/directives/lazy-src'
import { useAccountStore } from '@/stores/account'
import { useIllustratedStore } from '@/stores/illustrated'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'
import { planMissingSeeds, purchaseMissingSeeds, seedUnavailableReason } from '@/utils/illustrated-purchase'
import { groupIllustrated, searchIllustrated } from '@/utils/illustrated'
import { purchaseMaxCount } from '@/utils/purchase-count'

const props = withDefaults(defineProps<{ bookType?: 'crop' | 'mutant' }>(), { bookType: 'crop' })
const accountStore = useAccountStore()
const illustratedStore = useIllustratedStore()
const statusStore = useStatusStore()
const { currentAccountId } = storeToRefs(accountStore)
const { status, currentAccountConnected: isConnected } = storeToRefs(statusStore)
const { data, loading, error } = storeToRefs(illustratedStore)
const currentType = computed(() => props.bookType)
const isMutant = computed(() => currentType.value === 'mutant')
const bookName = computed(() => isMutant.value ? '超变图鉴' : '作物图鉴')
const detailsOpen = ref(false)
const claiming = ref(false)
const clearing = ref(false)
const rewardList = ref<HTMLElement | null>(null)
let claimRevision = 0
const toast = useToastStore()
const bulkDialogOpen = ref(false)
const bulkPurchasing = ref(false)
const bulkCancelRequested = ref(false)
const purchaseProgress = ref({ done: 0, total: 0, currentName: '' })
const bulkPlan = ref<ReturnType<typeof planMissingSeeds> | null>(null)
const bulkResults = ref<{ name: string, reason: string }[] | null>(null)
const bulkCancelledCount = ref(0)
const claimRefreshError = ref('')
const cropDetailOpen = ref(false)
const cropDetailItem = ref<any>(null)
const purchaseDialogOpen = ref(false)
const selectedSeedItem = ref<any>(null)
const purchaseCount = ref(1)
const purchasingSeedId = ref<number | null>(null)
const filter = ref('all')
const query = ref('')
const groupMode = ref<'source' | 'rarity' | 'layer'>('source')
const groupModeOptions = [
  { value: 'source', label: '默认分组' },
  { value: 'rarity', label: '按品质' },
  { value: 'layer', label: '按层级' },
] as const

const book = computed(() => data.value?.[currentType.value] || null)
const items = computed<any[]>(() => Array.isArray(book.value?.items) ? book.value.items : [])
const collectedCount = computed(() => items.value.filter(item => item.unlocked).length)
const freshItems = computed<any[]>(() => items.value.filter((item: any) => item.isNew))
const purchasableCount = computed(() => items.value.filter(canPurchaseSeed).length)
const illustratedBuffs = computed(() => Array.isArray(book.value?.buffs) ? book.value.buffs : [])
const currentIllustratedBuffs = computed(() => Array.isArray(book.value?.currentBuffs) ? book.value.currentBuffs : [])
const illustratedLevelMap = computed(() => new Map(
  (Array.isArray(book.value?.levels) ? book.value.levels : []).map((level: any) => [Number(level?.level) || 0, level]),
))
const nextUnclaimedLevel = computed(() => (Array.isArray(book.value?.levels) ? book.value.levels : []).find((level: any) => !level.claimed)?.level)

function formatBuffValue(bonus: any) {
  const value = Number(bonus?.value) || 0
  return bonus?.valueType === 'probability' ? `触发概率 ${value / 10}%` : `数量 +${value}`
}
function formatBuffLevelState(bonus: any) {
  if (Number(bonus?.level) <= Number(book.value?.level || 0))
    return '已达成'
  const level = illustratedLevelMap.value.get(Number(bonus?.level) || 0) as any
  return level?.progress ? `${level.progress} 进度` : '未达成'
}

const filters = computed(() => [
  { value: 'all', label: '全部', count: items.value.length },
  { value: 'owned', label: '已收藏', count: collectedCount.value },
  { value: 'missing', label: '未收藏', count: items.value.length - collectedCount.value },
  ...(isMutant.value ? [] : [{ value: 'buyable', label: '可购买', count: purchasableCount.value }]),
])

function matches(item: any) {
  if (query.value.trim() && !searchIllustrated([item], query.value).length)
    return false
  if (filter.value === 'owned')
    return !!item.unlocked
  if (filter.value === 'missing')
    return !item.unlocked
  if (filter.value === 'buyable')
    return canPurchaseSeed(item)
  return true
}

const MUTANT_GROUPS = [
  { key: 'gold', label: '黄金果实' },
  { key: 'decoration', label: '装扮果实' },
  { key: 'activity', label: '活动果实' },
] as const
/** 超变图鉴按果实来源分组显示；作物图鉴只有一组；也可切换为品质或层级分组。 */
const sections = computed(() => {
  if (groupMode.value === 'rarity' || groupMode.value === 'layer') {
    return groupIllustrated(items.value, groupMode.value).map(group => ({
      key: group.key,
      label: group.title,
      accent: group.color || undefined,
      all: group.items,
      items: group.items.filter(matches),
    }))
  }
  if (!isMutant.value)
    return [{ key: 'crop', label: '全部作物', accent: undefined as string | undefined, all: items.value, items: items.value.filter(matches) }]
  const sorted = items.value.toSorted((a, b) => Number(a.sort || 0) - Number(b.sort || 0))
  return MUTANT_GROUPS.map((group) => {
    const all = sorted.filter(item => item.group === group.key)
    return { key: group.key, label: group.label, accent: 'var(--ui-warning)', all, items: all.filter(matches) }
  }).filter(section => section.all.length)
})
const visibleSections = computed(() => sections.value.filter(section => section.items.length))

function sectionCount(section: { all: any[] }) {
  return `${section.all.filter(item => item.unlocked).length} / ${section.all.length}`
}

function progressPercent(value: any, next: any) {
  const current = Math.max(0, Number(value) || 0)
  const target = Math.max(current, Number(next) || 0)
  return target > 0 ? Math.min(100, Math.round(current / target * 100)) : 100
}
const progressHint = computed(() => {
  if (!book.value)
    return ''
  if (book.value.claimable)
    return '有可领取的收藏奖励'
  const remain = (Number(book.value.nextLevelProgress) || 0) - (Number(book.value.progress) || 0)
  return book.value.nextLevelProgress && remain > 0 ? `距下一级还差 ${remain} 进度` : '已达到最高等级'
})

let purchaseRevision = 0
const purchaseMax = computed(() => purchaseMaxCount({
  limitRemaining: selectedSeedItem.value?.shopSeed?.remainingPurchaseCount ?? null,
  costs: [{ count: selectedSeedItem.value?.shopSeed?.price ?? 0, balance: status.value?.status?.gold }],
}))
const purchaseValid = computed(() => isConnected.value && Number.isSafeInteger(purchaseCount.value) && purchaseCount.value >= 1 && purchaseCount.value <= purchaseMax.value)
watch(items, (entries) => {
  if (selectedSeedItem.value) {
    selectedSeedItem.value = entries.find(item => item.seedId === selectedSeedItem.value.seedId) ?? null
    if (!selectedSeedItem.value)
      purchaseDialogOpen.value = false
  }
})
watch(purchaseMax, (maximum) => {
  if (purchaseCount.value > maximum)
    purchaseCount.value = Math.max(1, maximum)
})
function canPurchaseSeed(item: any) {
  const seed = item?.shopSeed
  return !!(isConnected.value && seed && !seedUnavailableReason(item))
}
function openSeedPurchase(item: any) {
  if (!canPurchaseSeed(item) || purchasingSeedId.value !== null || bulkPurchasing.value)
    return
  selectedSeedItem.value = item
  if (purchaseMax.value < 1) {
    toast.error(status.value?.status?.gold == null ? '金币余额未确认，请刷新后重试' : '金币余额不足')
    selectedSeedItem.value = null
    return
  }
  purchaseCount.value = 1
  purchaseDialogOpen.value = true
}

async function purchaseSeed() {
  const item = selectedSeedItem.value
  const seed = item?.shopSeed
  if (!currentAccountId.value || !canPurchaseSeed(item) || !purchaseValid.value || purchasingSeedId.value !== null)
    return
  const count = purchaseCount.value
  const accountId = String(currentAccountId.value)
  const revision = ++purchaseRevision
  purchasingSeedId.value = item.seedId
  try {
    const response = await api.post('/api/seeds/purchase', { goodsId: seed.goodsId, count }, {
      headers: { 'x-account-id': accountId },
      skipErrorToast: true,
    } as any)
    if (revision !== purchaseRevision || accountId !== String(currentAccountId.value))
      return
    if (!response.data?.ok)
      throw new Error(getApiErrorMessage(response.data, '种子购买失败'))
    toast.success(`种子购买成功：${item.name}`)
    purchaseDialogOpen.value = false
    selectedSeedItem.value = null
    await refresh()
  }
  catch (cause: any) {
    if (revision === purchaseRevision)
      toast.error(getApiErrorMessage(cause, '种子购买失败'))
  }
  finally {
    if (revision === purchaseRevision)
      purchasingSeedId.value = null
  }
}

const bulkTotalPrice = computed(() => (bulkPlan.value?.available || []).reduce((sum, item) => sum + (Number(item.shopSeed?.price) || 0), 0))
const bulkPurchaseCount = computed(() => bulkPlan.value?.available?.length || 0)
const bulkSuccessCount = computed(() => (bulkResults.value || []).filter(result => !result.reason).length)
const bulkFailCount = computed(() => (bulkResults.value || []).filter(result => result.reason).length)
const bulkFailedResults = computed(() => (bulkResults.value || []).filter(result => result.reason))
const bulkSummaryText = computed(() => `成功 ${bulkSuccessCount.value} 件，失败 ${bulkFailCount.value} 件，已取消 ${bulkCancelledCount.value} 件`)
const bulkProgressPercent = computed(() => purchaseProgress.value.total > 0
  ? Math.min(100, Math.round(purchaseProgress.value.done / purchaseProgress.value.total * 100))
  : 0)

function openBulkPurchase() {
  if (!isConnected.value || bulkPurchasing.value || purchasingSeedId.value !== null)
    return
  bulkPlan.value = planMissingSeeds(items.value)
  bulkResults.value = null
  bulkCancelledCount.value = 0
  bulkCancelRequested.value = false
  purchaseProgress.value = { done: 0, total: 0, currentName: '' }
  bulkDialogOpen.value = true
}

function cancelBulkPurchase() {
  if (!bulkPurchasing.value)
    return
  bulkCancelRequested.value = true
}

async function purchaseBulk() {
  if (!bulkPlan.value || !currentAccountId.value || bulkPurchasing.value || purchasingSeedId.value !== null)
    return
  const accountId = String(currentAccountId.value)
  const revision = ++purchaseRevision
  bulkPurchasing.value = true
  bulkCancelRequested.value = false
  bulkResults.value = null
  bulkCancelledCount.value = 0
  const total = bulkPlan.value.available.length
  purchaseProgress.value = { done: 0, total, currentName: '' }
  try {
    const results = await purchaseMissingSeeds(bulkPlan.value.available, async (item) => {
      try {
        const response = await api.post('/api/seeds/purchase', { goodsId: item.shopSeed.goodsId, count: 1 }, {
          headers: { 'x-account-id': accountId },
          skipErrorToast: true,
        } as any)
        if (!response.data?.ok)
          throw new Error(getApiErrorMessage(response.data, '种子购买失败'))
      }
      catch (cause) {
        throw new Error(getApiErrorMessage(cause, '种子购买失败'))
      }
    }, () => revision === purchaseRevision && accountId === String(currentAccountId.value), {
      onProgress: progress => { purchaseProgress.value = { ...progress } },
      shouldCancel: () => bulkCancelRequested.value,
    })
    if (revision !== purchaseRevision || accountId !== String(currentAccountId.value))
      return
    bulkResults.value = results
    bulkCancelledCount.value = Math.max(0, total - results.length)
    if (bulkFailCount.value || bulkCancelledCount.value)
      toast.warning(`购买结束：${bulkSummaryText.value}`)
    else
      toast.success(`购买完成：${bulkSummaryText.value}`)
    await refresh()
  }
  catch (cause: any) {
    if (revision === purchaseRevision)
      toast.error(getApiErrorMessage(cause, '批量购买失败'))
  }
  finally {
    if (revision === purchaseRevision) {
      bulkPurchasing.value = false
      bulkCancelRequested.value = false
    }
  }
}

/** 卡片主状态：已收藏优先显示「已收藏」，未收藏再区分可购买/解锁条件/限购。 */
function cropMeta(item: any) {
  if (item?.unlocked)
    return '已收藏'
  if (canPurchaseSeed(item))
    return '购买种子'
  return seedUnavailableReason(item) || '其他途径获取'
}

/** 已收藏但商店受限等次要信息放到副提示，不与主状态冲突。 */
function cropSecondaryHint(item: any) {
  if (item?.unlocked) {
    if (canPurchaseSeed(item))
      return '可购买种子'
    const seed = item.shopSeed
    if (seed && !seed.unknownMeta) {
      const reason = seedUnavailableReason(item)
      return reason ? `商店：${reason}` : ''
    }
    return ''
  }
  if (!canPurchaseSeed(item))
    return '点击查看获取方式'
  return ''
}

function cropAcquireText(item: any) {
  const explicit = String(item?.acquire || item?.source || item?.acquireText || '').trim()
  if (explicit)
    return explicit
  const seed = item?.shopSeed
  if (!seed || seed.unknownMeta)
    return '其他途径获取：该种子未在商店常规上架，可通过限时活动、活动商店兑换、图鉴收藏奖励或种子解锁卡获取。'
  if (seed.requiresUnlockCard)
    return '需种子解锁卡：先通过图鉴等级奖励、活动奖励或商城解锁卡道具获得对应种子解锁卡，解锁后即可在种子商店购买种子。'
  if (seed.locked)
    return `商店 ${seed.requiredLevel || ''} 级解锁：将角色农场等级提升至 ${seed.requiredLevel || '对应'} 级后可在种子商店购买；也可通过限时活动或种子解锁卡提前获取。`
  if (seed.soldOut || seed.remainingPurchaseCount === 0)
    return '已达限购：本期商店可购买次数已用完，等待商店刷新重置后可再次购买，急用可关注活动兑换。'
  if (canPurchaseSeed(item))
    return '种子商店可直接购买：点击「购买种子」即可补充。'
  return String(item?.description || '可通过游戏内限时活动、图鉴收藏奖励或种子商店获取。').trim()
}

function handleCropTileClick(item: any) {
  if (canPurchaseSeed(item)) {
    openSeedPurchase(item)
    return
  }
  cropDetailItem.value = item
  cropDetailOpen.value = true
}

function buyFromCropDetail() {
  const item = cropDetailItem.value
  if (!item || !canPurchaseSeed(item))
    return
  cropDetailOpen.value = false
  openSeedPurchase(item)
}

async function refresh(): Promise<boolean> {
  if (!currentAccountId.value || !isConnected.value)
    return false
  try {
    const ok = await illustratedStore.fetch(currentAccountId.value)
    if (ok !== false) {
      claimRefreshError.value = ''
      return true
    }
    return false
  }
  catch {
    return false
  }
}

async function claimRewards() {
  if (claiming.value || loading.value || !book.value?.claimable || !isConnected.value)
    return
  const accountId = currentAccountId.value
  const revision = ++claimRevision
  claiming.value = true
  try {
    const response = await api.post('/api/illustrated/claim', { type: currentType.value === 'crop' ? 1 : 2 }, { headers: { 'x-account-id': accountId }, skipErrorToast: true } as any)
    if (revision !== claimRevision)
      return
    if (!response.data?.ok)
      throw new Error(getApiErrorMessage(response.data, '图鉴奖励领取失败'))
    const result = response.data.data || {}
    const message = result.rewards?.map((item: any) => `${item.name} ×${item.count}`).join('、') || '领取成功'
    claimRefreshError.value = ''
    if (result.snapshot)
      data.value = result.snapshot
    if (!result.snapshot || result.refreshRequired) {
      const refreshed = await refresh()
      if (revision !== claimRevision)
        return
      if (!refreshed) {
        // 领奖已成功，但最新进度没拉到：保留旧 data 并给出常驻可点击刷新条，不能报成「领取失败」。
        claimRefreshError.value = '奖励已领取成功，但最新进度拉取失败'
        toast.warning('奖励已领取成功，但最新进度拉取失败')
        return
      }
    }
    if (result.refreshRequired)
      toast.warning(`${message}。已刷新最新进度`)
    else toast.success(message)
  }
  catch (cause) {
    if (revision === claimRevision) {
      toast.error(getApiErrorMessage(cause, '图鉴奖励领取失败'))
      await refresh()
    }
  }
  finally {
    if (revision === claimRevision)
      claiming.value = false
  }
}
async function clearAllNew() {
  const accountId = currentAccountId.value
  const fruitIds = freshItems.value.map((item: any) => Number(item.fruitId) || 0)
  if (clearing.value || loading.value || !accountId || !isConnected.value)
    return
  clearing.value = true
  try {
    const cleared = await illustratedStore.clearNew(accountId, fruitIds)
    if (cleared.length)
      toast.success(`已读 ${cleared.length} 条新增图鉴`)
    else
      toast.warning('没有未读图鉴')
  }
  catch (cause) {
    toast.error(getApiErrorMessage(cause, '图鉴已读清除失败'))
  }
  finally {
    clearing.value = false
  }
}

async function scrollToNextReward() {
  await nextTick()
  const target = rewardList.value?.querySelector<HTMLElement>('[data-next="true"]')
  if (target && rewardList.value)
    rewardList.value.scrollTop = target.offsetTop - rewardList.value.offsetTop
}

watch(currentType, () => {
  filter.value = 'all'
  query.value = ''
  groupMode.value = 'source'
  detailsOpen.value = false
})
watch([currentAccountId, isConnected], () => {
  claimRevision++
  claiming.value = false
  claimRefreshError.value = ''
  purchaseRevision++
  purchaseDialogOpen.value = false
  bulkDialogOpen.value = false
  bulkPurchasing.value = false
  bulkCancelRequested.value = false
  bulkPlan.value = null
  bulkResults.value = null
  bulkCancelledCount.value = 0
  purchaseProgress.value = { done: 0, total: 0, currentName: '' }
  selectedSeedItem.value = null
  purchasingSeedId.value = null
  cropDetailOpen.value = false
  cropDetailItem.value = null
  detailsOpen.value = false
  illustratedStore.reset()
}, { flush: 'sync' })
watch([currentAccountId, isConnected], refresh, { immediate: true })
</script>

<template>
  <div class="book-page">
    <div v-if="claimRefreshError" class="book-refresh-banner" role="alert">
      <span class="book-refresh-banner__text">{{ claimRefreshError }}</span>
      <NButton size="small" secondary :loading="loading" @click="refresh">
        立即刷新
      </NButton>
    </div>
    <EmptyState v-if="!currentAccountId" title="请先选择账号" description="在左侧选择账号后查看图鉴进度" icon="i-carbon-user-avatar" />
    <EmptyState v-else-if="!isConnected" title="账号未运行" description="启动账号后会读取图鉴进度" icon="i-carbon-connection-signal-off" />
    <div v-else-if="loading && !data" class="book-loading" role="status" aria-label="正在读取图鉴">
      <span class="i-svg-spinners-90-ring-with-bg" />
      <NButton size="small" secondary :loading="loading" @click="refresh">
        刷新
      </NButton>
    </div>
    <EmptyState v-else-if="error && !book" tone="error" title="图鉴读取失败" :description="error" icon="i-carbon-warning-alt">
      <NButton secondary @click="refresh">
        重新读取
      </NButton>
    </EmptyState>
    <template v-else-if="book">
      <div v-if="error" class="book-refresh-banner" role="status">
        <span class="book-refresh-banner__text">图鉴刷新失败（显示上次结果）：{{ error }}</span>
        <NButton size="small" secondary :loading="loading" @click="refresh">
          重试刷新
        </NButton>
      </div>
      <BookOverview
        :title="bookName"
        :icon="isMutant ? 'i-carbon-gem' : 'i-carbon-sprout'"
        :badge-value="book.level || 0"
        badge-label="等级"
        :caption="`已收藏 ${collectedCount} / ${items.length}`"
        :progress-text="`${book.progress || 0} / ${book.nextLevelProgress || '—'}`"
        :percent="progressPercent(book.progress, book.nextLevelProgress)"
        :hint="progressHint"
      >
        <template #actions>
          <NButton v-if="!isMutant" secondary :disabled="loading || bulkPurchasing || purchasingSeedId !== null" @click="openBulkPurchase">
            购买未收藏种子
          </NButton>
          <NButton secondary @click="detailsOpen = true">
            {{ isMutant ? '加成详情' : '奖励详情' }}
          </NButton>
          <NButton v-if="book.claimable" type="primary" :loading="claiming" :disabled="loading" @click="claimRewards">
            领取奖励
          </NButton>
          <NButton secondary :loading="clearing" :disabled="loading" @click="clearAllNew">
            全部已读
          </NButton>
          <NButton secondary :loading="loading" aria-label="刷新图鉴" title="刷新图鉴" @click="refresh">
            <template #icon>
              <span class="i-carbon-renew" />
            </template>
          </NButton>
        </template>
        <template v-if="isMutant">
          <span class="book-chip-label">当前加成</span>
          <template v-if="currentIllustratedBuffs.length">
            <span v-for="bonus in currentIllustratedBuffs" :key="`current-buff-${bonus.id}`" class="book-chip">{{ bonus.name }} · {{ formatBuffValue(bonus) }}</span>
          </template>
          <span v-else class="book-chip-label">暂无，提升图鉴等级后解锁</span>
        </template>
      </BookOverview>

      <BookToolbar v-model:filter="filter" v-model:query="query" :filters="filters" :label="`${bookName}筛选`" :placeholder="isMutant ? '搜索果实名称或编号' : '搜索作物名称或编号'">
        <div class="book-group-toggle" role="group" aria-label="图鉴分组方式">
          <NButton
            v-for="option in groupModeOptions"
            :key="option.value"
            size="small"
            :type="groupMode === option.value ? 'primary' : 'default'"
            :secondary="groupMode !== option.value"
            :aria-pressed="groupMode === option.value"
            @click="groupMode = option.value"
          >
            {{ option.label }}
          </NButton>
        </div>
      </BookToolbar>

      <BookSection v-for="section in visibleSections" :key="section.key" :title="section.label" :count="sectionCount(section)" :accent="section.accent">
        <template v-if="isMutant">
          <BookTile
            v-for="item in section.items"
            :key="item.seedId"
            :name="item.name"
            :image="item.image"
            :state="item.unlocked ? 'owned' : 'missing'"
            :fresh="item.isNew"
            :meta="item.unlocked ? '已收藏' : '未收藏'"
          />
        </template>
        <template v-else>
          <BookTile
            v-for="item in section.items"
            :key="item.seedId"
            :name="item.name"
            :image="item.image"
            :state="item.unlocked ? 'owned' : 'missing'"
            :fresh="item.isNew"
            interactive
            :label="canPurchaseSeed(item) ? `购买${item.name}种子` : `查看${item.name}获取方式`"
            :meta-tone="!item.unlocked && canPurchaseSeed(item) ? 'primary' : 'muted'"
            :meta="cropMeta(item)"
            @select="handleCropTileClick(item)"
          >
            <template v-if="!item.unlocked && canPurchaseSeed(item)" #meta>
              <span class="i-carbon-shopping-cart" aria-hidden="true" />购买种子
            </template>
            <template v-if="cropSecondaryHint(item)" #extra>
              <small class="book-tile-subhint">{{ cropSecondaryHint(item) }}</small>
            </template>
          </BookTile>
        </template>
      </BookSection>
      <EmptyState
        v-if="!visibleSections.length"
        bare
        :title="items.length ? '没有符合条件的条目' : '暂无图鉴记录'"
        :description="items.length ? '换个筛选或搜索词试试' : `当前账号还没有${bookName}记录`"
        :icon="items.length ? 'i-carbon-search' : 'i-carbon-book'"
      />

      <NModal v-model:show="bulkDialogOpen" :mask-closable="!bulkPurchasing" :close-on-esc="!bulkPurchasing">
        <NCard title="购买未收藏种子" class="max-w-2xl w-[calc(100vw-24px)]" :closable="!bulkPurchasing" @close="bulkDialogOpen = false">
          <div class="bulk-list">
            <template v-if="bulkResults && !bulkPurchasing">
              <p>购买结果：{{ bulkSummaryText }}</p>
              <details v-if="bulkFailedResults.length" class="bulk-failures">
                <summary>查看失败明细（{{ bulkFailedResults.length }} 件）</summary>
                <div v-for="(result, index) in bulkFailedResults" :key="index" class="bulk-failures__item">
                  {{ result.name }}：{{ result.reason }}
                </div>
              </details>
              <details class="bulk-all-results">
                <summary>查看全部购买记录（{{ bulkResults.length }} 件）</summary>
                <div v-for="(result, index) in bulkResults" :key="index">
                  {{ result.name }}：{{ result.reason || '购买成功' }}
                </div>
              </details>
            </template>
            <template v-else>
              <p>每种购买 1 批，按价格从低到高依次购买。余额不足或购买失败时继续尝试其余商品，购买中可随时取消后续请求。</p>
              <div v-for="item in bulkPlan?.available" :key="item.seedId">
                {{ item.name }}：{{ item.shopSeed.itemCount || 1 }} 颗 · {{ item.shopSeed.price.toLocaleString() }} 金币
              </div>
              <p v-if="!bulkPlan?.available.length">
                没有当前可购买的未收藏种子
              </p>
            </template>
            <template v-if="bulkPlan?.unavailable.length">
              <p>暂不可购买</p>
              <div v-for="(item, index) in bulkPlan.unavailable" :key="index">
                {{ item.name }}：{{ item.reason }}
              </div>
            </template>
          </div>
          <template #footer>
            <div class="bulk-footer">
              <div class="bulk-footer__info" aria-live="polite">
                <strong>预计总价：{{ bulkTotalPrice.toLocaleString() }} 金币（共 {{ bulkPurchaseCount }} 件）</strong>
                <template v-if="bulkPurchasing">
                  <span class="bulk-footer__progress-text">正在购买 {{ purchaseProgress.done }}/{{ purchaseProgress.total }}：{{ purchaseProgress.currentName }}</span>
                  <div class="bulk-progress" role="progressbar" aria-label="批量购买进度" aria-valuemin="0" aria-valuemax="100" :aria-valuenow="bulkProgressPercent">
                    <span :style="{ width: `${bulkProgressPercent}%` }" />
                  </div>
                </template>
                <span v-else-if="bulkResults" class="bulk-footer__summary">结果：{{ bulkSummaryText }}</span>
              </div>
              <div class="bulk-footer__actions flex flex-wrap justify-end gap-2">
                <NButton v-if="bulkPurchasing" secondary type="warning" :disabled="bulkCancelRequested" @click="cancelBulkPurchase">
                  {{ bulkCancelRequested ? '正在停止后续…' : '取消购买' }}
                </NButton>
                <NButton v-else secondary @click="bulkDialogOpen = false">
                  {{ bulkResults ? '关闭' : '取消' }}
                </NButton>
                <NButton v-if="!bulkPurchasing && !bulkResults" type="primary" :disabled="!bulkPlan?.available.length" @click="purchaseBulk">
                  确认购买
                </NButton>
              </div>
            </div>
          </template>
        </NCard>
      </NModal>

      <NModal v-model:show="purchaseDialogOpen" :mask-closable="purchasingSeedId === null" :close-on-esc="purchasingSeedId === null">
        <NCard class="max-w-sm w-[calc(100vw-32px)]" :title="`购买${selectedSeedItem?.name || ''}种子`" :closable="purchasingSeedId === null" @close="purchaseDialogOpen = false">
          <div class="seed-purchase">
            <div class="seed-purchase__item">
              <span class="seed-purchase__well"><img v-if="selectedSeedItem?.image" :src="selectedSeedItem.image" alt=""></span>
              <div>
                <strong>{{ selectedSeedItem?.name }}</strong>
                <small>每批 {{ selectedSeedItem?.shopSeed?.itemCount || 1 }} 颗 · {{ (selectedSeedItem?.shopSeed?.price || 0).toLocaleString() }} 金币</small>
              </div>
            </div>
            <label class="seed-purchase__row">
              <span>购买批次</span>
              <NInputNumber v-model:value="purchaseCount" :min="1" :max="purchaseMax || 1" :precision="0" class="w-36" :disabled="purchasingSeedId !== null || purchaseMax < 1" />
            </label>
            <div class="seed-purchase__row seed-purchase__total">
              <span>合计</span>
              <strong>{{ ((selectedSeedItem?.shopSeed?.price || 0) * (purchaseCount || 0)).toLocaleString() }} 金币</strong>
            </div>
            <p class="crop-detail__acquire">{{ cropAcquireText(selectedSeedItem) }}</p>
          </div>
          <template #footer>
            <div class="flex justify-end gap-2">
              <NButton secondary :disabled="purchasingSeedId !== null" @click="purchaseDialogOpen = false">
                取消
              </NButton>
              <NButton type="primary" :loading="purchasingSeedId !== null" :disabled="!purchaseValid" @click="purchaseSeed">
                确认购买
              </NButton>
            </div>
          </template>
        </NCard>
      </NModal>

      <NModal v-model:show="detailsOpen" @after-enter="scrollToNextReward">
        <NCard :title="isMutant ? '超变图鉴属性加成' : '作物图鉴收藏奖励'" closable class="book-rewards-modal max-w-2xl w-[calc(100vw-24px)]" @close="detailsOpen = false">
          <template v-if="isMutant">
            <div v-if="illustratedBuffs.length" class="buff-grid dialog-scroll custom-scrollbar">
              <div v-for="bonus in illustratedBuffs" :key="`all-buff-${bonus.id}`" class="buff-card" :class="{ 'is-reached': bonus.level <= (book.level || 0) }">
                <div class="buff-card__head">
                  <b>Lv.{{ bonus.level }}</b>
                  <span>{{ formatBuffLevelState(bonus) }}</span>
                </div>
                <p>{{ bonus.name }} · {{ formatBuffValue(bonus) }}</p>
              </div>
            </div>
            <EmptyState v-else bare title="暂无属性加成" icon="i-carbon-gem" />
          </template>
          <div v-else ref="rewardList" class="reward-list dialog-scroll custom-scrollbar" role="region" aria-label="收藏奖励" tabindex="0">
            <div
              v-for="level in book.levels"
              :key="level.level"
              :data-next="level.level === nextUnclaimedLevel"
              class="reward-row"
              :class="{ 'is-claimed': level.claimed, 'is-claimable': level.canClaim }"
            >
              <div class="reward-row__level">
                <b>{{ level.level }} 级</b><small>{{ level.progress }} 进度</small>
              </div>
              <div class="reward-row__items">
                <span v-for="reward in level.rewards" :key="reward.itemId" :title="reward.name">
                  <img v-lazy-src="reward.image" :alt="reward.name" loading="lazy" decoding="async">×{{ reward.count }}
                </span>
              </div>
              <span class="reward-row__state">
                <span v-if="level.claimed" class="i-carbon-checkmark" aria-hidden="true" />{{ level.claimed ? '已领取' : level.canClaim ? '可领取' : '未达成' }}
              </span>
            </div>
          </div>
          <template v-if="book.claimable" #footer>
            <NButton block type="primary" :loading="claiming" :disabled="loading || claiming" @click="claimRewards">
              领取奖励
            </NButton>
          </template>
        </NCard>
      </NModal>

      <NModal v-model:show="cropDetailOpen">
        <NCard :title="`${cropDetailItem?.name || ''} · 获取详情`" closable class="max-w-md w-[calc(100vw-24px)]" @close="cropDetailOpen = false">
          <div v-if="cropDetailItem" class="crop-detail">
            <div class="seed-purchase__item">
              <span class="seed-purchase__well"><img v-if="cropDetailItem.image" :src="cropDetailItem.image" alt=""></span>
              <div>
                <strong>{{ cropDetailItem.name }}</strong>
                <small>收藏状态：{{ cropDetailItem.unlocked ? '已收藏' : '未收藏' }}</small>
              </div>
            </div>
            <p class="crop-detail__status">
              当前状态：{{ cropMeta(cropDetailItem) }}
              <template v-if="cropSecondaryHint(cropDetailItem)">
                （{{ cropSecondaryHint(cropDetailItem) }}）
              </template>
            </p>
            <div class="crop-detail__acquire">
              <strong>获取途径与解锁提示</strong>
              <p>{{ cropAcquireText(cropDetailItem) }}</p>
              <p class="crop-detail__tip">提示：若商店需要等级解锁，提升农场等级即可购买；标注「需种子解锁卡」的作物可先在图鉴奖励或活动中获取解锁卡。也可以通过收获好友果实、活动兑换等方式补全图鉴。</p>
            </div>
          </div>
          <template #footer>
            <div class="flex flex-wrap justify-end gap-2">
              <NButton secondary @click="cropDetailOpen = false">
                关闭
              </NButton>
              <NButton v-if="canPurchaseSeed(cropDetailItem)" type="primary" @click="buyFromCropDetail">
                购买种子
              </NButton>
            </div>
          </template>
        </NCard>
      </NModal>
    </template>
    <div v-else class="book-empty-fallback">
      <p>{{ data ? `当前暂无${bookName}数据` : '暂无图鉴数据' }}</p>
      <NButton secondary :loading="loading" @click="refresh">
        刷新
      </NButton>
    </div>
  </div>
</template>

<style scoped>
.book-page {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 16px;
  padding-bottom: 24px;
}

.book-loading {
  display: flex;
  min-height: 240px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  color: var(--ui-primary);
  font-size: 28px;
}

.book-refresh-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 12px;
  padding: 10px 14px;
  border: 1px solid color-mix(in srgb, var(--ui-warning) 40%, transparent);
  border-radius: 12px;
  color: var(--ui-ink);
  background: var(--ui-warning-soft);
  font-size: 13px;
}

.book-refresh-banner__text {
  min-width: 0;
  flex: 1 1 220px;
}

.book-empty-fallback {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 32px 16px;
  color: var(--ui-muted);
}

.bulk-footer {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.bulk-footer__info {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px 12px;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}

.bulk-footer__progress-text,
.bulk-footer__summary {
  color: var(--ui-muted);
  font-size: 12px;
}

.bulk-progress {
  width: 100%;
  height: 6px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--ui-surface-soft);
}

.bulk-progress > span {
  display: block;
  height: 100%;
  background: var(--ui-primary);
  transition: width 0.2s ease;
}

.bulk-failures,
.bulk-all-results {
  margin: 6px 0;
  font-size: 12px;
}

.bulk-failures summary,
.bulk-all-results summary {
  cursor: pointer;
  color: var(--ui-primary);
}

.bulk-failures__item {
  color: var(--ui-danger);
}

.book-tile-subhint {
  display: block;
  color: var(--ui-subtle);
  font-size: 10px;
  line-height: 14px;
}

.crop-detail {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.crop-detail__status {
  margin: 0;
  font-size: 13px;
  color: var(--ui-muted);
}

.crop-detail__acquire {
  margin: 0;
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--ui-surface-soft);
  font-size: 12px;
  line-height: 1.6;
}

.crop-detail__acquire p {
  margin: 6px 0 0;
}

.crop-detail__tip {
  color: var(--ui-muted);
}

.book-group-toggle {
  display: flex;
  flex: none;
  gap: 4px;
}

.bulk-list {
  max-height: 60vh;
  overflow-y: auto;
  line-height: 1.8;
}

.seed-purchase {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.seed-purchase__item {
  display: flex;
  align-items: center;
  gap: 12px;
}

.seed-purchase__item > div {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 2px;
}

.seed-purchase__item strong {
  font-size: 14px;
  font-weight: var(--fw-650);
}

.seed-purchase__item small {
  color: var(--ui-muted);
  font-size: 12px;
}

.seed-purchase__well {
  display: grid;
  width: 52px;
  height: 52px;
  flex: none;
  place-items: center;
  border-radius: 12px;
  background: var(--ui-surface-soft);
}

.seed-purchase__well img {
  width: 72%;
  height: 72%;
  object-fit: contain;
}

.seed-purchase__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 13px;
}

.seed-purchase__total {
  padding-top: 12px;
  border-top: 1px solid var(--ui-border);
}

.seed-purchase__total strong {
  font-size: 15px;
  font-variant-numeric: tabular-nums;
}

.book-rewards-modal {
  max-height: calc(100dvh - 32px);
}

.book-rewards-modal :deep(.n-card-content) {
  display: flex;
  min-height: 0;
  flex-direction: column;
  overflow: hidden;
}

.reward-list {
  display: flex;
  max-height: 60vh;
  min-height: 0;
  flex-direction: column;
  gap: 6px;
  overflow-y: auto;
}

.reward-row {
  display: grid;
  grid-template-columns: 72px minmax(0, 1fr) 64px;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
}

.reward-row.is-claimable {
  border-color: color-mix(in srgb, var(--ui-primary) 45%, var(--ui-border));
  background: var(--ui-primary-soft);
}

.reward-row.is-claimed {
  opacity: 0.55;
}

.reward-row__level {
  display: flex;
  flex-direction: column;
}

.reward-row__level b {
  font-size: 14px;
  font-variant-numeric: tabular-nums;
}

.reward-row__level small {
  color: var(--ui-subtle);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.reward-row__items {
  display: flex;
  min-width: 0;
  flex-wrap: wrap;
  gap: 6px 12px;
}

.reward-row__items > span {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  color: var(--ui-muted);
  font-size: 12px;
  font-weight: var(--fw-600);
  font-variant-numeric: tabular-nums;
}

.reward-row__items img {
  width: 28px;
  height: 28px;
  object-fit: contain;
}

.reward-row__state {
  color: var(--ui-subtle);
  font-size: 12px;
  text-align: right;
  white-space: nowrap;
}

.reward-row.is-claimable .reward-row__state {
  color: var(--ui-primary);
  font-weight: var(--fw-600);
}

.reward-row__state > span {
  margin-right: 2px;
}

.buff-grid {
  display: grid;
  max-height: 60vh;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: 8px;
  overflow-y: auto;
}

.buff-card {
  padding: 10px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
}

.buff-card.is-reached {
  border-color: color-mix(in srgb, var(--ui-primary) 40%, var(--ui-border));
  background: var(--ui-primary-soft);
}

.buff-card__head {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  font-size: 13px;
}

.buff-card__head span {
  color: var(--ui-subtle);
  font-size: 12px;
}

.buff-card.is-reached .buff-card__head span {
  color: var(--ui-primary);
}

.buff-card p {
  margin: 6px 0 0;
  color: var(--ui-muted);
  font-size: 12px;
  line-height: 1.5;
}

@media (max-width: 520px) {
  .reward-row {
    grid-template-columns: 56px minmax(0, 1fr);
  }

  .reward-row__state {
    grid-column: 2;
    text-align: left;
  }
}
</style>
