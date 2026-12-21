<script setup lang="ts">
import { useIntervalFn } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import ConfirmModal from '@/components/ConfirmModal.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import {
  LOG_CACHE_LIMIT,
  type LogFilterOption,
  type LogLevel,
  LOG_EVENTS,
  LOG_LEVELS,
  LOG_MODULES,
  PARENT_MODULE_QUERY,
  SUBMODULES_BY_PARENT,
  SUBMODULE_BY_MODULE,
  SUBMODULE_BY_TAG,
  SUBMODULE_EVENTS,
  buildEventLabelMap,
  getModulePath,
  inferLogLevel,
} from '@/constants/log-filters'
import { useAccountStore } from '@/stores/account'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'
import { collapseCycles } from '@/utils/log-cycle'

// 两个页面（农场概览 / 牧场面板）共用同一套日志视图，避免两处逻辑不同步
const props = withDefaults(defineProps<{
  maxLogs?: number
  listClass?: string
  levelInSignature?: boolean
  defaultModule?: string
}>(), {
  maxLogs: 300,
  listClass: '',
  levelInSignature: false,
  defaultModule: '',
})

const statusStore = useStatusStore()
const accountStore = useAccountStore()
const toastStore = useToastStore()
const { logs: statusLogs, logFacets, realtimeConnected, realtimeLogsEnabled, logsError, logsLoading } = storeToRefs(statusStore)
const { currentAccountId } = storeToRefs(accountStore)

// 静态表覆盖源码全量取值；后端 /api/logs/facets 的真实分布再动态补齐运行时新增值
function mergeFacets(base: LogFilterOption[], facets: any[]): LogFilterOption[] {
  const out = [...base]
  const known = new Set(out.map(o => o.value))
  for (const f of facets || []) {
    const value = String(f?.value || '')
    if (!value || known.has(value)) continue
    known.add(value)
    out.push({ label: f.label || value, value, count: f.count })
  }
  return out
}
const modules = computed<LogFilterOption[]>(() => mergeFacets(LOG_MODULES, logFacets.value?.modules))
const events = computed<LogFilterOption[]>(() => mergeFacets(LOG_EVENTS, logFacets.value?.events))
const levels = LOG_LEVELS
const eventLabelMap = computed(() => {
  const map = buildEventLabelMap()
  for (const f of logFacets.value?.events || []) {
    const value = String(f?.value || '')
    if (value && !map[value]) map[value] = f.label || value
  }
  return map
})

const logContainer = ref<HTMLElement | null>(null)
const autoScroll = ref(true)
const clearingLogs = ref(false)
const showClearConfirm = ref(false)
const clearLogsError = ref('')

const filter = reactive({ module: '', submodule: '', event: '', keyword: '', level: '' })
const hasActiveLogFilter = computed(() =>
  !!(filter.module || filter.submodule || filter.event || filter.keyword || filter.level),
)

// 二级子模块选项：有父模块时跟随父模块；无父模块时展示全部子模块（去重）
// task/system 等无子模块的父模块给出「无子模块」占位并禁用，不展示空白怪选项。
const submoduleOptions = computed(() => {
  if (filter.module) {
    const list = SUBMODULES_BY_PARENT[filter.module] || []
    return list.length ? list : [{ label: '无子模块', value: '' }]
  }
  const seen = new Set<string>()
  const all: typeof LOG_MODULES = [{ label: '所有子模块', value: '' }]
  for (const list of Object.values(SUBMODULES_BY_PARENT)) {
    for (const opt of list) {
      if (!opt.value || seen.has(opt.value)) continue
      seen.add(opt.value)
      all.push(opt)
    }
  }
  return all
})
const submoduleSelectDisabled = computed(() =>
  !!filter.module && !(SUBMODULES_BY_PARENT[filter.module]?.length),
)
watch(() => filter.module, () => {
  // 父模块变化时，若当前子模块不属于新父模块则重置（同步执行，避免 change 时带着旧子模块发请求）
  if (filter.submodule && !submoduleOptions.value.some(s => s.value === filter.submodule))
    filter.submodule = ''
}, { flush: 'sync' })

