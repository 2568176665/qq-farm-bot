<script setup lang="ts">
import type { ActivityTab } from '@/components/activity/BottomNav.vue'
import type { ActivityDirectoryItemDto, ActivityGameplayKey } from '@/stores/activity-center'
import { useNotification } from 'naive-ui/es/notification'
import { storeToRefs } from 'pinia'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { resolveActivityGameplay } from '@/components/activity/gameplays'
import ShareRewardActivity from '@/components/activity/ShareRewardActivity.vue'
import { isYishuWindowOpen } from '@/constants/yishuhuanfu-window'
import SnowWishActivityPanel from '@/components/activity/SnowWishActivityPanel.vue'
import { useAccountStore } from '@/stores/account'
import { useActivityCenterStore } from '@/stores/activity-center'
import { useAppStore } from '@/stores/app'
import { useFriendStore } from '@/stores/friend'
import ActivityDirectoryPage from './activity-center/ActivityDirectoryPage.vue'
import AutumnActivityPage from './activity-center/AutumnActivityPage.vue'
import CharityActivityPage from './activity-center/CharityActivityPage.vue'
import ChuanShuActivityPage from './activity-center/ChuanShuActivityPage.vue'
import FriendRecallPage from './activity-center/FriendRecallPage.vue'
import InviteGiftsPage from './activity-center/InviteGiftsPage.vue'
import MilkTeaPage from './activity-center/MilkTeaPage.vue'
import MugePage from './activity-center/MugePage.vue'
import PetDiaryPage from './activity-center/PetDiaryPage.vue'
import QingMeiActivityPage from './activity-center/QingMeiActivityPage.vue'
import QixiActivityPage from './activity-center/QixiActivityPage.vue'
import SnowVillagePage from './activity-center/SnowVillagePage.vue'
import StellarActivityPage from './activity-center/StellarActivityPage.vue'
import { useActivityClock } from './activity-center/useActivityClock'
import WeatherActivityPage from './activity-center/WeatherActivityPage.vue'
import YishuHuanfuActivityPage from './activity-center/YishuHuanfuActivityPage.vue'

const props = withDefaults(defineProps<{ space?: 'farm' | 'ranch' }>(), { space: 'farm' })
const route = useRoute()
const router = useRouter()
const notification = useNotification()
const accountStore = useAccountStore()
const activityStore = useActivityCenterStore()
const friendStore = useFriendStore()
const { currentAccountId } = storeToRefs(accountStore)
const { season, shop, solarTerms, constellation, notice, noticeType, actionError, activities } = storeToRefs(activityStore)
const selectedActivity = ref<ActivityGameplayKey | null>(null)
const selectedInstanceId = ref('')
const { serverNow } = useActivityClock()
const selectedYishuEnd = ref(0)
const yishuWindowClosed = computed(() => !isYishuWindowOpen(serverNow.value) || (selectedYishuEnd.value > 0 && serverNow.value >= selectedYishuEnd.value))
const appStore = useAppStore()
const stellarEntryTab = ref<ActivityTab>('travel')
const stellarDetailsAvailable = computed(() => !!(season.value || shop.value || constellation.value || solarTerms.value))

const GAMEPLAY_KEYS: ActivityGameplayKey[] = [
  'stellar', 'qixi', 'qingmei', 'charity', 'weather', 'pet', 'wish', 'happy', 'milk', 'muge',
  'yishuhuanfu', 'chuanshu', 'invite-gifts', 'friend-recall', 'snow-village', 'snowwish',
]
const DETAIL_SKIP_GAMEPLAYS = ['pet', 'wish', 'happy', 'milk', 'muge', 'yishuhuanfu', 'chuanshu', 'invite-gifts', 'friend-recall', 'snow-village', 'snowwish']

function accountId() {
  return String(currentAccountId.value || '')
}

function routeQueryString(value: unknown): string {
  const raw = Array.isArray(value) ? value[0] : value
  return typeof value === 'string' ? value.trim() : (typeof raw === 'string' ? raw.trim() : '')
}

function routeActivityParam() {
  return routeQueryString(route.query.activity)
}

function routeEntryTabParam() {
  return routeQueryString(route.query.entryTab)
}

function cleanDetailQuery() {
  const query = { ...route.query }
  delete query.activity
  delete query.entryTab
  return query
}

function instanceIdForActivity(activity: ActivityDirectoryItemDto | undefined) {
  if (!activity)
    return ''
  return activity.instanceId || activity.activityIds.find(id => ['2026092501', '2026110104'].includes(id)) || ''
}

