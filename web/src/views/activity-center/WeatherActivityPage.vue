<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import ActivityHeader from '@/components/activity/ActivityHeader.vue'
import ActivityShell from '@/components/activity/ActivityShell.vue'
import { WeatherActivityView } from '@/components/activity/gameplays/weather'
import { useAccountStore } from '@/stores/account'
import { useActivityCenterStore } from '@/stores/activity-center'
import { useActivityClock } from './useActivityClock'

const emit = defineEmits<{ back: [] }>()
const accountStore = useAccountStore()
const activityStore = useActivityCenterStore()
const { currentAccountId } = storeToRefs(accountStore)
const { weather, loading, error, actionError, notice, noticeType, pendingActions, weatherFriendsLoading, weatherFriendsError, weatherFriendInspectingGid } = storeToRefs(activityStore)
const { remaining } = useActivityClock()
const remainingText = remaining(computed(() => weather.value?.endTime))

const dismissedBanner = ref('')
const bannerText = computed(() => actionError.value || error.value || notice.value || '')
watch(bannerText, (text) => {
  if (!text)
    dismissedBanner.value = ''
})

function closeBanner() {
  dismissedBanner.value = bannerText.value
  activityStore.clearActionMessages()
}

function accountId() {
  return String(currentAccountId.value || '')
}
async function refreshActivity() {
  const id = accountId()
  if (!id)
    return
  dismissedBanner.value = ''
  await activityStore.loadDetails(id, 'weather')
  await activityStore.loadWeatherFriends(id)
}
</script>

<template>
  <ActivityShell theme="day">
    <div class="activity-center">
      <ActivityHeader
        :title="weather?.title || '雨落成诗'"
        :remaining="remainingText"
        :balance="weather?.balances.known ? (weather.balances.badge || '0') : '--'"
        :currency-image="weather?.badge.image"
        :currency-name="weather?.badge.name || '雷电徽章'"
        :loading="loading"
        show-refresh
        @back="emit('back')"
        @refresh="refreshActivity"
      />
      <div
        v-if="bannerText && dismissedBanner !== bannerText"
        class="activity-message"
        :class="{ success: !!notice && noticeType === 'success' && !error && !actionError }"
        role="status"
      >
        <span>{{ bannerText }}</span>
        <div class="activity-message__actions">
          <button v-if="error" type="button" :disabled="loading" @click="refreshActivity">
            重试
          </button>
          <button type="button" aria-label="关闭提示" title="关闭" @click="closeBanner">
            × 关闭
          </button>
        </div>
      </div>
      <main class="activity-content gameplay-content">
        <div v-if="!currentAccountId" class="picker-state weather-detail-state">
          <div class="i-carbon-user-avatar" />
          <strong>请先选择账号</strong>
          <span>选择账号后查看天气活动</span>
        </div>
        <div v-else-if="loading && !weather" class="picker-state weather-detail-state">
          <div class="activity-spinner picker-spinner" />
          <strong>正在加载天气活动…</strong>
        </div>
        <div v-else-if="!weather" class="picker-state weather-detail-state">
          <div class="i-carbon-warning-alt" />
          <strong>天气活动加载失败</strong>
          <span>{{ error || '暂未读取到天气活动数据，请稍后重试' }}</span>
          <button type="button" :disabled="loading" @click="refreshActivity">
            重新加载
          </button>
        </div>
        <WeatherActivityView
          v-else
          :activity="weather"
          :pending-research="pendingActions.lightWeatherResearch"
          :pending-buy="pendingActions.buyWeatherBottle"
          :pending-collect="pendingActions.collectWeatherBottle"
          :pending-summon="pendingActions.summonWeatherRain"
          :inspecting-gid="weatherFriendInspectingGid"
          :loading-friends="weatherFriendsLoading"
          :friends-error="weatherFriendsError"
          @light="activityStore.lightWeatherResearch(accountId(), $event)"
          @buy="activityStore.buyWeatherBottle(accountId(), 1)"
          @inspect="activityStore.inspectWeatherFriend(accountId(), $event)"
          @collect="activityStore.collectWeatherBottle(accountId(), $event)"
          @summon="activityStore.summonWeatherRain(accountId())"
          @refresh-friends="activityStore.loadWeatherFriends(accountId())"
        />
      </main>
    </div>
  </ActivityShell>
</template>

<style scoped>
.activity-message__actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: 6px;
}
.weather-detail-state {
  min-height: 60vh;
}
</style>