// 二级子模块匹配：按 module 或 event 白名单（前端过滤，后端接口不变）
function logMatchesSubmoduleKey(log: any, key: string): boolean {
  const byModule = SUBMODULE_BY_MODULE[key]
  if (byModule && String(log?.meta?.module || '') === byModule) return true
  const byTag = SUBMODULE_BY_TAG[key]
  if (byTag && String(log?.tag || '') === byTag) return true
  const events = SUBMODULE_EVENTS[key]
  if (events && events.includes(String(log?.meta?.event || ''))) return true
  return false
}
function matchSubmodule(log: any): boolean {
  if (!filter.submodule) return true
  if (filter.module) return logMatchesSubmoduleKey(log, `${filter.module}:${filter.submodule}`)
  // 未指定父模块：跨所有父模块按子模块 value 匹配
  return Object.keys(SUBMODULE_EVENTS).concat(Object.keys(SUBMODULE_BY_MODULE))
    .some(key => key.endsWith(`:${filter.submodule}`) && logMatchesSubmoduleKey(log, key))
}

// 与后端 /api/logs 的 module 参数口径一致（含 tag 归一化），
// 保证任何来源写回 statusStore.logs 后都不会违反当前筛选胶囊。
const TAG_MODULE_MAP: Record<string, string> = {
  '农场': 'farm', '好友': 'friend', '仓库': 'warehouse',
  '牧场': 'ranch', '任务': 'task', '系统': 'system', '错误': 'system',
  'QQ机器人': 'qqbot',
}

function matchModuleFilter(log: any): boolean {
  if (!filter.module) return true
  const queryModules = (PARENT_MODULE_QUERY[filter.module] || filter.module)
    .split(',').map(s => s.trim()).filter(Boolean)
  const logModule = String(log?.meta?.module || '')
  const tagModule = TAG_MODULE_MAP[String(log?.tag || '')] || ''
  return queryModules.some(m => logModule === m || tagModule === m)
}

function matchEventFilter(log: any): boolean {
  if (!filter.event) return true
  return String(log?.meta?.event || '') === filter.event
}

function matchKeywordFilter(log: any): boolean {
  const keyword = String(filter.keyword || '').trim().toLowerCase()
  if (!keyword) return true
  const terms = keyword.split(/\s+/).filter(Boolean)
  const text = String(log?._searchText || `${log?.msg || ''} ${log?.tag || ''}`).toLowerCase()
  return terms.every(term => text.includes(term))
}

// 不在聚合前截断：逐块务农日志密集，先截断会把可聚合的原始行切掉，
// 导致聚合后实际日志远少于 maxLogs。这里取缓存的全部（最多 LOG_CACHE_LIMIT），
// 聚合完成后再由 logGroups 截到实际显示上限。
const allLogs = computed(() => {
  return [...(statusLogs.value || [])]
    .filter(matchModuleFilter)
    .filter(matchEventFilter)
    .filter(matchSubmodule)
    .filter(l => !filter.level || getLogLevel(l) === filter.level)
    .filter(matchKeywordFilter)
    .sort((a: any, b: any) => a.ts - b.ts)
})

// 等级判定与后端 filterLogs 共用 constants 里的 inferLogLevel（优先 meta.level）
const getLogLevel = inferLogLevel

function isRanchLog(log: any) {
  return log.meta?.module === 'ranch' || String(log.meta?.event || '').startsWith('ranch_') || log.tag === '牧场'
}
function getEventLabel(event?: string) {
  const key = event || ''
  return eventLabelMap.value[key] || (/[\u3400-\u9FFF]/u.test(key) ? key : '')
}