interface RouteActivityTarget {
  moduleKey: ActivityGameplayKey
  instanceId: string
  entryTab?: string
  yishuEnd?: number | null
}

function resolveRouteTarget(param: string): RouteActivityTarget | null {
  if (!param)
    return null
  const matched = activities.value.find(item =>
    item.id === param || item.instanceId === param || item.activityIds.includes(param),
  )
  if (matched) {
    const gameplay = resolveActivityGameplay(matched)
    if (!gameplay)
      return null
    const entryTab = routeEntryTabParam()
      ? routeEntryTabParam()
      : String(gameplay.entryTab || '')
    return {
      moduleKey: gameplay.module.key,
      instanceId: instanceIdForActivity(matched),
      entryTab: entryTab || undefined,
      yishuEnd: matched.endTime,
    }
  }
  if (GAMEPLAY_KEYS.includes(param as ActivityGameplayKey)) {
    const moduleKey = param as ActivityGameplayKey
    const representative = activities.value.find(item => resolveActivityGameplay(item)?.module.key === moduleKey)
    return {
      moduleKey,
      instanceId: instanceIdForActivity(representative),
      entryTab: routeEntryTabParam() || undefined,
      yishuEnd: representative?.endTime,
    }
  }
  return null
}

async function activateGameplay(target: RouteActivityTarget) {
  const { moduleKey } = target
  if (moduleKey === 'yishuhuanfu')
    selectedYishuEnd.value = target.yishuEnd || 0
  if (moduleKey === 'stellar' && target.entryTab && ['travel', 'constellation', 'shop', 'solar'].includes(target.entryTab))
    stellarEntryTab.value = target.entryTab as ActivityTab

  const changed = selectedActivity.value !== moduleKey
  selectedActivity.value = moduleKey
  selectedInstanceId.value = target.instanceId || (changed ? '' : selectedInstanceId.value)
  if (!changed || DETAIL_SKIP_GAMEPLAYS.includes(moduleKey))
    return

  const detailsLoaded = await activityStore.loadDetails(accountId(), moduleKey)
  if (selectedActivity.value !== moduleKey)
    return
  if (moduleKey === 'qixi' && currentAccountId.value) {
    await friendStore.fetchFriends(String(currentAccountId.value))
  }
  else if (moduleKey === 'weather' && currentAccountId.value && detailsLoaded) {
    void activityStore.loadWeatherFriends(String(currentAccountId.value))
  }
}

async function openActivity(activity: ActivityDirectoryItemDto) {
  const gameplay = resolveActivityGameplay(activity)
  if (!gameplay)
    return
  if (gameplay.module.key === 'yishuhuanfu') {
    if (!isYishuWindowOpen(serverNow.value) || !activity.startTime || !activity.endTime
      || serverNow.value < activity.startTime || serverNow.value >= activity.endTime) {
      return
    }
    selectedYishuEnd.value = activity.endTime
  }
  const entryTab = gameplay.module.key === 'stellar' ? String(gameplay.entryTab || '') : ''
  const query: Record<string, any> = { ...route.query, activity: gameplay.module.key }
  if (entryTab)
    query.entryTab = entryTab
  else
    delete query.entryTab
  if (routeActivityParam() !== gameplay.module.key)
    void router.push({ query }).catch(() => {})
  await activateGameplay({
    moduleKey: gameplay.module.key,
    instanceId: instanceIdForActivity(activity),
    entryTab: entryTab || undefined,
    yishuEnd: gameplay.module.key === 'yishuhuanfu' ? activity.endTime : undefined,
  })
}

let routeSyncSeq = 0
async function syncFromRoute() {
  const seq = ++routeSyncSeq
  const param = routeActivityParam()
  if (!param) {
    if (selectedActivity.value) {
      selectedActivity.value = null
      selectedInstanceId.value = ''
    }
    return
  }
  const target = resolveRouteTarget(param)
  if (!target) {
    if (!activities.value.length && GAMEPLAY_KEYS.indexOf(param as ActivityGameplayKey) === -1) {
      // 目录尚未加载时若参数像目录 id，先等目录加载后再尝试，不立刻误判为无效。
      return
    }
    if (selectedActivity.value)
      selectedActivity.value = null
    return
  }
  if (selectedActivity.value === target.moduleKey) {
    // 同一活动内浏览器前进/后退或外部修改 query 时，同步子页签与实例参数而不重复拉详情。
    if (target.moduleKey === 'stellar' && target.entryTab && ['travel', 'constellation', 'shop', 'solar'].includes(target.entryTab))
      stellarEntryTab.value = target.entryTab as ActivityTab
    if (target.instanceId)
      selectedInstanceId.value = target.instanceId
    return
  }
  if (seq === routeSyncSeq)
    await activateGameplay(target)
}

