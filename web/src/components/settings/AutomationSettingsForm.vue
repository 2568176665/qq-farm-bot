<script setup lang="ts">
import type { SettingsState } from '@/stores/setting'
import { NCheckbox, NCheckboxGroup } from 'naive-ui/es/checkbox'
import { NSelect } from 'naive-ui/es/select'
import { computed, ref, watch } from 'vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import InfoTooltip from '@/components/ui/InfoTooltip.vue'
import RuleNote from '@/components/ui/RuleNote.vue'
import HourInput from '@/components/ui/HourInput.vue'
import { useFriendStore } from '@/stores/friend'
import RanchCubPriority from './RanchCubPriority.vue'

export type AutomationSettingsFormModel = Pick<
  SettingsState,
  | 'automation'
  | 'stealMatureDelayMinutes'
  | 'fertilizerBuyOrganicCount'
  | 'fertilizerBuyOrganicThresholdHours'
  | 'fertilizerBuyNormalCount'
  | 'fertilizerBuyNormalThresholdHours'
  | 'fertilizerBuyCheckIntervalMinutes'
  | 'autoAcceptFriendMinLevel'
  | 'autoAcceptRequireOwnLevel'
  | 'autoAcceptHarvestStealEnabled'
  | 'autoAcceptHarvestStealHarvest'
  | 'autoAcceptHarvestStealSteal'
  | 'friendItemAutoPlaceGids'
  | 'friendItemAutoPlaceItemIds'
  | 'friendItemAutoPlaceIntervalMinutes'
  | 'kickoutRelogin'
> & { emailClaimHour: number | string, kickoutDelayMinutes: number | string | null }

const props = withDefaults(defineProps<{
  inRanch?: boolean
  panel?: 'automation' | 'strategy'
  /** restaurant 时只显示餐厅经营自动化（用于餐厅独立空间设置页）。 */
  scope?: 'default' | 'restaurant'
  /** 页面级统一保存时隐藏表单自带的底部按钮。 */
  hideSave?: boolean
  ranchAnimalOptions?: Array<{ value: number, label: string, kind: string }>
  ranchAnimalOptionsLoading?: boolean
  ranchAnimalOptionsError?: string
  accountId?: string
  connected?: boolean
  saving: boolean
  fertilizerLandTypeOptions: Array<{ label: string, value: string }>
  fertilizerOptions: Array<{ label: string, value: string }>
}>(), { inRanch: false, panel: 'automation', scope: 'default', ranchAnimalOptions: () => [], accountId: '', connected: false })

const emit = defineEmits<{
  save: []
  reloadAnimals: []
}>()

const settings = defineModel<AutomationSettingsFormModel>({ required: true })
// 动态循环键（数组配置映射出的字符串键名）通过索引视图绑定同一响应式对象；具名字段直接走 store 类型。
const extraAutomation = computed<Record<string, any>>(() => settings.value.automation)

const friendStore = useFriendStore()
const friendItemOptions = computed(() => (Array.isArray(friendStore.friends) ? friendStore.friends : [])
  .map((friend: any) => ({
    label: `${String(friend?.name || friend?.remark || '好友')}（${String(friend?.gid || '')}）`,
    value: toNumber(friend?.gid),
  }))
  .filter((option: { value: number }) => Number.isFinite(option.value) && option.value > 0))

const placementItems = ref<Array<{ label: string, value: number }>>([])
const friendItemItemOptions = computed(() => {
  const options = [...placementItems.value]
  for (const id of settings.value.friendItemAutoPlaceItemIds || []) {
    if (!options.some(option => option.value === id))
      options.push({ label: `道具 ${id}（当前不可用）`, value: id })
  }
  return options
})

