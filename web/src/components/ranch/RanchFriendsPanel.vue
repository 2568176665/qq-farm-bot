<script setup lang="ts">
import { NButton } from 'naive-ui/es/button'
import { storeToRefs } from 'pinia'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import CareerHarvestSteal from '@/components/CareerHarvestSteal.vue'
import FriendListCard from '@/components/friends/FriendListCard.vue'
import { formatCount, RANCH_IMAGE, useRanchActions } from '@/components/ranch/ranch-shared'
import RanchAmountDialog from '@/components/ranch/RanchAmountDialog.vue'
import RanchAnimalCard from '@/components/ranch/RanchAnimalCard.vue'
import RanchGate from '@/components/ranch/RanchGate.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { useAccountStore } from '@/stores/account'
import { useRanchStore } from '@/stores/ranch'
import { useToastStore } from '@/stores/toast'

const ranch = useRanchStore()
const { state, stateView, loading, busy } = storeToRefs(ranch)
const { currentAccountId } = storeToRefs(useAccountStore())
const toast = useToastStore()
const { disabled, pending: actionPending, request, requestDirect } = useRanchActions()

const friends = ref<any[]>([])
const listLoaded = ref(false)
const expandedGid = ref<string | null>(null)
const detailsByGid = ref<Record<string, any>>({})
const errorsByGid = ref<Record<string, string>>({})
/** 各好友土地详情的局部加载状态：不用全局 ranch.loading，避免查看详情把全行按钮锁灰。 */
const detailLoadingByGid = ref<Record<string, boolean>>({})
const detailSeqByGid: Record<string, number> = {}
const grassDialogGid = ref('')
const query = ref('')
const showBlacklist = ref(false)
const blacklistGids = ref<number[]>([])
const blacklistLoading = ref(false)
const blacklistSaving = ref(false)
const blacklistError = ref('')
const blacklistBusy = computed(() => blacklistLoading.value || blacklistSaving.value)
const blacklistedSet = computed(() => new Set(blacklistGids.value))
let blacklistRequest = 0
let alive = true
onBeforeUnmount(() => alive = false)

function isCurrentBlacklist(id: string, request: number) {
  return alive && id === String(currentAccountId.value || '') && request === blacklistRequest
}

async function loadBlacklist() {
  const id = String(currentAccountId.value || '')
  if (!id || blacklistBusy.value)
    return
  const request = ++blacklistRequest
  blacklistLoading.value = true
  blacklistError.value = ''
  try {
    const { data } = await api.get('/api/ranch-friend-blacklist', { headers: { 'x-account-id': id }, skipErrorToast: true } as any)
    if (!isCurrentBlacklist(id, request))
      return
    if (!data?.ok)
      throw new Error(getApiErrorMessage(data, '牧场黑名单读取失败'))
    blacklistGids.value = data.data.gids
  }
  catch (cause) {
    if (isCurrentBlacklist(id, request))
      blacklistError.value = getApiErrorMessage(cause, '牧场黑名单读取失败')
  }
  finally {
    if (isCurrentBlacklist(id, request))
      blacklistLoading.value = false
  }
}

async function toggleBlacklist(gid: string | number) {
  const id = String(currentAccountId.value || '')
  if (!id || blacklistBusy.value || blacklistError.value)
    return
  const request = ++blacklistRequest
  blacklistSaving.value = true
  try {
    const blacklisted = !blacklistedSet.value.has(Number(gid))
    const { data } = await api.post('/api/ranch-friend-blacklist/toggle', { gid: Number(gid), blacklisted }, { headers: { 'x-account-id': id }, skipErrorToast: true } as any)
    if (!isCurrentBlacklist(id, request))
      return
    if (!data?.ok)
      throw new Error(getApiErrorMessage(data, '牧场黑名单保存失败'))
    blacklistGids.value = data.data.gids
    toast.success(data.data.blacklisted ? '已加入牧场黑名单' : '已移出牧场黑名单')
  }
  catch (cause) {
    if (isCurrentBlacklist(id, request))
      toast.error(getApiErrorMessage(cause, '牧场黑名单保存失败'))
  }
  finally {
    if (isCurrentBlacklist(id, request))
      blacklistSaving.value = false
  }
}