function logDateKey(log: any): string {
  const raw = String(log?.time || '')
  const d = raw ? new Date(raw.replace(' ', 'T')) : new Date()
  if (Number.isNaN(d.getTime())) return ''
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
function dateLabel(dateKey: string): string {
  const [y, m, d] = dateKey.split('-')
  if (!y || !m || !d) return dateKey
  const today = logDateKey({ time: new Date().toISOString() })
  return dateKey === today ? `今天 · ${Number(m)}月${Number(d)}日` : `${y}年${Number(m)}月${Number(d)}日`
}

interface LogGroup {
  key: string
  uid: string
  log: any
  level: LogLevel
  count: number
  firstTime: string
  logs: any[]
  dateKey: string
}
// 循环聚合纯逻辑已抽到 @/utils/log-cycle（异常步骤保留原文，非循环日志按时间插回）。
const logGroups = computed<LogGroup[]>(() => {
  const groups: LogGroup[] = []
  // 先聚合、后截断：保证显示的是 maxLogs 条「聚合后的实际日志」
  const collapsed = collapseCycles(allLogs.value).slice(-props.maxLogs)
  for (const log of collapsed) {
    const level = getLogLevel(log)
    const signature = `${props.levelInSignature ? level + '|' : ''}${log.tag}|${log.meta?.event || ''}|${String(log.msg || '').replace(/\d+/g, '#')}`
    const last = groups[groups.length - 1]
    if (last && last.key === signature) {
      last.count += 1
      last.log = log
      last.logs.push(log)
      continue
    }
    groups.push({ key: signature, uid: `${log.ts}|${signature}`, log, level, count: 1, firstTime: log.time, logs: [log], dateKey: logDateKey(log) })
  }
  return groups
})

// 跨天分隔：每个 group 前判断日期是否变化
function showDateDivider(index: number): boolean {
  if (index === 0) return true
  const cur = logGroups.value[index]
  const prev = logGroups.value[index - 1]
  return !!cur && !!prev && cur.dateKey !== prev.dateKey
}

const expandedGroups = reactive<Record<string, boolean>>({})
function toggleGroup(key: string) { expandedGroups[key] = !expandedGroups[key] }

// 关键词输入即筛（防抖 300ms）；下拉、回车、清空胶囊、切账号立即触发时必须取消未执行的防抖 timer。
let keywordTimer: ReturnType<typeof setTimeout> | undefined
function cancelKeywordTimer() {
  if (keywordTimer) {
    clearTimeout(keywordTimer)
    keywordTimer = undefined
  }
}
watch(() => filter.keyword, () => {
  cancelKeywordTimer()
  keywordTimer = setTimeout(() => {
    keywordTimer = undefined
    loadLogs(true)
  }, 300)
})

interface ActiveFilterChip { key: keyof typeof filter, label: string }
const activeFilterChips = computed<ActiveFilterChip[]>(() => {
  const chips: ActiveFilterChip[] = []
  if (filter.module) chips.push({ key: 'module', label: `模块：${modules.value.find((m: LogFilterOption) => m.value === filter.module)?.label || filter.module}` })
  if (filter.submodule) chips.push({ key: 'submodule', label: `子模块：${submoduleOptions.value.find((s: LogFilterOption) => s.value === filter.submodule)?.label || filter.submodule}` })
  if (filter.event) chips.push({ key: 'event', label: `事件：${events.value.find((e: LogFilterOption) => e.value === filter.event)?.label || filter.event}` })
  if (filter.level) chips.push({ key: 'level', label: `等级：${levels.find(l => l.value === filter.level)?.label || filter.level}` })
  if (filter.keyword) chips.push({ key: 'keyword', label: `关键词：${filter.keyword}` })
  return chips
})
function removeFilter(key: keyof typeof filter) {
  cancelKeywordTimer()
  filter[key] = ''
  loadLogs(true)
}
function clearAllLogFilters() {
  cancelKeywordTimer()
  filter.module = ''
  filter.submodule = ''
  filter.event = ''
  filter.keyword = ''
  filter.level = ''
  loadLogs(true)
}

async function loadLogs(force = false): Promise<boolean> {
  if (!currentAccountId.value) return false
  if (force || hasActiveLogFilter.value || !realtimeConnected.value) {
    // 子模块是事件级归类：对 byEvents 型子模块不传 event 给后端，改为拉全量后前端过滤
    const submoduleKey = `${filter.module}:${filter.submodule}`
    const byEvents = filter.submodule && (
      SUBMODULE_EVENTS[submoduleKey]
      || (!filter.module && Object.keys(SUBMODULE_EVENTS).some(k => k.endsWith(`:${filter.submodule}`)))
    )
    return await statusStore.fetchLogs(currentAccountId.value, {
      // 拉满缓存冗余，保证聚合前有足够原始行；聚合后再截到 maxLogs
      limit: LOG_CACHE_LIMIT,
      module: filter.module ? (PARENT_MODULE_QUERY[filter.module] || filter.module) : undefined,
      event: filter.event && !byEvents ? filter.event : undefined,
      keyword: filter.keyword || undefined,
      // 等级统一走后端 level（读 meta.level），前端 getLogLevel 同源兜底
      level: filter.level || undefined,
    })
  }
  return true
}
function onLogFilterChange() { cancelKeywordTimer(); loadLogs(true) }
function onLogSearchTrigger() { cancelKeywordTimer(); loadLogs(true) }

watch(currentAccountId, async () => {
  // 强制重拉：否则「所有模块 + 实时连接」时 loadLogs 不会走 HTTP，
  // 切账号后列表停留在旧账号数据 / 部分 WS 推送上，小号会只显示农场日志
  cancelKeywordTimer()
  showClearConfirm.value = false
  clearLogsError.value = ''
  await loadLogs(true)
  scrollToBottom()
})
watch(hasActiveLogFilter, (enabled) => {
  statusStore.setRealtimeLogsEnabled(!enabled)
})

function onLogScroll(e: Event) {
  const el = e.target as HTMLElement
  if (!el) return
  autoScroll.value = el.scrollHeight - el.scrollTop - el.clientHeight < 50
}

function openClearConfirm() {
  clearLogsError.value = ''
  showClearConfirm.value = true
}
function closeClearConfirm() {
  if (clearingLogs.value) return
  showClearConfirm.value = false
  clearLogsError.value = ''
}

async function clearLogs() {
  if (!currentAccountId.value || clearingLogs.value) return
  cancelKeywordTimer()
  const accountId = String(currentAccountId.value)
  clearingLogs.value = true
  clearLogsError.value = ''
  try {
    const { data } = await api.delete('/api/logs', {
      skipErrorToast: true,
      headers: { 'x-account-id': accountId },
    } as any)
    if (data?.ok) {
      showClearConfirm.value = false
      clearLogsError.value = ''
      toastStore.success('日志已清空')
      if (String(currentAccountId.value || '') === accountId)
        await loadLogs(true)
    } else {
      const message = getApiErrorMessage(data, '未知错误')
      clearLogsError.value = message
      toastStore.error(`清空失败：${message}`)
      // 保留确认弹窗不关闭，用户可直接点击「重试清空」。
    }
  } catch (e: any) {
    const message = getApiErrorMessage(e, '请求失败')
    clearLogsError.value = message
    toastStore.error(`清空失败：${message}`)
  } finally {
    clearingLogs.value = false
  }
}

let logScrollFrame: number | undefined
function scheduleLogScroll(force = false) {
  nextTick(() => {
    if (!logContainer.value || (!force && !autoScroll.value) || logScrollFrame !== undefined) return
    logScrollFrame = window.requestAnimationFrame(() => {
      if (logContainer.value) logContainer.value.scrollTop = logContainer.value.scrollHeight
      logScrollFrame = undefined
    })
  })
}
watch(allLogs, () => { scheduleLogScroll() })
function scrollToBottom() { scheduleLogScroll(true) }

onMounted(async () => {
  // 农牧场页面各自默认筛选对应模块；用户手动删除胶囊后当前保持，
  // 但下次切换页面（组件重新挂载）或换账号会重新套用默认筛选。
  if (props.defaultModule) filter.module = props.defaultModule
  const filteredBefore = !realtimeLogsEnabled.value
  statusStore.setRealtimeLogsEnabled(!hasActiveLogFilter.value)
  await statusStore.fetchLogFacets()
  await loadLogs(filteredBefore)
  scrollToBottom()
})
onBeforeUnmount(() => {
  cancelKeywordTimer()
  if (logScrollFrame !== undefined) window.cancelAnimationFrame(logScrollFrame)
})
// 10 秒轮询始终携带当前筛选参数拉取，本地 allLogs 再做一次兜底过滤。
useIntervalFn(() => { loadLogs(true) }, 10000)

function formatLogTime(timeStr: string) {
  if (!timeStr) return ''
  const parts = String(timeStr).split(' ')
  return parts.length > 1 ? parts[1] : timeStr
}
</script>

<template>
  <div class="run-log-panel flex min-h-0 flex-1 flex-col">
    <div class="mb-4 flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
      <h3 class="flex shrink-0 items-center gap-2 whitespace-nowrap text-lg font-bold">
        <span class="i-carbon-document" /> <span>运行日志</span>
      </h3>

      <div class="run-log-filters">
        <BaseSelect v-model="filter.module" :options="modules" @change="onLogFilterChange" />
        <BaseSelect v-model="filter.submodule" :options="submoduleOptions" :disabled="submoduleSelectDisabled" @change="onLogFilterChange" />
        <BaseSelect v-model="filter.event" :options="events" @change="onLogFilterChange" />
        <BaseSelect v-model="filter.level" :options="levels" @change="onLogFilterChange" />
        <BaseInput v-model="filter.keyword" placeholder="关键词" clearable @keyup.enter="onLogSearchTrigger" @clear="onLogSearchTrigger" />
        <div class="run-log-filters__buttons">
          <BaseButton variant="primary" class="run-log-filters__icon" title="搜索日志" aria-label="搜索日志" @click="onLogSearchTrigger">
            <span class="i-carbon-search" />
          </BaseButton>
          <BaseButton variant="secondary" title="清空当前账号全部日志（不受筛选影响）" aria-label="清空日志" :loading="clearingLogs" @click="openClearConfirm">
            <template #icon><span class="i-carbon-trash-can" /></template>
            清空日志
          </BaseButton>
        </div>
      </div>
    </div>

    <div v-if="activeFilterChips.length" class="run-log-chips">
      <span class="text-ink-3">筛选中</span>
      <button v-for="chip in activeFilterChips" :key="chip.key" class="run-log-chip" :title="`移除筛选：${chip.label}`" @click="removeFilter(chip.key)">
        {{ chip.label }} <span class="opacity-60">×</span>
      </button>
      <button class="run-log-chip-clear" @click="clearAllLogFilters">清除全部</button>
    </div>

    <div v-if="logsError" class="run-log-error" role="alert">
      <span class="run-log-error__text">筛选结果加载失败：{{ logsError }}（当前显示的是上次结果）</span>
      <BaseButton size="sm" variant="secondary" :loading="logsLoading" @click="onLogSearchTrigger">重试</BaseButton>
    </div>

    <div class="run-log-list" :class="listClass">
      <div ref="logContainer" class="run-log-scroll" @scroll="onLogScroll">
        <div v-if="!allLogs.length" class="py-8 text-center text-ink-3">暂无日志</div>
        <template v-for="(group, index) in logGroups" :key="group.uid">
          <div v-if="showDateDivider(index)" class="run-log-date">{{ dateLabel(group.dateKey) }}</div>
          <div class="log-row" :class="[`log-row--${group.level}`, { 'log-row--ranch': isRanchLog(group.log) }]">
            <span class="log-row__time">{{ formatLogTime(group.log.time) }}</span>
            <span class="log-row__tag">{{ getModulePath(group.log) }}</span>
            <span class="log-row__body">
              <span v-if="getEventLabel(group.log.meta?.event)" class="log-row__event">{{ getEventLabel(group.log.meta.event) }}</span>
              <span class="log-row__msg">{{ group.log.msg }}</span>
              <button v-if="group.count > 1" class="log-row__repeat" :title="`${formatLogTime(group.firstTime)} 起重复 ${group.count} 次`" @click="toggleGroup(group.uid)">
                ×{{ group.count }} · {{ expandedGroups[group.uid] ? '收起' : '展开' }}
              </button>
            </span>
          </div>
          <div v-if="group.count > 1 && expandedGroups[group.uid]" class="run-log-expanded">
            <div v-for="(sub, si) in group.logs" :key="si" class="run-log-expanded__row">
              <span class="log-row__time">{{ formatLogTime(sub.time) }}</span>
              <span class="run-log-expanded__path">{{ getModulePath(sub) }}</span>
              <span class="log-row__msg">{{ getEventLabel(sub.meta?.event) }} {{ sub.msg }}</span>
            </div>
          </div>
        </template>
      </div>
      <button v-if="!autoScroll && allLogs.length" class="run-log-to-latest" title="回到最新日志" @click="scrollToBottom">
        <span class="i-carbon-arrow-down" /> 回到最新
      </button>
    </div>

    <ConfirmModal
      :show="showClearConfirm"
      title="确认清空运行日志？"
      message="将删除当前账号的全部服务端运行日志（不受当前筛选影响，包括未筛选部分），不可恢复。"
      :confirm-text="clearLogsError ? '重试清空' : '确认清空'"
      cancel-text="取消"
      type="danger"
      :loading="clearingLogs"
      @confirm="clearLogs"
      @cancel="closeClearConfirm"
    />
  </div>
</template>

<style scoped>
.run-log-filters { display: grid; min-width: 0; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.run-log-filters__buttons { display: flex; grid-column: 1 / -1; justify-content: flex-end; gap: 8px; }
.run-log-filters__icon { width: 38px; min-width: 38px; height: 38px; padding: 0 !important; }
@media (min-width: 640px) {
  .run-log-filters { grid-template-columns: repeat(5, minmax(0, 8rem)) auto; align-items: center; }
  .run-log-filters__buttons { grid-column: auto; }
}
.run-log-chips { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-bottom: 10px; font-size: 12px; }
.run-log-chip { border-radius: 9999px; padding: 3px 9px; font-size: 12px; background: color-mix(in srgb, var(--ui-primary) 12%, transparent); color: var(--ui-primary); }
.run-log-chip-clear { margin-left: 4px; font-size: 12px; color: var(--ui-primary); }
.run-log-error { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 10px; padding: 8px 12px; border: 1px solid color-mix(in srgb, var(--ui-danger) 30%, transparent); border-radius: 8px; background: color-mix(in srgb, var(--ui-danger-soft) 75%, transparent); font-size: 12px; color: var(--ui-danger); }
.run-log-error__text { min-width: 0; flex: 1; overflow-wrap: anywhere; }
.run-log-scroll { min-height: 0; height: 100%; overflow-y: auto; padding: 6px; border-radius: var(--ui-radius-control); background: var(--ui-surface-soft); font-size: 13px; line-height: 1.55; }
.run-log-list { position: relative; min-height: 0; }
.run-log-date { padding: 6px 10px 4px; color: var(--ui-subtle); font-size: 11px; font-weight: 600; }
.log-row { display: grid; grid-template-columns: auto auto minmax(0, 1fr); align-items: baseline; gap: 10px; padding: 5px 8px 5px 10px; border-left: 3px solid transparent; border-radius: 6px; content-visibility: auto; contain-intrinsic-size: auto 28px; }
.log-row + .log-row { margin-top: 2px; }
.log-row__time { color: var(--ui-subtle); font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 12px; white-space: nowrap; user-select: none; }
.log-row__tag { min-width: 2.5em; color: var(--ui-muted); font-size: 12px; font-weight: var(--fw-600); white-space: nowrap; }
.log-row__body { min-width: 0; color: var(--ui-ink); overflow-wrap: anywhere; }
.log-row__event { margin-right: 6px; color: var(--ui-muted); font-size: 12px; }
.log-row__event::after { margin-left: 6px; color: var(--ui-subtle); content: '·'; }
.log-row__repeat { display: inline-block; margin-left: 8px; padding: 0 6px; border-radius: 999px; background: var(--ui-surface-strong); color: var(--ui-muted); font-size: 11px; white-space: nowrap; cursor: pointer; }
.log-row__repeat:hover { color: var(--ui-primary); }
.run-log-expanded { margin: 0 8px 6px 40px; padding: 6px 8px; border-radius: 6px; background: color-mix(in srgb, var(--ui-surface-strong) 60%, transparent); }
.run-log-expanded__row { display: flex; gap: 10px; padding: 2px 0; font-size: 12px; }
.run-log-expanded__path { color: var(--ui-muted); white-space: nowrap; }
.log-row--success { border-left-color: var(--ui-primary); }
.log-row--success.log-row--ranch { border-left-color: var(--ui-violet); }
.log-row--warn { border-left-color: var(--ui-warning); background: color-mix(in srgb, var(--ui-warning-soft) 70%, transparent); }
.log-row--warn .log-row__tag { color: var(--ui-warning); }
.log-row--error { border-left-color: var(--ui-danger); background: color-mix(in srgb, var(--ui-danger-soft) 80%, transparent); }
.log-row--error .log-row__tag, .log-row--error .log-row__msg { color: var(--ui-danger); }
.run-log-to-latest { position: absolute; right: 16px; bottom: 14px; display: flex; align-items: center; gap: 4px; padding: 5px 12px; border-radius: 999px; font-size: 12px; color: var(--ui-ink); background: color-mix(in srgb, var(--ui-surface-strong) 82%, transparent); border: 1px solid var(--ui-border); backdrop-filter: blur(4px); }
.run-log-to-latest:hover { background: var(--ui-surface-strong); }
@media (max-width: 640px) {
  .log-row { grid-template-columns: auto minmax(0, 1fr); gap: 2px 8px; }
  .log-row__body { grid-column: 1 / -1; }
  .run-log-expanded { margin-left: 8px; }
}
</style>