function toNumber(value: unknown): number {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

let placementRequest = 0
async function loadPlacementOptions() {
  const request = ++placementRequest
  const accountId = props.accountId
  placementItems.value = []
  if (!accountId || !props.connected || !settings.value.automation.friend_item_auto_place)
    return
  void friendStore.fetchFriends(accountId)
  const loaded = await friendStore.fetchInteractionItems(accountId)
  if (request !== placementRequest || accountId !== props.accountId || !loaded)
    return
  placementItems.value = friendStore.interactionItems
    .filter(item => item.targetKind === 'farm')
    .map(item => ({ label: `${item.name}（库存 ${item.count}）`, value: toNumber(item.itemId) }))
    .filter(option => Number.isSafeInteger(option.value) && option.value > 0)
}

watch(() => [props.accountId, props.connected, settings.value.automation.friend_item_auto_place], () => {
  void loadPlacementOptions()
}, { immediate: true })

/** 同游白名单用好友 uid（数字串）；好友列表没读到时只能保留已配置的 uid。 */
const travelFriendOptions = computed(() => (Array.isArray(friendStore.friends) ? friendStore.friends : [])
  .map((friend: any) => ({
    label: `${String(friend?.name || friend?.remark || '好友')}（${String(friend?.gid || '')}）`,
    value: String(friend?.gid || ''),
  }))
  .filter(option => /^[1-9]\d{4,19}$/.test(option.value)))

watch(() => [props.accountId, props.connected, settings.value.automation.close_friend_auto_enabled], () => {
  const accountId = props.accountId
  if (!accountId || !props.connected || !settings.value.automation.close_friend_auto_enabled)
    return
  void friendStore.fetchFriends(accountId)
}, { immediate: true })

watch(() => [props.accountId, props.connected, settings.value.automation.travel_auto_enabled], () => {
  const accountId = props.accountId
  if (!accountId || !props.connected || !settings.value.automation.travel_auto_enabled)
    return
  void friendStore.fetchFriends(accountId)
}, { immediate: true })

const ripeningOnly = computed(() => ['normal_ripen', 'organic_ripen'].includes(settings.value.automation.fertilizer ?? 'none'))
const ripeningEnabled = computed(() => ripeningOnly.value || settings.value.automation.fertilizer === 'smart')
const ripeningFertilizerLabel = computed(() => settings.value.automation.fertilizer === 'normal_ripen' ? '普通化肥' : '有机化肥')
const ripeningHintText = computed(() => `距离成熟 ≤ 此秒数时施${ripeningFertilizerLabel.value}（默认 300 秒）。${ripeningOnly.value ? '只在巡田时催熟，不在播种后提前施肥；每季独立判断，不受「多季补肥」开关影响。' : ''}`)

const rootEl = ref<HTMLElement | null>(null)
const autoJumpItems = [
  { key: 'farm', label: '农场', title: '日常农场' },
  { key: 'friend', label: '好友', title: '好友互动' },
  { key: 'travel', label: '旅行', title: '宠物旅行自动化' },
  { key: 'close-friend', label: '密友', title: '密友定时互动' },
  { key: 'item-place', label: '投放', title: '道具投放' },
  { key: 'fertilizer', label: '施肥', title: '施肥管理' },
  { key: 'solar', label: '节令', title: '节令活动' },
  { key: 'snow', label: '围炉', title: '雪乡围炉' },
  { key: 'qingmei', label: '酿酒', title: '琼酿换万金' },
  { key: 'mystery', label: '商人', title: '神秘商人' },
  { key: 'kickout', label: '重登', title: '被顶号重登策略' },
]

function scrollToAutoCard(key: string) {
  const root = rootEl.value
  if (!root)
    return
  const el = root.querySelector(`[data-auto-card="${key}"]`)
  if (!el)
    return
  let sc: HTMLElement | null = root.parentElement
  while (sc && sc !== document.documentElement) {
    const oy = getComputedStyle(sc).overflowY
    if ((oy === 'auto' || oy === 'scroll') && sc.scrollHeight > sc.clientHeight)
      break
    sc = sc.parentElement
  }
  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  if (sc && sc !== document.documentElement) {
    const top = sc.scrollTop + el.getBoundingClientRect().top - sc.getBoundingClientRect().top - 52
    sc.scrollTo({ top: Math.max(0, top), behavior: reduceMotion ? 'auto' : 'smooth' })
  }
  else {
    el.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' })
  }
}
const ranchSwitches = [
  ['ranch_harvest', '自动收获'],
  ['ranch_produce', '自动生产'],
  ['ranch_buy', '自动补栏（金券）'],
  ['ranch_activate_shed', '自动解锁一级棚（免费）'],
  ['ranch_upgrade', '自动升级建筑（金券）'],
  ['ranch_sell', '自动出售产物'],
  ['ranch_market_organic_poop', '集市粑粑兑换有机化肥'],
  ['ranch_market_organic_pinecone', '集市松果兑换有机化肥'],
  ['ranch_market_pinecone_gold', '集市松果兑换金券'],
  ['ranch_market_discount_pinecone', '集市只买折扣松果化肥'],
  ['ranch_clean', '自动清理'],
  ['ranch_grass', '自动补充牧草'],
  ['ranch_grass_buy', '牧草不足时购买（金券）'],
  ['ranch_fill_cans', '自动填充库存罐头'],
  ['ranch_feed_normal', '普通罐头', 'ranch_feed_normal_stage'],
  ['ranch_feed_organic', '有机罐头', 'ranch_feed_organic_stage'],
  ['ranch_task', '自动领取任务奖励'],
  ['ranch_illustrated', '自动领取图鉴奖励'],
  ['ranch_share', '每日分享礼包'],
  ['ranch_daily_benefit', '每日商城福利'],
  ['ranch_lab_auto', '自动培育闪耀动物（消耗松果或点券，余额不足时下次巡查继续）'],
  ['ranch_decor_place', '自动放置闪耀动物'],
  ['ranch_decor_gift', '自动领取闪耀礼包'],
  ['ranch_open_shiny_gift', '自动打开闪耀礼包'],
] as const
const ranchFriendSwitches = [
  ['ranch_friend_steal', '自动偷取产物'],
  ['ranch_friend_produce', '自动帮忙生产'],
  ['ranch_friend_clean', '自动清理'],
  ['ranch_stroke', '自动抚摸动物'],
  ['ranch_friend_mosquito', '自动放蚊子'],
] as const
const ranchStrategies = [
  { label: '按已解锁等级', value: 'level' },
  { label: '指定动物', value: 'preferred' },
  { label: '优先背包幼崽', value: 'bag_priority' },
  { label: '自动点亮巨大图鉴', value: 'giant_book' },
]
const ranchFeedStages = [
  { label: '可喂养时就用', value: 'any' },
  { label: '仅最长阶段', value: 'longest' },
  { label: '成长期 · 加速到生产期', value: 'to_production' },
  { label: '成熟期 · 距收获 10 分钟内', value: 'near_harvest' },
]
</script>

<template>
  <div ref="rootEl" class="space-y-4">
    <nav v-if="scope !== 'restaurant' && !inRanch" class="auto-jump-bar" aria-label="自动控制卡片快速定位">
      <span class="auto-jump-bar__label">快速定位</span>
      <button
        v-for="item in autoJumpItems"
        :key="item.key"
        type="button"
        class="auto-jump-bar__chip"
        :title="item.title"
        @click="scrollToAutoCard(item.key)"
      >
        {{ item.label }}
      </button>
    </nav>

    <div v-if="scope !== 'restaurant'" class="automation-card-layout" :class="{ 'automation-card-layout--single': inRanch }">
      <template v-if="inRanch">
        <section v-if="panel === 'automation'" data-auto-card="rare-shop" class="farm-card rounded-2xl p-4">
          <div class="mb-3 flex items-center justify-between gap-2">
            <div class="flex min-w-0 items-center gap-2.5">
              <div class="h-8 w-8 flex shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
                <span class="i-carbon-store text-lg" />
              </div>
              <div class="flex items-center gap-1">
                <h4 class="text-sm text-ink font-bold">
                  稀有商店
                </h4>
                <InfoTooltip text="按货架轮换自动刷新并购买金币商品" label="稀有商店说明" />
              </div>
            </div>
          </div>
          <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.rare_shop_auto_refresh" label="自动刷新并购买" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.rare_shop_allow_gold" label="允许使用金币" :disabled="!settings.automation.rare_shop_auto_refresh" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.rare_shop_only_missing_illustrated" label="仅购买未解锁图鉴" :disabled="!settings.automation.rare_shop_auto_refresh" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.rare_shop_purchase_notify" label="购买成功提醒" :disabled="!settings.automation.rare_shop_auto_refresh" />
            </div>
          </div>
          <div v-if="settings.automation.rare_shop_auto_refresh" class="mt-3 flex flex-wrap items-end gap-4 rounded-lg border border-line bg-surface2 p-3">
            <label class="flex flex-col gap-1.5 text-xs text-ink-2">
              执行时间
              <input v-model="settings.automation.rare_shop_execute_time" type="time" class="h-8 rounded-md border border-line bg-surface1 px-2.5 text-sm text-ink">
            </label>
            <label class="flex flex-col gap-1.5 text-xs text-ink-2">
              随机错峰（0~59 分钟）
              <input v-model.number="settings.automation.rare_shop_stagger_minutes" type="number" min="0" max="59" class="h-8 w-32 rounded-md border border-line bg-surface1 px-2.5 text-sm text-ink">
            </label>
          </div>
          <RuleNote label="稀有商店刷新与重试规则">
            <ul>
              <li>先购买当前货架中的金币商品（仅支持金币自动购买），再尝试看广告刷新货架并购买新货架。</li>
              <li>每个货架轮次只自动刷新一次；广告次数用完、暂不可用或未看完广告时本轮不再重试。</li>
              <li>其它临时失败按 1 小时 / 4 小时退避重试，最多重试 3 次。</li>
            </ul>
          </RuleNote>
        </section>
        <section class="farm-card rounded-2xl p-4">
          <div class="mb-3 flex items-center justify-between gap-2">
            <div class="flex min-w-0 items-center gap-2.5">
              <div class="h-8 w-8 flex shrink-0 items-center justify-center rounded-lg bg-success-soft text-success">
                <span class="i-carbon-pet-image-o text-lg" />
              </div>
              <div class="flex items-center gap-1">
                <h4 class="text-sm text-ink font-bold">
                  {{ panel === 'strategy' ? '养殖策略' : '日常牧场' }}
                </h4>
                <InfoTooltip :text="panel === 'strategy' ? '按窝和棚的空位补栏' : '管理生产、收获、补栏与每日奖励'" label="卡片说明" />
              </div>
            </div>
          </div>
          <div v-if="panel === 'automation'" class="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div
              v-for="[key, label, stageKey] in ranchSwitches"
              :key="key"
              class="automation-setting-item"
              :class="{ 'ranch-feed-setting': stageKey }"
            >
              <BaseSwitch v-model="extraAutomation[key]" :label="stageKey ? `${label}喂养` : label" :disabled="key === 'ranch_grass_buy' && !settings.automation.ranch_grass" />
              <BaseSelect
                v-if="stageKey"
                v-model="extraAutomation[stageKey]"
                :label="`${label}使用时机`"
                :aria-label="`${label}使用时机`"
                size="small"
                :options="ranchFeedStages"
                :disabled="!extraAutomation[key]"
              />
            </div>
            <div class="col-span-full">
              <RuleNote label="松果与粑粑兑换规则">
                <ul>
                  <li>松果按 8 小时 / 4 小时 / 1 小时档位兑换化肥，粑粑按 4 小时 / 1 小时档位兑换化肥；三项可独立开启。</li>
                  <li>「牧场好物」货架用 80 松果换 4 万金券；松果换化肥与换金券共用松果，同时开启时先换化肥，剩余松果再换金券。</li>
                </ul>
              </RuleNote>
            </div>
            <div class="automation-setting-item">
              <BaseInput v-model.number="settings.automation.ranch_grass_threshold_percent" class="w-full" label="牧草余量不超过（%）时补充" type="number" min="1" max="100" step="1" :disabled="!settings.automation.ranch_grass" />
            </div>
            <div class="automation-setting-item">
              <BaseInput v-model.number="settings.automation.ranch_check_minutes" class="w-full" label="巡查间隔（分钟）" type="number" min="1" max="60" step="1" />
            </div>
            <div class="automation-setting-item">
              <BaseInput v-model.number="extraAutomation.ranch_check_max_minutes" class="w-full" label="巡查间隔上限（分钟，0 为固定）" type="number" min="0" max="60" step="1" />
            </div>
            <div class="automation-setting-item">
              <BaseInput v-model.number="settings.automation.ranch_market_poop_reserve" class="w-full" label="粑粑保留量（0 不限）" type="number" min="0" step="1" />
            </div>
            <div class="automation-setting-item">
              <BaseInput v-model.number="settings.automation.ranch_market_poop_daily" class="w-full" label="粑粑日兑换上限（0 不限）" type="number" min="0" step="1" />
            </div>
            <div class="automation-setting-item">
              <BaseInput v-model.number="settings.automation.ranch_market_pinecone_reserve" class="w-full" label="松果保留量（0 不限）" type="number" min="0" step="1" />
            </div>
            <div class="automation-setting-item">
              <BaseInput v-model.number="settings.automation.ranch_market_pinecone_daily" class="w-full" label="松果日兑换上限（0 不限）" type="number" min="0" step="1" />
            </div>
          </div>
          <div v-if="panel === 'automation'" class="mt-4">
            <div class="mb-2 flex items-center justify-between gap-2">
              <h4 class="text-sm font-bold">
                好友互动
              </h4>
              <BaseSwitch v-model="settings.automation.ranch_friend_enabled" label="启用好友牧场" />
            </div>
            <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div v-for="[key, label] in ranchFriendSwitches" :key="key" class="automation-setting-item">
                <BaseSwitch v-model="settings.automation[key]" :label="label" :disabled="!settings.automation.ranch_friend_enabled" />
              </div>
            </div>
            <RuleNote label="好友牧场拜访与抚摸规则">
              <ul>
                <li>总开关只控制是否拜访好友牧场，关闭后保留各项勾选，重新打开即可恢复。</li>
                <li>每日按好友牧场等级从高到低抚摸，前一位没有可抚摸动物或次数用完自动顺延；北京时间每天零点重置顺序。</li>
              </ul>
            </RuleNote>
          </div>
          <div v-else class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <BaseSelect v-model="settings.automation.ranch_strategy" label="养殖策略" :options="ranchStrategies" />
            <BaseSelect v-if="settings.automation.ranch_strategy === 'bag_priority'" v-model="settings.automation.ranch_bag_fallback" label="同类幼崽用完后" :options="ranchStrategies.slice(0, 2)" />
            <BaseSelect v-if="settings.automation.ranch_strategy === 'giant_book'" v-model="settings.automation.ranch_giant_book_fallback" label="无可购未点亮目标时" :options="ranchStrategies.slice(0, 2)" />
            <template v-if="settings.automation.ranch_strategy === 'preferred' || settings.automation.ranch_strategy === 'bag_priority' && settings.automation.ranch_bag_fallback === 'preferred' || settings.automation.ranch_strategy === 'giant_book' && settings.automation.ranch_giant_book_fallback === 'preferred'">
              <p v-if="ranchAnimalOptionsLoading" class="col-span-full text-sm text-ink-3" role="status">
                正在读取牧场动物选项…
              </p>
              <div v-else-if="ranchAnimalOptionsError" class="col-span-full flex flex-wrap items-center gap-2">
                <p class="text-sm text-danger" role="alert">
                  {{ ranchAnimalOptionsError }}
                </p>
                <BaseButton variant="secondary" size="sm" @click="emit('reloadAnimals')">
                  重试
                </BaseButton>
              </div>
              <template v-else>
                <BaseSelect v-model="settings.automation.ranch_coop_animal" label="窝 · 指定动物" :options="[{ value: 0, label: '不购买' }, ...ranchAnimalOptions.filter(animal => animal.kind === '窝')]" />
                <BaseSelect v-model="settings.automation.ranch_shed_animal" label="棚 · 指定动物" :options="[{ value: 0, label: '不购买' }, ...ranchAnimalOptions.filter(animal => animal.kind === '棚')]" />
              </template>
            </template>
          </div>
          <RanchCubPriority
            v-if="panel === 'strategy' && settings.automation.ranch_strategy === 'bag_priority'"
            v-model="settings.automation"
            :account-id="accountId"
            :connected="connected"
            class="mt-4"
          />
        </section>
      </template>
      <template v-if="!inRanch">
        <section data-auto-card="farm" class="farm-card rounded-2xl p-4">
          <div class="mb-3 flex items-center justify-between gap-2">
            <div class="flex min-w-0 items-center gap-2.5">
              <div class="h-8 w-8 flex shrink-0 items-center justify-center rounded-lg bg-success-soft text-success">
                <span class="i-carbon-sprout text-lg" />
              </div>
              <div class="flex items-center gap-1">
                <h4 class="text-sm text-ink font-bold">
                  日常农场
                </h4>
                <InfoTooltip text="管理巡田、种植、任务和产出处理" label="日常农场说明" />
              </div>
            </div>
          </div>
          <div class="grid grid-cols-1 items-start gap-2 sm:grid-cols-2">
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.farm" label="自动种植收获" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.farm_harvest_tiangong" label="自动收获天工作物" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.auto_weed_bug" label="巡田时自动一键务农" />
              <InfoTooltip text="巡田时自动浇水、除草、除虫；与放置道具清理互不影响，手动一键务农也不受此项限制。" label="开关说明" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.auto_clean_social_cleanup" label="自动清理农场放置道具" />
              <InfoTooltip text="巡田时清理小兔子、烟花、大葱等放置道具并领奖；关闭则保留道具。" label="开关说明" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.farm_push" label="推送触发巡田" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.land_upgrade" label="自动升级土地" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.task" label="自动做任务" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.farm_illustrated" label="自动领取图鉴奖励" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.sell" label="自动卖果实" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.fertilizer_gift" label="自动填充化肥" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.open_companion_gift" label="自动打开同气连枝礼包" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.pet_food_auto_feed" label="自动投喂狗粮" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.pet_food_auto_buy" label="狗粮不足时自动购买" />
            </div>
            <div class="automation-setting-item">
              <HourInput
                v-model="settings.emailClaimHour"
                class="min-w-0 flex-1"
                label="自动邮箱领取（时）"
              />
              <InfoTooltip text="默认 10 时，每天检查一次；0 时为午夜。" label="自动邮箱领取说明" />
            </div>
          </div>
          <RuleNote label="狗粮投喂与购买规则">
            <ul>
              <li>狗粮余量不足 2 天时自动使用一份狗粮（优先顺序：1 天 → 3 天 → 5 天）。</li>
              <li>开启自动购买后，背包无狗粮时会购买 33 点券狗粮礼包。</li>
              <li>登录后检查一次，之后每天早上 08:00 检查。</li>
            </ul>
          </RuleNote>
        </section>

        <section data-auto-card="friend" class="farm-card rounded-2xl p-4">
          <div class="mb-3 flex items-center justify-between gap-2">
            <div class="flex min-w-0 items-center gap-2.5">
              <div class="h-8 w-8 flex shrink-0 items-center justify-center rounded-lg bg-info-soft text-info">
                <span class="i-carbon-user-multiple text-lg" />
              </div>
              <div class="flex items-center gap-1">
                <h4 class="text-sm text-ink font-bold">
                  好友互动
                </h4>
                <InfoTooltip text="随好友巡查执行偷菜、帮忙、捣乱与密友升级奖励领取" label="好友互动说明" />
              </div>
            </div>
          </div>

          <div class="automation-setting-item">
            <BaseSwitch v-model="settings.automation.friend" label="自动好友互动" />
          </div>
          <template v-if="settings.automation.friend">
            <div class="mt-3 border-t border-line pt-3">
              <div class="mb-2 text-xs text-ink-2 font-medium">
                互动行为
              </div>
              <div class="grid grid-cols-1 items-start gap-2 sm:grid-cols-2">
                <div class="automation-setting-item">
                  <BaseSwitch v-model="settings.automation.friend_steal" label="自动偷菜" />
                </div>
                <div v-if="settings.automation.friend_steal" class="flex items-end gap-1.5">
                  <BaseInput
                    v-model.number="settings.stealMatureDelayMinutes"
                    label="成熟后延迟（分钟）"
                    type="number"
                    min="0"
                    max="1440"
                    class="w-36"
                  />
                  <InfoTooltip class="mb-2" text="好友的作物成熟后先等这么久再偷；填 0 表示成熟即偷。「不偷的好友」在好友页「不偷的好友」页签里维护。" label="成熟后延迟说明" />
                </div>
                <div class="automation-setting-item">
                  <BaseSwitch v-model="settings.automation.friend_help" label="自动帮忙" />
                </div>
                <div class="automation-setting-item">
                  <BaseSwitch v-model="settings.automation.friend_bad" label="自动捣乱" />
                </div>
                <div class="automation-setting-item">
                  <BaseSwitch v-model="settings.automation.friend_help_exp_limit" label="好友经验满后停止帮忙" />
                  <InfoTooltip text="达到好友互动经验上限后不再帮忙；关闭则经验满仍继续帮忙。" label="好友经验满停止帮忙说明" />
                </div>
                <div class="automation-setting-item">
                  <BaseSwitch v-model="settings.automation.friend_help_protect_dog_ignore_exp_limit" label="护主犬经验满仍帮忙" />
                </div>
              </div>
            </div>

            <div class="mt-3 border-t border-line pt-3">
              <h5 class="mb-2 text-xs text-ink-2 font-medium">
                密友奖励领取
              </h5>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.close_friend_auto_reward" label="自动领取密友升级奖励" />
                <InfoTooltip text="随好友巡查每 30 分钟检查一次升级记录，只领取密友升级类奖励；结果不明确时不会自动重复尝试，请在密友页面核对。" label="密友升级奖励说明" />
              </div>
            </div>
          </template>

          <div class="mt-3 space-y-2.5 border-t border-line pt-3">
            <div class="flex items-center gap-1">
              <h5 class="text-xs text-ink-2 font-medium">
                好友申请
              </h5>
              <InfoTooltip text="最低等级为 0 表示不限；开启「不低于自己等级」时需同时满足。" label="好友申请说明" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.friend_auto_accept" label="自动通过好友申请" />
            </div>
            <template v-if="settings.automation.friend_auto_accept">
              <div class="grid grid-cols-1 items-end gap-3 sm:grid-cols-2">
                <BaseInput v-model.number="settings.autoAcceptFriendMinLevel" label="最低等级" type="number" min="0" max="200" />
                <BaseSwitch v-model="settings.autoAcceptRequireOwnLevel" label="不低于自己等级" />
              </div>
              <div class="flex flex-wrap items-end gap-4">
                <div class="pb-1.5 flex items-center gap-1">
                  <BaseSwitch v-model="settings.autoAcceptHarvestStealEnabled" label="收偷比过滤" />
                  <InfoTooltip text="按收获 : 偷菜比例比较（默认 8:1），比例不达标的好友申请自动拒绝。" label="收偷比过滤说明" />
                </div>
                <div class="flex items-end gap-2">
                  <BaseInput
                    v-model.number="settings.autoAcceptHarvestStealHarvest"
                    label="收获"
                    type="number"
                    min="0"
                    max="9999"
                    class="w-24"
                    :disabled="!settings.autoAcceptHarvestStealEnabled"
                  />
                  <span class="pb-2.5 text-xs text-ink-3">:</span>
                  <BaseInput
                    v-model.number="settings.autoAcceptHarvestStealSteal"
                    label="偷菜"
                    type="number"
                    min="1"
                    max="9999"
                    class="w-24"
                    :disabled="!settings.autoAcceptHarvestStealEnabled"
                  />
                </div>
              </div>
            </template>
          </div>
        </section>

        <section data-auto-card="travel" class="farm-card rounded-2xl p-4">
          <div class="mb-3 flex items-center justify-between gap-2">
            <div class="flex min-w-0 items-center gap-2.5">
              <div class="h-8 w-8 flex shrink-0 items-center justify-center rounded-lg bg-info-soft text-info">
                <span class="i-carbon-earth text-lg" />
              </div>
              <div class="flex items-center gap-1">
                <h4 class="text-sm text-ink font-bold">
                  宠物旅行自动化
                </h4>
                <InfoTooltip text="自动选狗出游、缺货补粮与旅行奖励领取" label="宠物旅行自动化说明" />
              </div>
            </div>
          </div>

          <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.travel_auto_enabled" label="开启宠物旅行自动化" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.travel_auto_claim_letter" label="自动领取信件奖励" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.travel_auto_claim_settle" label="自动领游历与日记奖励" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.travel_auto_claim_pass" label="自动领取川蜀纪行战令" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.travel_auto_claim_initial" label="自动领初始见面礼" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.travel_auto_claim_card" label="自动收取好友赠送的明信片" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.travel_auto_claim_book_progress" label="自动领取图鉴进度奖励" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.travel_auto_activate_collection" label="自动激活收集到的文创藏品" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.travel_auto_claim_collection_score" label="自动领取藏品评分奖励" />
            </div>
          </div>

          <div v-if="settings.automation.travel_auto_enabled" class="mt-3 space-y-3 border-t border-info-border pt-3">
            <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.travel_auto_guard_swap" label="出游前先收回守护犬" />
              </div>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.travel_auto_buy_food" label="食物库存为 0 时自动购买" />
              </div>
            </div>
            <div class="max-w-xs">
              <BaseSelect
                v-model="settings.automation.travel_auto_dog_strategy"
                label="选狗策略"
                :options="[
                  { label: '固定最快（速度最高优先）', value: 'fastest' },
                  { label: '智能（最快一档里随机）', value: 'smart' },
                  { label: '全随机（任意可出行犬只）', value: 'random' },
                ]"
              />
            </div>

            <div v-if="settings.automation.travel_auto_buy_food" class="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.travel_auto_buy_allow_gold" label="金币" />
              </div>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.travel_auto_buy_allow_coupon" label="点券" />
              </div>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.travel_auto_buy_allow_diamond" label="钻石" />
              </div>
            </div>

            <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.travel_auto_invite" label="自动邀请指定好友同游" />
              </div>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.travel_auto_accept_invite" label="自动接受指定好友的同游邀请" />
              </div>
            </div>

            <template v-if="settings.automation.travel_auto_invite || settings.automation.travel_auto_accept_invite">
              <NSelect
                v-if="settings.automation.travel_auto_invite"
                v-model:value="settings.automation.travel_auto_invite_uids"
                multiple
                filterable
                clearable
                :options="travelFriendOptions"
                :loading="friendStore.loading"
                placeholder="选择要自动邀请同游的好友（可多选）"
              />
              <NSelect
                v-if="settings.automation.travel_auto_accept_invite"
                v-model:value="settings.automation.travel_auto_accept_uids"
                multiple
                filterable
                clearable
                :options="travelFriendOptions"
                :loading="friendStore.loading"
                placeholder="选择要自动接受同游邀请的好友（可多选）"
              />
              <p v-if="friendStore.friendsError" class="text-xs text-danger">
                {{ friendStore.friendsError }}
              </p>
              <RuleNote label="好友同游限制说明">
                <ul>
                  <li>白名单为空时不自动邀请、也不自动接受任何好友；只有选进列表的好友才会被自动处理。</li>
                  <li>邀请只在出发后 60 分钟窗口内发一次；自动接受邀请需要自己的狗也在行程中。</li>
                  <li>开启「出游前先收回守护犬」后，出发后会自动为牧场补回看护犬。</li>
                </ul>
              </RuleNote>
            </template>
          </div>
        </section>

        <section data-auto-card="close-friend" class="farm-card rounded-2xl p-4">
          <div class="mb-3 flex items-center justify-between gap-2">
            <div class="flex min-w-0 items-center gap-2.5">
              <div class="h-8 w-8 flex shrink-0 items-center justify-center rounded-lg bg-success-soft text-success">
                <span class="i-carbon-time text-lg" />
              </div>
              <div class="flex items-center gap-1">
                <h4 class="text-sm text-ink font-bold">
                  密友定时互动
                </h4>
                <InfoTooltip text="按独立间隔运行的密友玩法模块，与随好友巡查执行的道具投放和升级奖励不同" label="密友定时互动说明" />
              </div>
            </div>
          </div>

          <div class="automation-setting-item">
            <BaseSwitch v-model="settings.automation.close_friend_auto_enabled" label="好友互动自动化（密友玩法）" />
            <InfoTooltip text="投放与领奖可分别开关；按下方设定的独立间隔运行。" label="密友玩法总开关说明" />
          </div>

          <div v-if="settings.automation.close_friend_auto_enabled" class="mt-3 space-y-3">
            <div class="grid grid-cols-1 items-start gap-2 sm:grid-cols-2">
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.close_friend_auto_place_item" label="对选定好友放互动道具" />
                <InfoTooltip text="按本模块间隔给下方选定好友逐个投放互动道具。" label="密友投放道具说明" />
              </div>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.close_friend_auto_claim_reward" label="领取互动 / 等级提升奖励" />
                <InfoTooltip text="领取互动记录中的各类密友奖励（不限于升级奖励）。" label="密友领奖说明" />
              </div>
            </div>
            <BaseInput
              v-model.number="settings.automation.close_friend_auto_interval_minutes"
              label="执行间隔（分钟）"
              type="number"
              min="5"
              max="1440"
              class="w-40"
            />
            <div v-if="settings.automation.close_friend_auto_place_item" class="space-y-2">
              <NSelect
                v-model:value="settings.automation.close_friend_auto_gids"
                multiple
                filterable
                clearable
                :options="friendItemOptions"
                :loading="friendStore.loading"
                placeholder="选择投放目标好友（可多选）"
              />
              <p v-if="friendStore.friendsError" class="m-0 text-xs text-danger">
                {{ friendStore.friendsError }}
              </p>
              <RuleNote label="定时投放限额说明">
                <ul>
                  <li>每轮每位好友每种道具最多放 1 个，单轮最多投放 8 个。</li>
                  <li>投放前会核对好友的每周亲密度额度；额度为 0 或已达同时在场上限时自动跳过。</li>
                </ul>
              </RuleNote>
            </div>
          </div>
        </section>

        <section data-auto-card="item-place" class="farm-card rounded-2xl p-4">
          <div class="mb-3 flex items-center justify-between gap-2">
            <div class="flex min-w-0 items-center gap-2.5">
              <div class="h-8 w-8 flex shrink-0 items-center justify-center rounded-lg bg-info-soft text-info">
                <span class="i-carbon-gift text-lg" />
              </div>
              <div class="flex items-center gap-1">
                <h4 class="text-sm text-ink font-bold">
                  道具投放
                </h4>
                <InfoTooltip text="随好友巡查执行；只投给选定的好友，每轮每位好友投放一种。与「自动好友互动」开关分开控制" label="道具投放说明" />
              </div>
            </div>
          </div>

          <div class="automation-setting-item">
            <BaseSwitch v-model="settings.automation.friend_item_auto_place" label="自动投放道具" />
            <InfoTooltip text="只投给选中的好友（黑名单优先）；道具从自己的背包扣除，达到数量上限时跳过。" label="自动投放道具说明" />
          </div>

          <div v-if="settings.automation.friend_item_auto_place" class="mt-3 space-y-2.5">
            <NSelect
              v-model:value="settings.friendItemAutoPlaceGids"
              multiple
              filterable
              clearable
              :options="friendItemOptions"
              :loading="friendStore.loading"
              placeholder="选择要投放的好友（可多选）"
            />
            <p v-if="friendStore.friendsError" class="m-0 text-xs text-danger">
              {{ friendStore.friendsError }} <button type="button" @click="loadPlacementOptions">
                重试
              </button>
            </p>
            <NSelect
              v-model:value="settings.friendItemAutoPlaceItemIds"
              multiple
              :options="friendItemItemOptions"
              :loading="friendStore.interactionItemsLoading"
              placeholder="留空自动选择可用道具，或指定投放道具"
            />
            <p v-if="friendStore.interactionItemsError" class="m-0 text-xs text-danger">
              {{ friendStore.interactionItemsError }} <button type="button" @click="loadPlacementOptions">
                重试
              </button>
            </p>
            <div class="flex items-center gap-2">
              <span class="text-xs text-ink-2">扫描间隔（分钟）</span>
              <BaseInput v-model.number="settings.friendItemAutoPlaceIntervalMinutes" type="number" min="1" max="1440" class="w-24" />
            </div>
            <RuleNote label="道具投放规则">
              <ul>
                <li>只投给选中的好友（黑名单优先）；道具从自己的背包扣除，达到数量上限时跳过。</li>
                <li>不指定道具时自动选择背包里的可用互动道具。</li>
              </ul>
            </RuleNote>
          </div>
        </section>

        <section data-auto-card="fertilizer" class="farm-card rounded-2xl p-4">
          <div class="mb-3 flex items-center justify-between gap-2">
            <div class="flex min-w-0 items-center gap-2.5">
              <div class="h-8 w-8 flex shrink-0 items-center justify-center rounded-lg bg-warning-soft text-warning">
                <span class="i-carbon-chemistry text-lg" />
              </div>
              <div class="flex items-center gap-1">
                <h4 class="text-sm text-ink font-bold">
                  施肥管理
                </h4>
                <InfoTooltip text="设置施肥策略、范围和化肥补充" label="施肥管理说明" />
              </div>
            </div>
          </div>

          <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.fertilizer_buy_organic" label="自动购买有机化肥" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.fertilizer_buy_normal" label="自动购买无机化肥" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.fertilizer_multi_season" label="多季补肥" :disabled="ripeningOnly" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.show_manual_fertilizer" label="显示手动施肥按钮" />
            </div>
          </div>

          <div
            v-if="settings.automation.fertilizer_buy_organic || settings.automation.fertilizer_buy_normal"
            class="mt-3 space-y-3 rounded-lg border border-line bg-surface2 p-3 text-sm"
          >
            <div v-if="settings.automation.fertilizer_buy_organic" class="space-y-2">
              <div class="text-ink font-medium">
                有机化肥设置
              </div>
              <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <BaseInput v-model.number="settings.fertilizerBuyOrganicCount" label="购买数量" type="number" min="1" max="10000" />
                <BaseInput v-model.number="settings.fertilizerBuyOrganicThresholdHours" label="触发阈值 (小时)" type="number" min="1" max="990" />
              </div>
            </div>
            <div v-if="settings.automation.fertilizer_buy_normal" class="space-y-2">
              <div class="text-ink font-medium">
                无机化肥设置
              </div>
              <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <BaseInput v-model.number="settings.fertilizerBuyNormalCount" label="购买数量" type="number" min="1" max="10000" />
                <BaseInput v-model.number="settings.fertilizerBuyNormalThresholdHours" label="触发阈值 (小时)" type="number" min="1" max="990" />
              </div>
            </div>
            <div class="flex items-end gap-2">
              <BaseInput v-model.number="settings.fertilizerBuyCheckIntervalMinutes" label="检测间隔 (分钟)" type="number" min="1" max="1440" class="flex-1" />
              <InfoTooltip class="mb-2" text="低于阈值时按设定数量自动购买；两种同时开启时优先购买有机化肥。" label="化肥购买说明" />
            </div>
          </div>

          <div class="mt-3 border border-line rounded-lg bg-surface2 p-3">
            <div class="mb-2 flex items-center gap-1 text-sm text-ink font-medium">
              施肥范围
              <InfoTooltip text="仅对选中土地类型的地块执行施肥策略。" label="施肥范围说明" />
            </div>
            <NCheckboxGroup v-model:value="settings.automation.fertilizer_land_types">
              <div class="grid grid-cols-2 gap-2 md:grid-cols-3">
                <NCheckbox
                  v-for="option in fertilizerLandTypeOptions"
                  :key="option.value"
                  :value="option.value"
                >
                  {{ option.label }}
                </NCheckbox>
              </div>
            </NCheckboxGroup>
          </div>

          <div class="mt-3 space-y-3">
            <BaseSelect v-model="settings.automation.fertilizer" label="施肥策略" :options="fertilizerOptions" />
            <div
              v-if="ripeningEnabled"
              class="flex flex-wrap items-end gap-2 rounded-lg border border-line bg-surface2 p-3 text-sm"
            >
              <BaseInput
                v-model.number="settings.automation.fertilizer_smart_seconds"
                label="快成熟判定秒数"
                type="number"
                min="30"
                max="3600"
                class="w-40"
              />
              <InfoTooltip class="mb-2" :text="ripeningHintText" label="快成熟判定说明" />
            </div>
          </div>
        </section>

        <section data-auto-card="solar" class="farm-card rounded-2xl p-4">
          <div class="mb-3 flex items-center justify-between gap-2">
            <div class="flex min-w-0 items-center gap-2.5">
              <div class="h-8 w-8 flex shrink-0 items-center justify-center rounded-lg bg-success-soft text-success">
                <span class="i-carbon-calendar text-lg" />
              </div>
              <div class="flex items-center gap-1">
                <h4 class="text-sm text-ink font-bold">
                  节令活动
                </h4>
                <InfoTooltip text="自动领取节令奖励与官方标注答案答题" label="节令活动说明" />
              </div>
            </div>
          </div>
          <div class="grid grid-cols-1 items-start gap-2 sm:grid-cols-2">
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.solar_calendar_claim_events" label="自动领节令直达奖励" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.solar_calendar_claim_seasons" label="自动领季度奖励" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.solar_calendar_answer_quiz" label="自动答题（仅官方标注答案）" />
              <InfoTooltip text="未标注答案、已答错或今天答过的题目会留给您手动作答。" label="开关说明" />
            </div>
          </div>
        </section>

        <section data-auto-card="snow" class="farm-card rounded-2xl p-4">
          <div class="mb-3 flex items-center justify-between gap-2">
            <div class="flex min-w-0 items-center gap-2.5">
              <div class="h-8 w-8 flex shrink-0 items-center justify-center rounded-lg bg-info-soft text-info">
                <span class="i-carbon-snow text-lg" />
              </div>
              <div class="flex items-center gap-1">
                <h4 class="text-sm text-ink font-bold">
                  雪乡围炉
                </h4>
                <InfoTooltip text="每日免费祈愿券、有福同享领奖与自动单抽" label="雪乡围炉说明" />
              </div>
            </div>
          </div>
          <div class="grid grid-cols-1 items-start gap-2 sm:grid-cols-2">
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.snow_wish_auto_claim_ticket" label="每日领免费祈愿券" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.snow_wish_auto_share_reward" label="有福同享自动分享/领奖" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.snow_wish_auto_wish" label="攒够 10 券自动单抽" />
            </div>
          </div>
          <RuleNote label="雪乡围炉活动规则">
            <ul>
              <li>每日祈愿券来自商城「雪乡分享有礼」（0 元，每日限购 1 次）。</li>
              <li>「有福同享」含分享礼包、每日快乐值与达标档位奖励。</li>
              <li>三项里只有「自动单抽」会真实消耗祈愿券（10 张/次），默认关闭；活动结束后三项自动停止。</li>
            </ul>
          </RuleNote>
        </section>

        <section data-auto-card="qingmei" class="farm-card rounded-2xl p-4">
          <div class="mb-3 flex items-center justify-between gap-2">
            <div class="flex min-w-0 items-center gap-2.5">
              <div class="h-8 w-8 flex shrink-0 items-center justify-center rounded-lg bg-warning-soft text-warning">
                <span class="i-carbon-chemistry text-lg" />
              </div>
              <div class="flex items-center gap-1">
                <h4 class="text-sm text-ink font-bold">
                  琼酿换万金
                </h4>
                <InfoTooltip text="黑布林种子领取、三轮酿造出售与礼包补充" label="琼酿换万金说明" />
              </div>
            </div>
          </div>
          <div class="grid grid-cols-1 items-start gap-2 sm:grid-cols-2">
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.qingmei_auto_claim_seed" label="每天领黑布林种子" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.qingmei_seed_priority" label="优先补种黑布林" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.qingmei_auto_brew_sell" label="自动酿造并在分享后出售" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.qingmei_auto_buy_diamond" label="钻石买永久限购礼包" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.qingmei_auto_buy_coupon" label="点券买每日限购礼包" />
            </div>
          </div>
          <RuleNote label="琼酿换万金运行说明">
            <ul>
              <li>相关自动项默认关闭，开启后每 10 分钟检查一次。</li>
              <li>领种子按天去重；开启「优先补种黑布林」时按背包种子优先策略补种黑布林。</li>
              <li>有黑布林时自动全选投入，逐轮酿造至第 3 轮并分享，按 1.5 倍价格出售。</li>
            </ul>
          </RuleNote>
        </section>

        <section data-auto-card="mystery" class="farm-card rounded-2xl p-4">
          <div class="mb-3 flex items-center justify-between gap-2">
            <div class="flex min-w-0 items-center gap-2.5">
              <div class="h-8 w-8 flex shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
                <span class="i-carbon-store text-lg" />
              </div>
              <div class="flex items-center gap-1">
                <h4 class="text-sm text-ink font-bold">
                  神秘商人
                </h4>
                <InfoTooltip text="神秘商人货架自动购买与到货提醒" label="神秘商人说明" />
              </div>
            </div>
          </div>

          <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.mystery_shop_auto_buy" label="自动购买" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.mystery_shop_arrival_notify" label="到货提醒" />
              <InfoTooltip text="到货提醒可单独开启；购买提醒需先打开自动购买。" label="到货提醒说明" />
            </div>
            <div class="automation-setting-item sm:col-span-2">
              <BaseSwitch
                v-model="settings.automation.mystery_shop_purchase_notify"
                label="购买提醒"
                :disabled="!settings.automation.mystery_shop_auto_buy"
              />
            </div>
          </div>

          <div v-if="settings.automation.mystery_shop_auto_buy" class="mt-3 rounded-lg bg-surface2 p-3 space-y-3">
            <div class="flex items-center gap-1 text-sm text-ink font-medium">
              允许使用的货币
              <InfoTooltip text="按标价币种与余额筛选购买；提醒渠道沿用「系统设置 → 通知设置」。" label="神秘商人货币说明" />
            </div>
            <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.mystery_shop_allow_gold" label="金币" />
              </div>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.mystery_shop_allow_coupon" label="点券" />
              </div>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.mystery_shop_allow_gold_bean" label="金豆豆" />
              </div>
            </div>
          </div>
        </section>

        <section data-auto-card="kickout" class="farm-card rounded-2xl p-4">
          <div class="mb-3 flex items-center justify-between gap-2">
            <div class="flex min-w-0 items-center gap-2.5">
              <div class="h-8 w-8 flex shrink-0 items-center justify-center rounded-lg bg-warning-soft text-warning">
                <span class="i-carbon-renew text-lg" />
              </div>
              <div class="flex items-center gap-1">
                <h4 class="text-sm text-ink font-bold">
                  被顶号重登策略
                </h4>
                <InfoTooltip text="手机等端登录顶下线时的自动顶回策略（按当前账号生效）" label="被顶号重登策略说明" />
              </div>
            </div>
          </div>

          <div class="space-y-3">
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.kickoutRelogin" label="被顶号后自动顶回" />
            </div>
            <p v-if="!settings.kickoutRelogin" class="m-0 text-xs text-ink-3">
              当前手机优先：让给手机端不顶回（断线重登不受影响）。
            </p>
            <div v-else class="space-y-2">
              <div class="flex items-end gap-2">
                <BaseInput
                  :model-value="settings.kickoutDelayMinutes ?? ''"
                  label="顶回延迟（分钟）"
                  type="number"
                  min="0"
                  max="120"
                  placeholder="留空跟随系统"
                  class="min-w-0 flex-1"
                  @update:model-value="(val: string | number | undefined) => {
                    settings.kickoutDelayMinutes = val === '' || val === undefined ? null : val
                  }"
                />
                <InfoTooltip class="mb-2" text="填 0 立即顶回；留空跟随系统重登秒数。需「系统设置 → 掉线自动重登」开启且账号具备免扫码凭证。" label="顶回延迟说明" />
              </div>
            </div>
          </div>
        </section>
      </template>
    </div>

    <section v-if="scope === 'restaurant'" class="farm-card rounded-2xl p-4">
          <div class="mb-3 flex items-center justify-between gap-2">
            <div class="flex min-w-0 items-center gap-2.5">
              <div class="h-8 w-8 flex shrink-0 items-center justify-center rounded-lg bg-success-soft text-success">
                <span class="i-carbon-restaurant text-lg" />
              </div>
              <div class="flex items-center gap-1">
                <h4 class="text-sm text-ink font-bold">
                  餐厅经营自动化
                </h4>
                <InfoTooltip text="后台按周期执行补货、结算与活动领奖；手动操作请前往餐厅概览" label="餐厅经营自动化说明" />
              </div>
            </div>
          </div>
          <div class="automation-setting-item">
            <BaseSwitch v-model="settings.automation.restaurant_auto_enabled" label="开启餐厅经营自动化总开关" />
            <InfoTooltip text="总开关与下方至少一项子功能同时开启才会运行。" label="餐厅自动化总开关说明" />
          </div>

          <template v-if="settings.automation.restaurant_auto_enabled">
            <div class="mt-3 grid grid-cols-1 items-start gap-2 sm:grid-cols-2">
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.restaurant_auto_settle_orders" label="自动结算到期订单" />
              </div>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.restaurant_auto_create_orders" label="自动为空闲餐桌接单" />
              </div>
              <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.restaurant_auto_restock" label="自动补货" />
              <InfoTooltip text="消耗餐厅金币补满菜品库存，会遵守下方保底金币。" label="开关说明" />
            </div>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.restaurant_auto_clean_self_trash" label="自动清理自家垃圾" />
              </div>
          <div class="automation-setting-item">
            <BaseSwitch v-model="settings.automation.restaurant_auto_claim_tasks" label="自动领取每日和成长任务奖励" />
          </div>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.restaurant_auto_claim_open_tasks" label="自动领开业大吉任务奖励" />
              </div>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.restaurant_auto_claim_boom_tiers" label="自动领爆单计划免费奖励" />
              </div>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.restaurant_auto_place_furniture" label="自动摆放新家具" />
              </div>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.restaurant_auto_visit_friends" label="自动去好友餐厅清垃圾" />
              </div>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.restaurant_auto_recall_study" label="自动收回到期的外出学艺" />
              </div>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.restaurant_auto_replace_dish" label="自动换架更高品质菜品" />
              </div>
              <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.restaurant_auto_research" label="自动研发新菜谱" />
              <InfoTooltip text="先试菜再研发，会消耗候选食材与餐厅金币。" label="开关说明" />
            </div>
            <div class="automation-setting-item">
              <BaseSwitch v-model="settings.automation.restaurant_auto_speed_research" label="使用时钟加速在研菜谱（每轮最多一次）" />
            </div>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.restaurant_auto_use_takeout" label="自动使用小份外卖" />
              </div>
            </div>

            <div class="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <BaseInput
                v-model.number="settings.automation.restaurant_auto_interval_minutes"
                label="执行间隔（分钟）"
                type="number"
                min="1"
                max="1440"
                class="w-full"
              />
              <BaseInput
                v-model.number="settings.automation.restaurant_auto_min_gold"
                label="补货保底餐厅金币"
                type="number"
                min="0"
                class="w-full"
              />
            </div>

            <RuleNote tone="warning" label="未实机验证的社区功能（3 项默认关闭，谨慎开启）">
              <ul>
                <li>下面 3 项参考社区实现补充，未在当前版本实机命中验证，可能出现领取失败或提示异常。</li>
                <li>开启后建议先在运行日志里观察几轮，确认能正常结算再长期开启。</li>
              </ul>
            </RuleNote>
            <div class="mt-2 grid grid-cols-1 items-start gap-2 sm:grid-cols-3">
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.restaurant_auto_mooch" label="串门顺带蹭饭" />
              </div>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.restaurant_auto_claim_open_milestones" label="自动领开业里程碑" />
              </div>
              <div class="automation-setting-item">
                <BaseSwitch v-model="settings.automation.restaurant_auto_reunion_invite_claim" label="自动领相聚邀请礼" />
              </div>
            </div>

            <RuleNote label="运行与扣费说明">
              <ul>
                <li>未开店时本轮自动跳过，并在运行日志中提示原因。</li>
                <li>补货会保留「补货保底餐厅金币」，低于保底时不自动补货。</li>
                <li>好友餐厅清垃圾每轮最多拜访 5 位好友；爆单计划只自动领免费轨奖励，进阶轨需自行解锁。</li>
                <li>自动研发与自动补货会消耗餐厅金币；自动雇工属于手动操作，不在自动循环中执行。</li>
              </ul>
            </RuleNote>
          </template>
    </section>

    <div v-if="!hideSave" class="border-t border-line pt-3 space-y-2">
      <p
        v-if="scope !== 'restaurant' && !inRanch && (settings.automation.fertilizer_buy_organic || settings.automation.fertilizer_buy_normal)"
        class="text-right text-xs text-warning"
      >
        提示：保存后将立即检查并按配置自动购买化肥（会消耗游戏货币），购买结果会在保存结果之外单独展示。
      </p>
      <div class="flex justify-end gap-2">
        <BaseButton variant="primary" size="sm" :loading="saving" @click="emit('save')">
          {{ scope === 'restaurant' ? '保存餐厅自动化' : '保存自动控制' }}
        </BaseButton>
      </div>
    </div>
  </div>