function toggleBlacklistView() {
  showBlacklist.value = !showBlacklist.value
  if (showBlacklist.value)
    void loadBlacklist()
}

/** 黑名单视图条目：好友列表里能对上的补名称/头像，纯 GID 的兜底展示。 */
const blacklistItems = computed(() => blacklistGids.value.map((gid) => {
  const friend = friends.value.find(f => Number(f.gid) === gid) || state.value?.friends?.find((f: any) => Number(f.gid) === gid)
  return { gid, name: friend?.name || `GID:${gid}`, avatarUrl: friend?.avatarUrl || '' }
}))

watch(blacklistGids, (gids) => {
  for (const gid of gids)
    collapseFriend(String(gid))
})

function detailOf(gid: unknown) {
  return detailsByGid.value[String(gid ?? '')] ?? null
}

function grassAvailableOf(friendDetail: any) {
  return friendDetail?.grassAvailable ?? '0'
}

function grassRoomOf(friendDetail: any) {
  return friendDetail?.feedMachine ? friendDetail.feedMachine.capacity - friendDetail.feedMachine.count : 0
}

function grassLimitOf(friendDetail: any) {
  return Math.max(0, Math.min(Number(grassAvailableOf(friendDetail)), grassRoomOf(friendDetail)))
}

function detailShelvesOf(friendDetail: any) {
  return (friendDetail?.ranches || []).flatMap((r: any) =>
    (r.shelves || []).map((s: any) => ({ ...s, key: `${r.id}:${s.slot}` })),
  )
}

const visible = computed(() => {
  const keyword = query.value.trim().toLowerCase()
  return keyword
    ? friends.value.filter(f => String(f.name || '').toLowerCase().includes(keyword) || String(f.gid).includes(keyword))
    : friends.value
})

const visibleEntries = computed(() => visible.value.map((friend) => {
  const gid = String(friend.gid ?? '')
  const detail = detailOf(gid)
  const blacklisted = blacklistedSet.value.has(Number(gid))
  const canHelpProduce = detail
    ? detail.ranches.some((pen: any) => pen.animals.some((animal: any) => animal.canProduce))
    : friend.canMidwife
  const hasActionTags = !blacklisted && (canHelpProduce || friend.canSteal || friend.canHelp)
  return {
    friend,
    gid,
    canHelpProduce,
    hasActionTags,
    statusId: hasActionTags ? `ranch-friend-status-${gid}` : undefined,
    expanded: !blacklisted && expandedGid.value === gid,
    blacklisted,
    detail,
    error: errorsByGid.value[gid] || '',
    shelves: detail ? detailShelvesOf(detail) : [],
    grassAvailable: grassAvailableOf(detail),
    grassRoom: grassRoomOf(detail),
    grassLimit: grassLimitOf(detail),
  }
}))

const grassDialogDetail = computed(() => grassDialogGid.value ? detailOf(grassDialogGid.value) : null)
const grassDialogMachine = computed(() => grassDialogDetail.value?.feedMachine ?? null)
const grassDialogAvailable = computed(() => grassAvailableOf(grassDialogDetail.value))
const grassDialogLimit = computed(() => grassLimitOf(grassDialogDetail.value))

function resetExpandedState() {
  expandedGid.value = null
  detailsByGid.value = {}
  errorsByGid.value = {}
  detailLoadingByGid.value = {}
  for (const key of Object.keys(detailSeqByGid))
    detailSeqByGid[key] = (detailSeqByGid[key] || 0) + 1
  grassDialogGid.value = ''
}

