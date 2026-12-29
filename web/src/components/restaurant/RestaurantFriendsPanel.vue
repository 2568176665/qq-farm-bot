<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import { useFriendStore } from '@/stores/friend'
import { useRestaurantStore } from '@/stores/restaurant'
import { useToastStore } from '@/stores/toast'

const store = useRestaurantStore()
const friends = useFriendStore()
const toast = useToastStore()

const visitorGid = ref('')
const validGid = computed(() => /^[1-9]\d*$/.test(visitorGid.value.trim()))
const visitorView = ref<any>(null)
const visitorLoading = ref(false)

watch(() => store.accountId, (id) => {
  visitorGid.value = ''
  visitorView.value = null
  if (id && !friends.friends.length)
    void friends.fetchFriendsCache(id)
}, { immediate: true })

async function fetchVisitor() {
  const gid = visitorGid.value.trim()
  const account = store.accountId
  if (!validGid.value || !account)
    return
  visitorLoading.value = true
  try {
    const res = await store.runAction('visitor', '/api/restaurant/visit-friend', { hostGid: gid })
    if (account !== store.accountId)
      return
    visitorView.value = res
    if (res)
      toast.success(`已清好友餐厅垃圾 ${res.cleanedCount || 0} 个`)
    else if (store.actionError)
      toast.error(store.actionError)
  }
  finally {
    visitorLoading.value = false
  }
}
</script>

<template>
  <div class="personal-panel">
    <section class="farm-card rounded-2xl p-4">
      <h3 class="text-sm text-ink font-bold">
        好友餐厅串门清垃圾
      </h3>
      <p class="mt-1 text-xs text-ink-3">
        前往好友餐厅清理垃圾可获得餐厅经验（每位好友每日奖励次数有限，清理不消耗道具）。
      </p>
      <div class="mt-3 flex flex-wrap items-center gap-2">
        <select v-if="friends.friends.length" v-model="visitorGid" aria-label="选择好友" class="max-w-full border border-line rounded-lg bg-surface1 p-2 text-sm text-ink">
          <option value="">
            选择好友
          </option>
          <option v-for="friend in friends.friends" :key="friend.gid" :value="String(friend.gid)">
            {{ friend.name }}（{{ friend.gid }}）
          </option>
        </select>
        <BaseButton variant="secondary" :loading="friends.loading" @click="friends.fetchFriends(store.accountId)">
          {{ friends.friends.length ? '刷新好友' : '加载好友' }}
        </BaseButton>
        <BaseInput v-model="visitorGid" placeholder="输入好友 GID" class="w-48" />
        <BaseButton variant="primary" :disabled="!validGid" :loading="visitorLoading" @click="fetchVisitor">
          进入并清理
        </BaseButton>
      </div>
      <p v-if="friends.friendsListState === 'error'" class="mt-2 text-xs text-danger">
        {{ friends.friendsError }}
      </p>
      <p v-else-if="friends.friendsListState === 'ready' && !friends.friends.length" class="mt-2 text-xs text-ink-3">
        暂无好友，可手动输入 GID。
      </p>
      <div v-if="visitorView" class="mt-3 border border-info-border rounded-xl px-3 py-2 text-xs text-ink-2">
        好友 {{ visitorView.hostGid }}：清垃圾 {{ visitorView.cleanedCount || 0 }} 个，+{{ visitorView.expGain || 0 }} 餐厅经验
      </div>
    </section>
  </div>
</template>