</template>

<style scoped>
.automation-setting-item {
  display: flex;
  min-height: 40px;
  align-items: center;
  padding: 7px 10px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-control);
  background: color-mix(in srgb, var(--ui-surface-strong) 58%, transparent);
}

.automation-setting-item > .info-tooltip {
  margin-left: auto;
}

.auto-jump-bar {
  position: sticky;
  top: 0;
  z-index: 6;
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 6px;
  overflow-x: auto;
  padding: 7px 10px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-solid);
  box-shadow: 0 4px 14px rgb(0 0 0 / 0.04);
  scrollbar-width: none;
}

.auto-jump-bar::-webkit-scrollbar {
  display: none;
}

.auto-jump-bar__label {
  flex: none;
  margin-right: 4px;
  color: var(--ui-subtle);
  font-size: 12px;
  white-space: nowrap;
}

.auto-jump-bar__chip {
  flex: none;
  height: 26px;
  padding: 0 11px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  background: var(--ui-surface-soft);
  color: var(--ui-ink);
  font-size: 12px;
  white-space: nowrap;
  cursor: pointer;
  transition: border-color 0.15s ease, color 0.15s ease, background-color 0.15s ease;
}

.auto-jump-bar__chip:hover {
  border-color: var(--ui-primary);
  color: var(--ui-primary);
}

.auto-jump-bar__chip:focus-visible {
  outline: 2px solid var(--ui-primary);
  outline-offset: 2px;
}

.automation-card-layout {
  column-count: 2;
  column-gap: 1rem;
}

.automation-card-layout > section {
  break-inside: avoid;
  margin-bottom: 1rem;
}

.automation-card-layout--single {
  column-count: 1;
}

@media (max-width: 1279px) {
  .automation-card-layout {
    column-count: 1;
  }

}

@media (prefers-reduced-motion: reduce) {
  .auto-jump-bar__chip {
    transition: none;
  }
}
</style>