watch(() => state.value?.friendRanch, (live) => {
  if (!live?.gid)
    return
  const liveGid = String(live.gid)
  const nextDetails: Record<string, any> = {}
  for (const [gid, cached] of Object.entries(detailsByGid.value)) {
    if (gid === liveGid || !cached)
      continue
    nextDetails[gid] = {
      ...cached,
      strokeRemaining: live.strokeRemaining,
      mosquitoRemaining: live.mosquitoRemaining,
      grassAvailable: live.grassAvailable,
      ranches: Array.isArray(cached.ranches)
        ? cached.ranches.map((pen: any) => ({
            ...pen,
            animals: Array.isArray(pen.animals)
              ? pen.animals.map((animal: any) => ({
                  ...animal,
                  canStroke: live.strokeRemaining > 0 && Boolean(animal.mutation?.canStroke) && !animal.stroked,
                }))
              : pen.animals,
          }))
        : cached.ranches,
    }
  }
  nextDetails[liveGid] = live
  detailsByGid.value = nextDetails

  if (errorsByGid.value[liveGid]) {
    const nextErrors = { ...errorsByGid.value }
    delete nextErrors[liveGid]
    errorsByGid.value = nextErrors
  }

  const friend = friends.value.find(entry => String(entry.gid) === liveGid)
  if (friend) {
    friend.canHelp = live.cleanableHazards > 0
    friend.helpCount = live.cleanableHazards
    friend.canSteal = live.canSteal
  }
})

async function loadList(id: string) {
  await ranch.load(id, 'friends')
  if (id === String(currentAccountId.value || '') && state.value?.friends) {
    friends.value = state.value.friends
    listLoaded.value = true
  }
}

// 先加载好友列表立即展示；「打开好友面板」任务上报在列表出来后再后台静默执行。
async function enter(id: string) {
  const current = () => alive && id === String(currentAccountId.value || '')
  ranch.reset(id)
  await nextTick()
  if (!current())
    return
  await loadList(id)
  if (!current())
    return
  void (async () => {
    try {
      const quote = await ranch.quote(id, 'reportEntry', { entry: 'friends' }, { quiet: true, background: true })
      if (quote && !quote.skipped && current())
        await ranch.execute(id, 'reportEntry', { entry: 'friends' }, quote.expected, { quiet: true, background: true })
    }
    catch {
      // 后台静默上报失败不打断好友列表浏览，也不写全局 error
    }
  })()
}

watch(currentAccountId, (id) => {
  resetExpandedState()
  friends.value = []
  listLoaded.value = false
  showBlacklist.value = false
  blacklistRequest++
  blacklistGids.value = []
  blacklistError.value = ''
  blacklistLoading.value = false
  blacklistSaving.value = false
  void loadBlacklist()
  if (id)
    void enter(String(id))
  else ranch.reset()
}, { immediate: true })

async function fetchFriendDetail(id: string, gid: string) {
  if (detailLoadingByGid.value[gid])
    return
  const seq = (detailSeqByGid[gid] || 0) + 1
  detailSeqByGid[gid] = seq
  detailLoadingByGid.value = { ...detailLoadingByGid.value, [gid]: true }
  if (errorsByGid.value[gid]) {
    const nextErrors = { ...errorsByGid.value }
    delete nextErrors[gid]
    errorsByGid.value = nextErrors
  }
  try {
    const { data } = await api.get('/api/ranch', {
      params: { view: 'friends', hostGid: gid },
      headers: { 'x-account-id': id },
      timeout: 45000,
      skipErrorToast: true,
    } as any)
    if (!data?.ok)
      throw new Error(getApiErrorMessage(data, '好友牧场读取失败'))
    if (!alive || id !== String(currentAccountId.value || '') || detailSeqByGid[gid] !== seq)
      return
    if (data.data?.friendRanch)
      detailsByGid.value = { ...detailsByGid.value, [gid]: data.data.friendRanch }
    if (state.value && stateView.value === 'friends')
      state.value = { ...state.value, ...data.data, friends: state.value.friends || friends.value }
  }
  catch (cause) {
    if (alive && id === String(currentAccountId.value || '') && detailSeqByGid[gid] === seq)
      errorsByGid.value = { ...errorsByGid.value, [gid]: getApiErrorMessage(cause, '好友牧场读取失败') }
  }
  finally {
    if (detailSeqByGid[gid] === seq)
      detailLoadingByGid.value = { ...detailLoadingByGid.value, [gid]: false }
  }
}

function collapseFriend(gid: string) {
  if (expandedGid.value === gid)
    expandedGid.value = null
  if (grassDialogGid.value === gid)
    grassDialogGid.value = ''
}

