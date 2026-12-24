<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import { useAccountStore } from '@/stores/account'
import { useUserStore } from '@/stores/user'

interface Rules { title: string, paragraphs: string[] }
interface WireField { field: number, wireType: number, bytes: number }
interface Child {
  activityId: string
  title: string
  startTime: number
  endTime: number
  active: boolean
  rules: Rules | null
  bodyFields: WireField[]
}
interface SnowVillage {
  activityId: string
  groupId: string
  title: string
  serverTime: number
  startTime: number
  endTime: number
  active: boolean
  rules: Rules
  children: Child[]
  bodyFields: WireField[]
  readOnly: boolean
  note: string
  started: number
}

const props = defineProps<{ activityId?: string }>()
const emit = defineEmits<{ back: [] }>()
const accounts = useAccountStore()
const user = useUserStore()
const path = '/api/activity-center/snow-village'
const state = ref<SnowVillage | null>(null)
const error = ref('')
const loading = ref(false)
const account = computed(() => String(accounts.currentAccountId || ''))
const now = computed(() => state.value?.serverTime || Math.floor(Date.now() / 1000))
const formatter = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'Asia/Shanghai',
})
function date(seconds: number) {
  if (!seconds)
    return ''
  const d = new Date(seconds * 1000)
  return Number.isFinite(d.getTime()) ? formatter.format(d) : ''
}
function period(start: number, end: number) {
  if (start && end)
    return `${date(start)} - ${date(end)}`
  if (start)
    return `${date(start)} 开始`
  if (end)
    return `${date(end)} 结束`
  return '活动时间待定'
}
function statusText(active: boolean, start: number) {
  if (active)
    return '进行中'
  if (start && start > now.value)
    return '未开始'
  return '已结束'
}
function fieldsText(fields: WireField[]) {
  return fields.map(field => `#${field.field}（wire ${field.wireType}，${field.bytes} 字节）`).join('、')
}
let scope = 0

async function load() {
  const id = account.value
  const version = scope
  if (!id || !user.token || loading.value)
    return
  loading.value = true
  error.value = ''
  const options = {
    headers: { 'x-account-id': id },
    timeout: 25000,
    skipErrorToast: true,
    params: { activityId: props.activityId || undefined },
  } as any
  try {
    const { data } = await api.get(path, options)
    if (scope !== version)
      return
    if (!data.ok || !data.data)
      throw new Error(data.error || '暂时无法读取活动')
    state.value = data.data
  }
  catch (reason) {
    if (scope === version)
      error.value = getApiErrorMessage(reason, '读取失败，请稍后刷新')
  }
  finally {
    if (scope === version)
      loading.value = false
  }
}

function clear() {
  scope++
  state.value = null
  error.value = ''
  loading.value = false
}
watch([account, () => user.token], clear, { flush: 'sync' })
watch(() => props.activityId, () => {
  clear()
  void load()
}, { immediate: true })
onBeforeUnmount(() => {
  scope++
})
</script>

