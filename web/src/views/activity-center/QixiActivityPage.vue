<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import ActivityHeader from '@/components/activity/ActivityHeader.vue'
import ActivityShell from '@/components/activity/ActivityShell.vue'
import QixiActivityView from '@/components/activity/gameplays/qixi/QixiActivityView.vue'
import { useAccountStore } from '@/stores/account'
import { useActivityCenterStore } from '@/stores/activity-center'
import { useFriendStore } from '@/stores/friend'
import { useActivityClock } from './useActivityClock'

const emit = defineEmits<{ back: [] }>()
const accountStore = useAccountStore()
const activityStore = useActivityCenterStore()
const friendStore = useFriendStore()
const { currentAccountId } = storeToRefs(accountStore)
const { qixi, loading, error, actionError, notice, noticeType, pendingActions } = storeToRefs(activityStore)
const { friends, loading: friendsLoading, friendsError } = storeToRefs(friendStore)
const { remaining } = useActivityClock()
const remainingText = remaining(computed(() => qixi.value?.endTime))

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
function refreshActivity() {
  return activityStore.loadDetails(accountId(), 'qixi')
}
function refreshFriends() {
  if (currentAccountId.value)
    return friendStore.fetchFriends(String(currentAccountId.value), true)
}
</script>

<template>
  <ActivityShell theme="day">
    <div class="activity-center">
      <ActivityHeader
        :title="qixi?.title || '鹊桥寄情'"
        :remaining="remainingText"
        :balance="qixi?.balances.known ? (qixi.balances.feather || '0') : '--'"
        :currency-image="qixi?.feather.image"
        :currency-name="qixi?.feather.name || '鹊羽'"
        :loading="loading"
        show-refresh
        @back="emit('back')"
        @refresh="refreshActivity"
      />
      <div v-if="!currentAccountId" class="activity-state detail-state">
        <strong>请先选择账号</strong><span>活动数据按当前账号加载</span>
      </div>
      <div v-else-if="loading && !qixi" class="activity-state detail-state">
        <div class="activity-spinner" /><strong>正在加载鹊桥活动</strong>
      </div>
      <template v-else>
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
          <QixiActivityView
            :activity="qixi"
            :friends="friends"
            :friends-loading="friendsLoading"
            :friends-error="friendsError"
            :pending-bridge="pendingActions.claimQixiBridge"
            :pending-gift="pendingActions.giftQixiSachet"
            @claim-bridge="activityStore.claimQixiBridgeRewards(accountId())"
            @gift="activityStore.giftQixiSachet(accountId(), $event)"
            @refresh-friends="refreshFriends"
          />
        </main>
      </template>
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
</style>