async function toggle(friend: any, event: Event) {
  const gid = String(friend.gid ?? '')
  const id = String(currentAccountId.value || '')
  if (!id || !gid || blacklistedSet.value.has(Number(gid)))
    return
  // 同一行详情正在加载时忽略重复点击；其它行不受该行 loading 影响，可随时切换查看。
  if (detailLoadingByGid.value[gid])
    return
  if (expandedGid.value === gid) {
    collapseFriend(gid)
    return
  }
  const trigger = event.currentTarget as HTMLElement
  const scrollEl = trigger.closest('.page-scroll')
  const triggerTop = trigger.getBoundingClientRect().top
  expandedGid.value = gid
  grassDialogGid.value = ''
  await nextTick()
  // 收起上方的好友后，当前点击的好友仍尽量留在原来的位置。
  if (scrollEl)
    scrollEl.scrollTop += trigger.getBoundingClientRect().top - triggerTop
  await fetchFriendDetail(id, gid)
}

async function refreshFriend(gid: string) {
  const id = String(currentAccountId.value || '')
  if (!id || !gid || busy.value || detailLoadingByGid.value[gid])
    return
  await fetchFriendDetail(id, gid)
}

function openGrassDialog(gid: string) {
  grassDialogGid.value = gid
}

function submitGrass(count: number) {
  const targetDetail = grassDialogDetail.value
  const machine = grassDialogMachine.value
  grassDialogGid.value = ''
  if (targetDetail && machine) {
    void request('addGrass', { hostGid: targetDetail.gid, facilityId: machine.id, count }, {
      costItems: [{ id: 7001, count: String(count) }],
      rewards: [],
    })
  }
}

async function reloadList() {
  const id = String(currentAccountId.value || '')
  if (id && !busy.value && !actionPending.value) {
    resetExpandedState()
    void loadBlacklist()
    await loadList(id)
  }
}
</script>