function updateStellarEntryTab(tab: ActivityTab) {
  stellarEntryTab.value = tab
  if (routeEntryTabParam() !== tab)
    void router.replace({ query: { ...route.query, entryTab: tab } }).catch(() => {})
}

watch([() => route.query.activity, () => route.query.entryTab], () => {
  void syncFromRoute()
}, { immediate: true })
watch(activities, () => {
  if (!selectedActivity.value && routeActivityParam())
    void syncFromRoute()
})

function goBack() {
  if (selectedActivity.value) {
    const back = typeof window !== 'undefined' ? window.history.state?.back : null
    const backPath = typeof back === 'string' ? back.split('?')[0] : ''
    if (backPath && backPath === route.path) {
      router.back()
      return
    }
    selectedActivity.value = null
    selectedInstanceId.value = ''
    void router.replace({ query: cleanDetailQuery() }).catch(() => {})
    return
  }
  router.back()
}

watch(selectedActivity, (value) => {
  appStore.activityDetailOpen = !!value
}, { immediate: true })

watch(currentAccountId, () => {
  selectedActivity.value = null
  selectedInstanceId.value = ''
  if (routeActivityParam())
    void router.replace({ query: cleanDetailQuery() }).catch(() => {})
  if (props.space === 'farm')
    activityStore.refresh(accountId())
}, { flush: 'post' })

watch([notice, actionError], ([noticeMessage, failureMessage]) => {
  if (!selectedActivity.value)
    return

  if (failureMessage) {
    notification.error({
      title: '操作失败',
      content: failureMessage,
      duration: 5000,
      keepAliveOnHover: true,
    })
  }
  else if (noticeMessage) {
    const isSuccess = noticeType.value === 'success' && !/请稍后再试|正在执行|请刷新|稍后/.test(noticeMessage)
    if (isSuccess) {
      notification.success({
        title: '操作成功',
        content: noticeMessage,
        duration: 3500,
        keepAliveOnHover: true,
      })
    }
    else {
      notification.info({
        title: '提示',
        content: noticeMessage,
        duration: 4000,
        keepAliveOnHover: true,
      })
    }
  }
  // 保留 store 内联错误与提示，让详情页内联横幅可常驻查看并手动关闭。
})

watch(stellarDetailsAvailable, (available) => {
  if (selectedActivity.value === 'stellar' && !available) {
    selectedActivity.value = null
    if (routeActivityParam())
      void router.replace({ query: cleanDetailQuery() }).catch(() => {})
  }
})

onMounted(() => {
  if (props.space === 'farm')
    activityStore.refresh(accountId())
})
onUnmounted(() => {
  appStore.activityDetailOpen = false
})
</script>

<template>
  <ActivityDirectoryPage
    v-if="!selectedActivity"
    :space="space"
    @back="goBack"
    @open="openActivity"
  />
  <InviteGiftsPage v-else-if="selectedActivity === 'invite-gifts'" @back="goBack" />
  <MugePage v-else-if="selectedActivity === 'muge'" @back="goBack" />
  <div v-else-if="selectedActivity === 'yishuhuanfu'" class="yishu-detail-wrap">
    <div v-if="yishuWindowClosed" class="yishu-window-banner" role="status">
      以薯交易窗口已结束，出售/兑换暂不可用，你未提交的输入已保留
    </div>
    <div class="yishu-detail-body">
      <YishuHuanfuActivityPage @back="goBack" />
    </div>
  </div>
  <MilkTeaPage v-else-if="selectedActivity === 'milk'" @back="goBack" />
  <ShareRewardActivity v-else-if="selectedActivity === 'happy'" :activity-id="selectedInstanceId" @back="goBack" />
  <AutumnActivityPage
    v-else-if="selectedActivity === 'wish'"
    kind="wish"
    @back="goBack"
  />
  <StellarActivityPage
    v-else-if="selectedActivity === 'stellar'"
    :entry-tab="stellarEntryTab"
    @update:entry-tab="updateStellarEntryTab"
    @back="goBack"
  />
  <QixiActivityPage
    v-else-if="selectedActivity === 'qixi'"
    @back="goBack"
  />
  <QingMeiActivityPage
    v-else-if="selectedActivity === 'qingmei'"
    @back="goBack"
  />
  <CharityActivityPage
    v-else-if="selectedActivity === 'charity'"
    @back="goBack"
  />
  <WeatherActivityPage
    v-else-if="selectedActivity === 'weather'"
    @back="goBack"
  />
  <PetDiaryPage v-else-if="selectedActivity === 'pet'" @back="goBack" />
  <ChuanShuActivityPage v-else-if="selectedActivity === 'chuanshu'" @back="goBack" />
  <FriendRecallPage v-else-if="selectedActivity === 'friend-recall'" :activity-id="selectedInstanceId" @back="goBack" />
  <SnowVillagePage v-else-if="selectedActivity === 'snow-village'" :activity-id="selectedInstanceId || undefined" @back="goBack" />
  <SnowWishActivityPanel v-else-if="selectedActivity === 'snowwish'" @back="goBack" />