<template>
  <section class="snow-village">
    <header>
      <button type="button" @click="emit('back')">
        <span class="i-carbon-chevron-left" />活动
      </button>
      <h1>{{ state?.title || '雪乡围炉' }}</h1>
      <button type="button" :disabled="loading || !account" @click="load()">
        {{ loading ? '刷新中' : '刷新' }}
      </button>
    </header>
    <main>
      <p v-if="!account">
        请先选择账号
      </p>
      <p v-else-if="error" role="alert">
        {{ error }}
      </p>
      <p v-else-if="loading && !state" role="status">
        正在读取活动…
      </p>
      <template v-if="state">
        <div class="summary">
          <span class="badge" :class="{ active: state.active }">
            {{ statusText(state.active, state.startTime) }}
          </span>
          <div>
            <h2>{{ state.title }}</h2>
            <p>{{ period(state.startTime, state.endTime) }}</p>
          </div>
        </div>
        <div class="guide-card" role="note">
          <strong>雪乡围炉详情请在游戏内参与与操作，本面板提供活动规则与时间参考</strong>
          <p>当前活动为展示参考模式，具体奖励领取与玩法操作请前往游戏内对应活动页面。</p>
        </div>
        <details v-if="state.rules?.paragraphs?.length" class="rules-card" open>
          <summary>{{ state.rules.title || '活动规则说明' }}</summary>
          <p v-for="(line, i) in state.rules.paragraphs" :key="i">
            {{ line }}
          </p>
        </details>
        <div v-if="state.children.length" class="group">
          <h3>活动阶段与分项说明</h3>
          <div v-for="child in state.children" :key="child.activityId" class="row">
            <div>
              <strong>{{ child.title }}</strong>
              <p>{{ period(child.startTime, child.endTime) }}</p>
              <details v-if="child.rules?.paragraphs?.length" open>
                <summary>{{ child.rules.title || '活动说明' }}</summary>
                <p v-for="(line, i) in child.rules.paragraphs" :key="i">
                  {{ line }}
                </p>
              </details>
            </div>
            <span class="child-state">{{ statusText(child.active, child.startTime) }}</span>
          </div>
        </div>
        <details class="debug-details">
          <summary>技术调试信息（普通玩家无需查看）</summary>
          <div class="debug-body">
            <p>
              活动 ID {{ state.activityId }}<template v-if="state.groupId && state.groupId !== state.activityId">
                / 组 ID {{ state.groupId }}
              </template>
            </p>
            <p v-if="state.note">
              原始备注：{{ state.note }}
            </p>
            <div v-for="child in state.children" :key="`debug-${child.activityId}`" class="debug-child">
              <p>{{ child.title }} · 子活动 ID {{ child.activityId }}</p>
              <p v-if="child.bodyFields.length">
                未定义字段：{{ fieldsText(child.bodyFields) }}
              </p>
            </div>
            <p><strong>协议字段探测</strong></p>
            <p v-if="state.bodyFields.length">
              活动数据体中当前协议未定义的字段：{{ fieldsText(state.bodyFields) }}
            </p>
            <p v-else>
              未发现当前协议未定义的字段
            </p>
          </div>
        </details>
      </template>
    </main>
  </section>
</template>

<style scoped>
.snow-village {
  height: 100%;
  overflow: auto;
  color: var(--ui-ink);
  background: var(--ui-bg);
  border-radius: var(--ui-radius-card);
}
header {
  position: sticky;
  top: 0;
  background: var(--ui-surface-strong);
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  border-bottom: 1px solid var(--ui-border);
  padding: 6px 14px;
}
h1 {
  font-size: 17px;
  font-weight: 600;
}
h2 {
  font-size: 20px;
  font-weight: 650;
}
h3 {
  margin: 14px 0 0;
  font-size: 14px;
  font-weight: 650;
  color: var(--ui-ink);
}
header button {
  min-height: 44px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  color: var(--ui-primary);
}
header button:first-child {
  justify-self: start;
}
header button:last-child {
  justify-self: end;
}
main {
  max-width: 700px;
  margin: auto;
  padding: 12px 16px 40px;
}
.summary,
.row {
  display: flex;
  gap: 16px;
  align-items: center;
  padding: 15px 0;
}
.summary {
  align-items: flex-start;
}
.badge {
  flex-shrink: 0;
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 650;
  color: var(--ui-muted);
  background: var(--ui-bg-soft);
}
.badge.active {
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}
p,
small,
.row span {
  font-size: 14px;
  line-height: 1.6;
  color: var(--ui-muted);
}
p[role='alert'] {
  color: var(--ui-danger);
}
.guide-card {
  margin: 4px 0 14px;
  padding: 14px 16px;
  border: 1px solid rgba(201, 154, 71, 0.3);
  border-radius: var(--ui-radius-card);
  background: var(--ui-warning-soft);
}
.guide-card strong {
  color: #8a5b12;
  font-size: 14px;
}
.guide-card p {
  margin: 6px 0 0;
  color: #7c6742;
  font-size: 13px;
}
.rules-card,
.debug-details {
  margin: 10px 0;
  padding: 6px 16px 12px;
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface);
}
.debug-details {
  margin-top: 18px;
  color: var(--ui-muted);
}
.debug-body {
  padding-bottom: 6px;
}
.debug-child p {
  font-size: 12px;
}
.group {
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface);
  padding: 0 16px;
  margin-bottom: 8px;
}
.row {
  justify-content: space-between;
  align-items: flex-start;
}
.row > div {
  min-width: 0;
}
.row > strong,
.row > div > strong {
  overflow-wrap: anywhere;
}
.row > span {
  flex-shrink: 0;
}
.row + .row {
  border-top: 1px solid var(--ui-border);
}
.child-state {
  font-size: 12px;
  color: var(--ui-muted);
}
details {
  margin: 3px 0;
}
summary {
  cursor: pointer;
  padding: 8px 0;
  color: var(--ui-primary);
  font-size: 13px;
}
</style>