<template>
  <div class="friends">
    <div class="page-toolbar !mb-0">
      <span class="friends__count">
        <template v-if="showBlacklist">黑名单 {{ blacklistGids.length }} 位</template>
        <template v-else-if="query.trim()">共 {{ visible.length }}/{{ friends.length }} 位好友</template>
        <template v-else>共 {{ friends.length }} 位好友</template>
      </span>
      <div class="page-toolbar__actions friends__toolbar">
        <BaseInput
          v-if="!showBlacklist"
          v-model="query"
          placeholder="搜索好友名称或 GID"
          clearable
          class="friends__search"
          :input-props="{ 'aria-label': '搜索好友' }"
        />
        <NButton secondary :disabled="!currentAccountId" :title="showBlacklist ? '返回好友列表' : '牧场黑名单'" :aria-label="showBlacklist ? '返回好友列表' : '牧场黑名单'" @click="toggleBlacklistView">
          <template #icon>
            <span class="i-carbon-subtract-alt" />
          </template>
          {{ showBlacklist ? '返回好友' : '牧场黑名单' }}
        </NButton>
        <NButton secondary :title="showBlacklist ? '刷新黑名单' : '刷新好友'" :aria-label="showBlacklist ? '刷新黑名单' : '刷新好友'" :loading="showBlacklist ? blacklistLoading : loading && !listLoaded" :disabled="showBlacklist ? blacklistBusy : busy || !!actionPending" @click="showBlacklist ? loadBlacklist() : reloadList()">
          <template #icon>
            <span class="i-carbon-renew" />
          </template>
        </NButton>
      </div>
    </div>

    <div v-if="showBlacklist" class="blacklist">
      <p class="blacklist__hint">
        自动巡查会跳过黑名单中的对象。服务端明确提示非好友时，也会自动加入。
      </p>
      <p v-if="blacklistLoading" class="text-sm text-ink-3" role="status">
        读取黑名单中…
      </p>
      <EmptyState v-else-if="blacklistError" title="牧场黑名单读取失败" :description="blacklistError" tone="error" icon="i-carbon-warning-alt">
        <NButton secondary @click="loadBlacklist">
          重新读取
        </NButton>
      </EmptyState>
      <EmptyState v-else-if="!blacklistItems.length" title="黑名单为空" icon="i-carbon-subtract-alt" />
      <div v-else class="blacklist__list">
        <FriendListCard
          v-for="item in blacklistItems"
          :key="item.gid"
          :name="item.name"
          :gid="item.gid"
          :avatar-url="item.avatarUrl"
          :expandable="false"
        >
          <template #actions>
            <NButton type="error" size="small" secondary :disabled="blacklistBusy" @click="toggleBlacklist(item.gid)">
              移出黑名单
            </NButton>
          </template>
        </FriendListCard>
      </div>
    </div>

    <RanchGate v-else view="friends" @retry="reloadList">
      <div v-if="blacklistError" class="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger" role="alert">
        <span>黑名单读取失败，请重试（未读取前暂时无法加入黑名单）</span>
        <NButton size="tiny" secondary type="primary" :loading="blacklistLoading" @click="loadBlacklist">
          重试
        </NButton>
      </div>
      <EmptyState v-if="listLoaded && !friends.length" title="暂无好友" description="添加游戏好友后可以互相拜访牧场" icon="i-carbon-user-multiple" />
      <EmptyState v-else-if="listLoaded && !visibleEntries.length" title="没有匹配的好友" description="换个昵称或 GID 试试" icon="i-carbon-search" />

      <div v-else class="friends__list">
        <FriendListCard
          v-for="entry in visibleEntries"
          :key="entry.gid"
          :name="entry.friend.name"
          :gid="entry.gid"
          :avatar-url="entry.friend.avatarUrl"
          :expanded="entry.expanded"
          :dimmed="entry.blacklisted"
          :disabled="entry.blacklisted || !!detailLoadingByGid[entry.gid]"
          :described-by="entry.statusId"
          :tags-id="entry.statusId"
          :toggle-aria-label="`${entry.friend.name}${entry.blacklisted ? '（已拉黑）' : ''}，查看牧场`"
          @toggle="toggle(entry.friend, $event)"
        >
          <template #name-extra>
            <span v-if="entry.blacklisted" class="f-tag f-tag--blocked">已拉黑</span>
            <span
              v-if="Number(entry.friend.bigFarmLevel) > 0"
              class="shrink-0 rounded bg-emerald-50 px-1.5 py-0.5 text-[11px] text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
            >
              牧场 Lv.{{ entry.friend.bigFarmLevel }}
            </span>
          </template>

          <template v-if="entry.hasActionTags" #tags>
            <span v-if="entry.canHelpProduce" class="f-tag f-tag--produce">
              <span class="i-carbon-circle-dash" aria-hidden="true" />可帮生产
            </span>
            <span v-if="entry.friend.canSteal" class="f-tag f-tag--steal">
              <span class="i-carbon-shopping-bag" aria-hidden="true" />可偷
            </span>
            <span v-if="entry.friend.canHelp" class="f-tag f-tag--weed">
              <span class="i-carbon-clean" aria-hidden="true" />可清理
            </span>
          </template>

          <template #actions>
            <NButton
              size="small"
              secondary
              :type="entry.blacklisted ? 'primary' : 'default'"
              :aria-label="entry.blacklisted ? `移出${entry.friend.name}黑名单` : `将${entry.friend.name}加入黑名单`"
              :disabled="blacklistBusy || !!blacklistError"
              :title="blacklistError || undefined"
              @click="toggleBlacklist(entry.gid)"
            >
              {{ entry.blacklisted ? '移出黑名单' : '加入黑名单' }}
            </NButton>
          </template>

          <div class="friend-shelves">
            <div v-if="detailLoadingByGid[entry.gid] && !entry.detail" class="flex justify-center py-6" role="status">
              <span class="i-svg-spinners-90-ring-with-bg text-2xl text-success" />
            </div>
            <template v-else-if="entry.detail">
              <p v-if="entry.detail.notice" class="friend-shelves__notice" role="alert">
                {{ entry.detail.notice }}
              </p>

              <div class="friend-overview">
                <div v-if="entry.detail.career" class="friend-overview__career">
                  <CareerHarvestSteal :career="entry.detail.career" variant="tiles" />
                </div>
                <div class="friend-overview__toolbar">
                  <div class="friend-overview__stats">
                    <span class="friend-stat">牧场等级 <b>{{ entry.detail.level }}</b></span>
                    <span v-if="entry.detail.feedMachine" class="friend-stat">
                      <span class="i-carbon-wheat text-warning" aria-hidden="true" />
                      <span>牧草机 <b>{{ formatCount(entry.detail.feedMachine.count) }} / {{ formatCount(entry.detail.feedMachine.capacity) }}</b></span>
                    </span>
                    <span class="friend-stat" :class="{ 'is-zero': !entry.detail.strokeRemaining }">
                      <span class="i-carbon-favorite text-danger" aria-hidden="true" />
                      <span>可抚摸 <b>{{ entry.detail.strokeRemaining }}</b> 次</span>
                    </span>
                    <span class="friend-stat" :class="{ 'is-zero': !entry.detail.mosquitoRemaining }">
                      <span class="i-carbon-debug text-warning" aria-hidden="true" />
                      <span>可放蚊子 <b>{{ entry.detail.mosquitoRemaining }}</b> 次</span>
                    </span>
                  </div>
                  <div class="friend-overview__actions">
                    <NButton
                      v-if="entry.canHelpProduce"
                      size="small"
                      type="primary"
                      secondary
                      :disabled="disabled"
                      @click="requestDirect('produceFriend', { hostGid: entry.gid })"
                    >
                      <template #icon>
                        <span class="i-carbon-circle-dash" aria-hidden="true" />
                      </template>
                      帮忙生产
                    </NButton>
                    <NButton
                      v-if="entry.detail.feedMachine"
                      size="small"
                      :type="entry.grassLimit > 0 ? 'primary' : 'default'"
                      secondary
                      :disabled="disabled || !entry.grassLimit"
                      @click="openGrassDialog(entry.gid)"
                    >
                      <template #icon>
                        <span class="i-carbon-wheat" />
                      </template>
                      {{ entry.grassRoom <= 0 ? '牧草已满' : !entry.grassLimit ? '牧草库存不足' : '赠送牧草' }}
                    </NButton>
                    <NButton
                      size="small"
                      :type="entry.detail.cleanableHazards > 0 ? 'primary' : 'default'"
                      secondary
                      :disabled="disabled || !entry.detail.cleanableHazards"
                      @click="request('cleanFriend', { hostGid: entry.gid })"
                    >
                      <template #icon>
                        <span class="i-carbon-clean" />
                      </template>
                      {{ entry.detail.cleanableHazards > 0 ? `一键清理 (${entry.detail.cleanableHazards})` : '一键清理' }}
                    </NButton>
                    <NButton
                      size="small"
                      quaternary
                      circle
                      title="刷新好友牧场"
                      aria-label="刷新好友牧场"
                      :loading="!!detailLoadingByGid[entry.gid]"
                      :disabled="busy || !!detailLoadingByGid[entry.gid]"
                      @click="refreshFriend(entry.gid)"
                    >
                      <template #icon>
                        <span class="i-carbon-renew" />
                      </template>
                    </NButton>
                  </div>
                </div>
              </div>

              <section v-for="pen in entry.detail.ranches" :key="pen.id" class="friend-section friend-pen">
                <header class="friend-section__head">
                  <div class="friend-section__title">
                    <i class="friend-section__bar" aria-hidden="true" />
                    <h4>{{ pen.name }}</h4>
                    <span class="friend-section__meta">{{ pen.animals.length }} 只</span>
                    <span class="friend-pill" :class="{ 'is-full': !pen.mosquitoRoom }">
                      <span class="i-carbon-debug" aria-hidden="true" />
                      蚊子 <b>{{ pen.mosquitoes }} / {{ pen.mosquitoLimit }}</b>
                    </span>
                  </div>
                  <NButton
                    size="small"
                    :type="pen.mosquitoRoom > 0 && entry.detail.mosquitoRemaining > 0 ? 'primary' : 'default'"
                    secondary
                    :disabled="disabled || !pen.mosquitoRoom || !entry.detail.mosquitoRemaining"
                    :aria-label="`向好友${pen.name}放蚊子`"
                    @click="request('putMosquito', { hostGid: entry.gid, ranchId: pen.id })"
                  >
                    <template #icon>
                      <span class="i-carbon-debug" />
                    </template>
                    放蚊子
                  </NButton>
                </header>
                <div v-if="pen.animals.length" class="friend-pen__animals">
                  <RanchAnimalCard
                    v-for="animal in pen.animals"
                    :key="animal.id"
                    :animal="animal"
                    friend
                    actionable
                    :disabled="disabled"
                    @stroke="request('stroke', { hostGid: entry.gid, ranchId: pen.id, animalId: animal.id })"
                  />
                </div>
                <p v-else class="friend-section__empty">
                  {{ pen.name }}里暂时没有动物
                </p>
              </section>

              <section class="friend-section friend-shelf-box">
                <header class="friend-section__head">
                  <div class="friend-section__title">
                    <i class="friend-section__bar" aria-hidden="true" />
                    <h4>货架产物</h4>
                    <span class="friend-section__meta">{{ entry.shelves.length ? `${entry.shelves.length} 个货架` : '空' }}</span>
                    <span v-if="entry.detail.canSteal" class="friend-pill is-highlight">
                      可偷
                    </span>
                  </div>
                  <NButton size="small" type="primary" :disabled="disabled || !entry.detail.canSteal" @click="request('steal', { hostGid: entry.gid })">
                    <template #icon>
                      <span class="i-carbon-shopping-bag" />
                    </template>
                    一键偷取
                  </NButton>
                </header>
                <div v-if="entry.shelves.length" class="friend-shelves__grid">
                  <div v-for="shelf in entry.shelves" :key="shelf.key" class="shelf" :class="{ 'is-stealable': shelf.canSteal }">
                    <span class="shelf__slot">货架 {{ shelf.slot }}</span>
                    <div class="shelf__products">
                      <span v-for="product in shelf.products" :key="product.id" :title="product.name">
                        <img :src="product.image" alt="" loading="lazy">{{ product.name }}<b>×{{ formatCount(product.count) }}</b>
                      </span>
                    </div>
                    <span class="shelf__state">{{ shelf.canSteal ? '可偷' : '不可偷' }}</span>
                  </div>
                </div>
                <p v-else class="friend-section__empty">
                  好友的货架上暂时没有产物
                </p>
              </section>
            </template>
            <div v-else-if="entry.error" class="friend-shelves__notice flex flex-wrap items-center justify-between gap-2" role="alert">
              <span>{{ entry.error }}</span>
              <NButton size="tiny" secondary type="primary" :loading="!!detailLoadingByGid[entry.gid]" @click="fetchFriendDetail(String(currentAccountId || ''), entry.gid)">
                重试
              </NButton>
            </div>
          </div>
        </FriendListCard>
      </div>
    </RanchGate>
    <RanchAmountDialog
      :show="!!grassDialogGid && !!grassDialogMachine"
      title="赠送牧草"
      name="牧草"
      :image="RANCH_IMAGE(7001)"
      :caption="`赠送给 ${grassDialogDetail?.name ?? ''} · 可用牧草 ${formatCount(grassDialogAvailable)}`"
      :max="grassDialogLimit"
      submit-text="确认赠送"
      @close="grassDialogGid = ''"
      @submit="submitGrass"
    />
  </div>
