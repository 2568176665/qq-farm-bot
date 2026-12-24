<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import ActivityShell from '@/components/activity/ActivityShell.vue'
import { ChuanshuPassTab } from '@/components/activity/gameplays/chuanshu'
import { useAccountStore } from '@/stores/account'
import { useTravelStore } from '@/stores/travel'

/** 活动「川蜀纪行」只保留战令 pass；宠物旅行是长期玩法，已移到「个人 → 宠物 → 旅行」。 */
const emit = defineEmits<{ back: [] }>()

const router = useRouter()
const accountStore = useAccountStore()
const travelStore = useTravelStore()
const { currentAccountId } = storeToRefs(accountStore)
const { pass, passLoading, error, pending } = storeToRefs(travelStore)

const now = ref(Math.floor(Date.now() / 1000))

function accountId() {
  return String(currentAccountId.value || '')
}

const remainingText = computed(() => {
  const end = pass.value?.endTime ?? 0
  if (!end)
    return ''
  const left = end - now.value
  if (left <= 0)
    return '活动已结束'
  const days = Math.floor(left / 86400)
  const hours = Math.floor((left % 86400) / 3600)
  return days > 0 ? `剩余 ${days} 天 ${hours} 小时` : `剩余 ${hours} 小时`
})

const pendingMap = computed<Record<string, boolean>>(() => pending.value ?? {})

async function refresh() {
  const id = accountId()
  if (!id)
    return
  await travelStore.loadPass(id)
}

const navItems = [
  { key: 'pass', label: '战令', current: true, travelTab: '' },
  { key: 'trip', label: '宠物旅行', current: false, travelTab: 'trip' },
  { key: 'map', label: '同游地图', current: false, travelTab: 'map' },
  { key: 'memory', label: '明信片纪念', current: false, travelTab: 'memory' },
] as const

function openFeature(item: typeof navItems[number]) {
  if (item.current || !item.travelTab)
    return
  void router.push({
    path: '/personal',
    query: { tab: 'pet', sub: 'travel', travelTab: item.travelTab },
  })
}

let timer: ReturnType<typeof setInterval> | null = null
onMounted(() => {
  refresh()
  timer = setInterval(() => {
    now.value = Math.floor(Date.now() / 1000)
  }, 30000)
})
onUnmounted(() => {
  if (timer)
    clearInterval(timer)
})

function claimPass() {
  travelStore.claimPass(accountId())
}
</script>

<template>
  <ActivityShell theme="day">
    <div class="chuanshu">
      <header class="chuanshu__head">
        <button type="button" class="chuanshu__back" aria-label="返回" @click="emit('back')">
          <span />
        </button>
        <div class="chuanshu__title">
          <h1>川蜀纪行</h1>
          <p>{{ remainingText || '川蜀纪行战令进行中' }}</p>
        </div>
        <button type="button" class="chuanshu__refresh" :disabled="passLoading" @click="refresh">
          {{ passLoading ? '刷新中…' : '刷新' }}
        </button>
      </header>

      <nav class="chuanshu__nav" aria-label="川蜀玩法导航">
        <div class="chuanshu__nav-items">
          <button
            v-for="item in navItems"
            :key="item.key"
            type="button"
            class="chuanshu__nav-btn"
            :class="{ 'chuanshu__nav-btn--current': item.current }"
            :aria-current="item.current ? 'page' : undefined"
            @click="openFeature(item)"
          >
            {{ item.label }}
          </button>
        </div>
        <p class="chuanshu__nav-tip">
          宠物旅行已升级为长期玩法，位于「个人 → 宠物 → 旅行」，战令仍保留在本页。
        </p>
      </nav>

      <div v-if="!currentAccountId" class="chuanshu__state">
        请先选择账号
      </div>
      <div v-else-if="passLoading && !pass" class="chuanshu__state">
        正在读取川蜀纪行战令…
      </div>
      <div v-else-if="!pass" class="chuanshu__state chuanshu__state--error">
        <span>{{ error || '暂未获取到战令数据' }}</span>
        <button type="button" :disabled="passLoading" @click="refresh">
          {{ passLoading ? '重试中…' : '重试' }}
        </button>
      </div>

      <main v-else-if="pass" class="chuanshu__body">
        <ChuanshuPassTab
          :pass="pass"
          :pending="pendingMap.claimPass"
          @claim="claimPass"
        />
      </main>
    </div>
  </ActivityShell>
</template>

<style scoped>
.chuanshu {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: color-mix(in srgb, var(--ui-bg-soft) 62%, var(--ui-surface-solid));
}
.chuanshu__head {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 18px 10px;
}
.chuanshu__back {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  flex: none;
  border: 1px solid var(--ui-border);
  border-radius: 9px;
  background: var(--ui-surface-solid);
  cursor: pointer;
}
.chuanshu__back span {
  width: 8px;
  height: 8px;
  margin-left: 3px;
  border-left: 1.6px solid var(--ui-ink);
  border-bottom: 1.6px solid var(--ui-ink);
  transform: rotate(45deg);
}
.chuanshu__back:hover {
  border-color: var(--ui-border-strong);
}
.chuanshu__title {
  flex: 1;
  min-width: 0;
}
.chuanshu__title h1 {
  margin: 0;
  font-size: 17px;
  font-weight: 700;
  color: var(--ui-ink);
}
.chuanshu__title p {
  margin: 2px 0 0;
  font-size: 11.5px;
  color: var(--ui-muted);
}
.chuanshu__refresh {
  padding: 6px 14px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  font-size: 11.5px;
  color: var(--ui-muted);
  background: var(--ui-surface-solid);
  cursor: pointer;
}
.chuanshu__refresh:hover:not(:disabled) {
  color: var(--ui-ink);
  border-color: var(--ui-border-strong);
}
.chuanshu__nav {
  margin: 4px 18px 0;
  padding: 12px 14px;
  border: 1px solid color-mix(in srgb, #c96a35 36%, var(--ui-border));
  border-radius: var(--ui-radius-card);
  background: color-mix(in srgb, #fbeee2 55%, var(--ui-surface-solid));
}
.chuanshu__nav-items {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}
.chuanshu__nav-btn {
  padding: 8px 10px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ui-ink);
  background: var(--ui-surface-solid);
  cursor: pointer;
}
.chuanshu__nav-btn:hover {
  border-color: #c96a35;
  color: #c96a35;
}
.chuanshu__nav-btn--current {
  border-color: #c96a35;
  color: #fff;
  background: #c96a35;
  cursor: default;
}
.chuanshu__nav-btn--current:hover {
  color: #fff;
}
.chuanshu__nav-tip {
  margin: 8px 0 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--ui-muted);
}
.chuanshu__body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 14px 18px 20px;
}
.chuanshu__state {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  font-size: 12.5px;
  color: var(--ui-muted);
}
.chuanshu__state--error {
  color: var(--ui-danger);
}
.chuanshu__state button {
  padding: 5px 14px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  font-size: 11.5px;
  color: var(--ui-ink);
  background: var(--ui-surface-solid);
  cursor: pointer;
}
@media (max-width: 720px) {
  .chuanshu__head {
    padding: 12px 12px 8px;
  }
  .chuanshu__nav {
    margin: 4px 12px 0;
    padding: 10px;
  }
  .chuanshu__nav-items {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .chuanshu__body {
    padding: 12px 12px 18px;
  }
}
</style>