</template>

<style>
.yishu-detail-wrap {
  position: relative;
  display: flex;
  height: 100%;
  min-height: 0;
  flex-direction: column;
}

.yishu-window-banner {
  flex: none;
  margin: 8px 16px 0;
  padding: 9px 14px;
  border: 1px solid rgba(186, 125, 27, 0.35);
  border-radius: 10px;
  color: #8a5b12;
  background: rgba(255, 246, 222, 0.96);
  font-size: 13px;
  font-weight: 600;
  text-align: center;
}

.yishu-detail-body {
  position: relative;
  flex: 1;
  min-height: 0;
}

.activity-picker {
  position: relative;
  width: 100%;
  min-height: calc(100dvh - 72px);
  overflow: auto;
  padding: 24px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  color: var(--ui-ink);
  background: rgba(255, 255, 255, 0.58);
  box-shadow: var(--ui-shadow-sm);
}

.picker-back {
  position: absolute;
  top: 22px;
  left: 24px;
  width: 38px;
  height: 38px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  color: var(--ui-primary);
  background: var(--ui-surface);
  line-height: 0;
  cursor: pointer;
}

.picker-back svg {
  width: 18px;
  height: 18px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2.4;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.picker-heading {
  width: 100%;
  margin: 54px 0 18px;
}

.picker-heading span {
  color: var(--ui-primary);
  font-size: 12px;
  font-weight: 700;
}

.picker-heading h1 {
  margin: 3px 0 0;
  color: var(--ui-ink);
  font-size: 27px;
  letter-spacing: 0;
}

.picker-list {
  width: 100%;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  margin: 0;
}

.picker-state {
  width: 100%;
  min-height: 300px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  margin: 0 auto;
  padding: 30px;
  color: var(--ui-muted);
  text-align: center;
}

.picker-state > div {
  font-size: 38px;
}

.picker-state strong {
  color: var(--ui-ink);
  font-size: 18px;
}

.picker-state span {
  max-width: 420px;
  color: var(--ui-muted);
  font-size: 12px;
}

.picker-state button {
  min-height: 36px;
  margin-top: 8px;
  padding: 0 15px;
  border: 1px solid var(--ui-border);
  border-radius: 6px;
  color: var(--ui-primary);
  background: var(--ui-surface);
  font-weight: var(--fw-700);
  cursor: pointer;
}

.picker-state button:disabled {
  opacity: 0.55;
  cursor: wait;
}

.picker-state .picker-spinner {
  width: 42px;
  height: 42px;
  font-size: 0;
}

.empty-activities > div {
  color: var(--ui-muted);
}

.activity-entry {
  position: relative;
  min-height: 168px;
  display: flex;
  overflow: hidden;
  flex-direction: column;
  align-items: flex-start;
  justify-content: flex-start;
  gap: 0;
  padding: 16px;
  border: 1px solid var(--ui-border);
  border-radius: 8px;
  color: var(--ui-ink);
  text-align: left;
  background: var(--ui-surface);
  box-shadow: var(--ui-shadow-sm);
  cursor: pointer;
  appearance: none;
}

.activity-entry--supported:hover {
  border-color: rgba(67, 141, 99, 0.3);
  box-shadow: var(--ui-shadow-md);
  transform: translateY(-1px);
}

.activity-entry--upcoming {
  border-color: rgba(186, 125, 27, 0.3);
}

.activity-entry--ended {
  border-color: rgba(89, 102, 97, 0.18);
  background: color-mix(in srgb, var(--ui-surface-soft) 70%, transparent);
}

.activity-entry:disabled {
  cursor: default;
  opacity: 1;
}

.activity-entry__topline,
.activity-entry__footer {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.activity-entry__topline {
  margin-bottom: 17px;
}

.activity-entry__icon {
  width: 30px;
  height: 30px;
  display: grid;
  place-items: center;
  border-radius: 7px;
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}

.activity-entry__icon > span {
  font-size: 16px;
}

.activity-entry__status {
  padding: 3px 8px;
  border: 1px solid rgba(67, 141, 99, 0.18);
  border-radius: 999px;
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
  font-size: 10px;
  font-weight: var(--fw-700);
}

.activity-entry--upcoming .activity-entry__icon,
.activity-entry--upcoming .activity-entry__status {
  color: var(--ui-warning);
  background: var(--ui-warning-soft);
}

.activity-entry--ended .activity-entry__icon,
.activity-entry--ended .activity-entry__status {
  color: var(--ui-muted);
  background: var(--ui-bg-soft);
}

.activity-entry > strong {
  width: 100%;
  overflow: hidden;
  color: var(--ui-ink);
  font-size: 17px;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.activity-entry__period {
  margin-top: 5px;
  color: var(--ui-muted);
  font-size: 11px;
}

.activity-entry__footer {
  margin-top: auto;
  padding-top: 15px;
  color: var(--ui-muted);
}

.activity-entry__footer > span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 10px;
  font-weight: var(--fw-700);
}

.activity-entry--supported .activity-entry__footer > span {
  color: var(--ui-primary);
}

.activity-entry__footer small {
  color: var(--ui-muted);
  font-size: 10px;
}

.activity-entry__footer .i-carbon-arrow-right,
.activity-entry__footer .i-carbon-locked {
  font-size: 13px;
}

.activity-center {
  position: relative;
  height: 100%;
  min-height: 0;
  overflow: hidden;
}

.activity-content {
  position: absolute;
  inset: calc(110px + env(safe-area-inset-top)) 24px 24px 260px;
  overflow-x: hidden;
  overflow-y: auto;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: rgba(255, 255, 255, 0.54);
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: rgba(67, 141, 99, 0.35) transparent;
}

.activity-message {
  position: absolute;
  z-index: 25;
  top: calc(102px + env(safe-area-inset-top));
  right: 36px;
  left: 272px;
  min-height: 30px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 5px 10px;
  border: 1px solid rgba(201, 95, 102, 0.2);
  border-radius: 10px;
  color: #9a4048;
  background: rgba(250, 233, 234, 0.94);
  font-size: 10px;
}

.activity-message.success {
  border-color: rgba(67, 141, 99, 0.2);
  color: #2e714b;
  background: rgba(228, 241, 231, 0.94);
}

.activity-message button {
  flex: none;
  padding: 3px 8px;
  border: 1px solid currentcolor;
  border-radius: 8px;
  color: inherit;
  background: transparent;
  cursor: pointer;
}

.activity-state {
  position: absolute;
  z-index: 5;
  inset: calc(110px + env(safe-area-inset-top)) 24px 24px 260px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  color: var(--ui-ink);
  text-align: center;
}

.activity-state strong {
  margin-top: 12px;
  font-size: 16px;
}

.activity-state span {
  margin-top: 4px;
  color: var(--ui-muted);
  font-size: 11px;
}

.activity-spinner {
  width: 43px;
  height: 43px;
  border: 3px solid rgba(67, 141, 99, 0.18);
  border-top-color: var(--ui-primary);
  border-radius: 50%;
  animation: spin 0.85s linear infinite;
}

.gameplay-content {
  inset: calc(86px + env(safe-area-inset-top)) 0 0;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  border: 0;
  border-radius: 0;
  background: transparent;
  touch-action: pan-y;
  -webkit-overflow-scrolling: touch;
}

.detail-state {
  inset: calc(86px + env(safe-area-inset-top)) 0 0;
  border-radius: 0;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 1100px) and (min-width: 621px) {
  .picker-list {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 900px) {
  .activity-picker {
    min-height: auto;
    padding: 18px 12px 24px;
  }

  .picker-back {
    top: 16px;
    left: 14px;
  }

  .picker-heading {
    margin-top: 58px;
  }

  .activity-content,
  .activity-state {
    inset: calc(136px + env(safe-area-inset-top)) 10px 10px;
    border-radius: var(--ui-radius-card);
  }

  .activity-content--travel {
    overflow: hidden;
  }

  .activity-message {
    top: calc(128px + env(safe-area-inset-top));
    right: 18px;
    left: 18px;
  }

  .gameplay-content,
  .detail-state {
    inset: calc(72px + env(safe-area-inset-top)) 0 0;
    border-radius: 0;
  }
}

@media (max-width: 620px) {
  .picker-heading h1 {
    font-size: 25px;
  }

  .picker-list {
    grid-template-columns: 1fr;
  }

  .activity-entry {
    min-height: 164px;
  }
}
</style>