</template>

<style scoped>
.friends,
.friends__list,
.friend-shelves {
  overflow-anchor: none;
}

.friends {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 14px;
  padding-bottom: 24px;
}

.friends__count {
  color: var(--ui-muted);
  font-size: 13px;
}

.friends__toolbar {
  flex-wrap: nowrap;
}

.friends__search {
  width: 16rem;
}

.friends__loading {
  display: grid;
  min-height: 240px;
  place-items: center;
  color: var(--ui-primary);
  font-size: 28px;
}

.friends__list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.blacklist {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.blacklist__hint {
  margin: 0;
  padding: 8px 12px;
  border-radius: 10px;
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
  font-size: 12px;
}

.blacklist__list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.friend-shelves {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.friend-shelves__notice {
  margin: 0;
  padding: 10px 12px;
  border-radius: 10px;
  color: var(--ui-danger);
  background: var(--ui-danger-soft);
  font-size: 13px;
}

.friend-overview {
  overflow: hidden;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface);
}

.friend-overview__career {
  padding: 12px 14px;
}

.friend-overview__career :deep(.career-tiles) {
  gap: 10px;
}

.friend-overview__career :deep(.career-tile) {
  gap: 4px;
  padding: 10px 12px;
  border-radius: 10px;
}

.friend-overview__career :deep(.career-tile__value) {
  font-size: 16px;
  line-height: 1.25;
}

.friend-overview__toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px 14px;
  padding: 11px 14px;
}

