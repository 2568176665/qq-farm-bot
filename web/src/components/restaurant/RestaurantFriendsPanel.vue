<script setup lang="ts">
import { ref, watch } from 'vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import { useRestaurantStore } from '@/stores/restaurant'
import { useToastStore } from '@/stores/toast'

const store = useRestaurantStore()
const toast = useToastStore()

const visitorGid = ref('')
const visitorView = ref<any>(null)
const visitorLoading = ref(false)

watch(() => store.accountId, () => {
  visitorView.value = null
})

async function fetchVisitor() {
  const gid = visitorGid.value.trim()
  if (!gid || !store.accountId)
    return
  visitorLoading.value = true
  try {
    const res = await store.runAction('visitor', '/api/restaurant/visit-friend', { hostGid: gid })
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
        <BaseInput v-model="visitorGid" placeholder="输入好友 GID" class="w-48" />
        <BaseButton variant="primary" :loading="visitorLoading" @click="fetchVisitor">
          进入并清理
        </BaseButton>
      </div>
      <div v-if="visitorView" class="mt-3 border border-info-border rounded-xl px-3 py-2 text-xs text-ink-2">
        好友 {{ visitorView.hostGid }}：清垃圾 {{ visitorView.cleanedCount || 0 }} 个，+{{ visitorView.expGain || 0 }} 餐厅经验
      </div>
    </section>
  </div>
</template>