.friend-overview__career + .friend-overview__toolbar {
  border-top: 1px solid var(--ui-border);
}

.friend-overview__stats {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.friend-stat {
  display: inline-flex;
  height: 28px;
  align-items: center;
  gap: 5px;
  padding: 0 11px 0 9px;
  border-radius: 999px;
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
  font-size: 12px;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.friend-stat b {
  color: var(--ui-ink);
  font-weight: var(--fw-650);
}

.friend-stat.is-zero {
  opacity: 0.65;
}

.friend-overview__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.friend-section {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin: 0;
  padding: 14px 16px 16px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface);
}

.friend-section__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
}

.friend-section__title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.friend-section__bar {
  width: 3px;
  height: 14px;
  flex: none;
  border-radius: 2px;
  background: var(--ui-primary);
}

.friend-section__title h4 {
  margin: 0;
  color: var(--ui-ink);
  font-size: 14px;
  font-weight: var(--fw-650);
  line-height: 1.3;
}

.friend-section__meta {
  color: var(--ui-subtle);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.friend-pill {
  display: inline-flex;
  height: 22px;
  align-items: center;
  gap: 4px;
  padding: 0 8px;
  border-radius: 999px;
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
  font-size: 12px;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.friend-pill b {
  color: var(--ui-ink);
  font-weight: var(--fw-600);
}

.friend-pill.is-full {
  opacity: 0.72;
}

.friend-pill.is-highlight {
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
  font-weight: var(--fw-600);
}

.friend-section__empty {
  margin: 0;
  padding: 14px 16px;
  border: 1px dashed var(--ui-border-strong);
  border-radius: 10px;
  color: var(--ui-subtle);
  background: color-mix(in srgb, var(--ui-surface-soft) 50%, transparent);
  font-size: 13px;
  text-align: center;
}

.friend-pen__animals {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 12px;
}

.friend-shelves__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 260px), 1fr));
  gap: 10px;
}

.shelf {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-surface-soft);
}

.shelf.is-stealable {
  border-color: color-mix(in srgb, var(--ui-primary) 42%, var(--ui-border));
  background: color-mix(in srgb, var(--ui-primary-soft) 45%, var(--ui-surface-soft));
}

.shelf__slot {
  color: var(--ui-subtle);
  font-size: 12px;
  white-space: nowrap;
}

.shelf__products {
  display: flex;
  min-width: 0;
  flex-wrap: wrap;
  gap: 4px 10px;
}

.shelf__products > span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--ui-muted);
  font-size: 13px;
}

.shelf__products img {
  width: 28px;
  height: 28px;
  object-fit: contain;
}

.shelf__products b {
  color: var(--ui-ink);
  font-variant-numeric: tabular-nums;
}

.shelf__state {
  color: var(--ui-subtle);
  font-size: 12px;
  white-space: nowrap;
}

.shelf.is-stealable .shelf__state {
  color: var(--ui-primary);
  font-weight: var(--fw-600);
}

@media (max-width: 1199px) {
  .friend-pen__animals {
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 10px;
  }
}

@media (max-width: 767px) {
  .friends__toolbar {
    width: 100%;
  }

  .friends__search {
    width: auto;
    flex: 1;
  }

  .friend-shelves {
    gap: 12px;
  }

  .friend-overview__career,
  .friend-overview__toolbar {
    padding: 10px 12px;
  }

  .friend-overview__actions {
    width: 100%;
  }

  .friend-overview__actions :deep(.n-button:not(.n-button--circle)) {
    flex: 1 1 auto;
  }

  .friend-section {
    padding: 12px;
  }

  .friend-pen__animals {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
  }
}

@media (max-width: 479px) {
  .friend-pen__animals {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }
}
</style>
