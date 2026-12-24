<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import AutomationSettingsForm from '@/components/settings/AutomationSettingsForm.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { useUnsavedEditGuard } from '@/composables/useUnsavedEditGuard'
import { useAccountStore } from '@/stores/account'
import { useSettingStore } from '@/stores/setting'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'

// 牧场的自动化开关与养殖策略独立成页，避免和农场账号设置混在一起。
const fertilizerLandTypeOptions = [
  { label: '蓝晶土地', value: 'blue-crystal' },
  { label: '紫金土地', value: 'purple-gold' },
  { label: '金土地', value: 'gold' },
  { label: '黑土地', value: 'black' },
  { label: '红土地', value: 'red' },
  { label: '普通土地', value: 'normal' },
]

const fertilizerOptions = [
  { label: '普通 + 有机', value: 'both' },
  { label: '智能施肥', value: 'smart' },
  { label: '仅有机化肥', value: 'organic' },
  { label: '仅普通化肥', value: 'normal' },
  { label: '不施肥', value: 'none' },
]

const accountStore = useAccountStore()
const settingStore = useSettingStore()
const toast = useToastStore()
const { currentAccountId } = storeToRefs(accountStore)
const { currentAccountConnected } = storeToRefs(useStatusStore())
const { settings, loading: settingsLoading, loadedAccountId } = storeToRefs(settingStore)

const model = ref<any>({})
const ranchAnimalOptions = ref<Array<{ value: number, label: string, kind: string }>>([])
const animalOptionsLoading = ref(false)
const animalOptionsError = ref('')
const saving = ref(false)
const error = ref('')
const baselineSnapshot = ref('')
const modelAccountId = ref('')
const draftCache = new Map<string, any>()
const serverSettingsChanged = ref(false)
const draftNotice = ref('')

function stableSerialize(value: unknown): string {
  if (value === null || typeof value !== 'object')
    return JSON.stringify(value)
  if (Array.isArray(value))
    return `[${value.map(stableSerialize).join(',')}]`
  const entries = Object.keys(value as Record<string, unknown>)
    .toSorted()
    .map(key => `${JSON.stringify(key)}:${stableSerialize((value as Record<string, unknown>)[key])}`)
  return `{${entries.join(',')}}`
}

function modelDirtyFor(accountId: string): boolean {
  return !!accountId && modelAccountId.value === accountId
    && Object.keys(model.value).length > 0
    && stableSerialize(model.value) !== baselineSnapshot.value
}
const isDirty = computed(() => modelDirtyFor(String(currentAccountId.value || '')))
useUnsavedEditGuard(isDirty, { guardRoute: true, guardReload: true })

const ready = computed(() => !!currentAccountId.value && loadedAccountId.value === currentAccountId.value)
const needsAnimalOptions = computed(() => {
  const auto = model.value.automation
  return auto?.ranch_strategy === 'preferred' || (auto?.ranch_strategy === 'bag_priority' && auto.ranch_bag_fallback === 'preferred')
})
const waitingForAnimalOptions = computed(() => needsAnimalOptions.value && !ranchAnimalOptions.value.length)

/** 只把牧场相关开关交给后端，避免整份账号配置被覆盖。 */
function ranchAutomationOnly(automation: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(automation || {}).filter(([key]) => key.startsWith('ranch_') || key.startsWith('rare_shop_')))
}

function syncFromStore() {
  serverSettingsChanged.value = false
  draftNotice.value = ''
  if (!settings.value) {
    model.value = {}
    modelAccountId.value = ''
    baselineSnapshot.value = ''
    return
  }
  const next = JSON.parse(JSON.stringify(settings.value))
  next.automation = { ...next.automation }
  model.value = next
  modelAccountId.value = String(currentAccountId.value || '')
  baselineSnapshot.value = stableSerialize(model.value)
}

/** 放弃本地草稿，主动载入服务器最新配置。 */
function discardDraftAndReload() {
  draftCache.delete(String(currentAccountId.value || ''))
  syncFromStore()
}

function showError(cause: unknown, fallback: string) {
  error.value = getApiErrorMessage(cause, fallback)
}

async function load() {
  error.value = ''
  const accountId = currentAccountId.value
  if (!accountId)
    return
  try {
    const loaded = await settingStore.fetchSettings(accountId)
    if (accountId !== currentAccountId.value)
      return
    if (!loaded)
      throw new Error('牧场策略读取失败')
    if (accountId !== currentAccountId.value)
      return
    const cached = draftCache.get(accountId)
    if (cached) {
      draftCache.delete(accountId)
      syncFromStore()
      model.value = cached
      modelAccountId.value = accountId
      draftNotice.value = '已恢复你在此账号未保存的策略修改（尚未保存）'
    }
    else {
      syncFromStore()
    }
  }
  catch (cause) {
    showError(cause, '牧场策略读取失败')
  }
}

watch(currentAccountId, (accountId, previousId) => {
  // 切账号不直接丢草稿：按账号缓存未保存草稿，切回时自动恢复并给出提示。
  if (previousId && previousId !== accountId && modelDirtyFor(previousId))
    draftCache.set(previousId, JSON.parse(JSON.stringify(model.value)))
  model.value = {}
  modelAccountId.value = ''
  baselineSnapshot.value = ''
  serverSettingsChanged.value = false
  draftNotice.value = ''
  void load()
  if (accountId && !ranchAnimalOptions.value.length)
    void loadAnimalOptions()
}, { immediate: true })

watch(settings, () => {
  if (!ready.value || saving.value)
    return
  if (!isDirty.value)
    syncFromStore()
  else
    serverSettingsChanged.value = true
})

async function loadAnimalOptions() {
  if (animalOptionsLoading.value)
    return
  animalOptionsLoading.value = true
  animalOptionsError.value = ''
  try {
    const { data } = await api.get('/api/ranch/automation-options', { skipErrorToast: true } as any)
    if (!data?.ok || !Array.isArray(data.data) || !data.data.length)
      throw new Error(getApiErrorMessage(data, '牧场动物选项读取失败'))
    ranchAnimalOptions.value = data.data
  }
  catch (cause) {
    animalOptionsError.value = getApiErrorMessage(cause, '牧场动物选项读取失败')
  }
  finally {
    animalOptionsLoading.value = false
  }
}

async function save() {
  const accountId = currentAccountId.value
  if (!accountId || saving.value || !ready.value || waitingForAnimalOptions.value)
    return
  saving.value = true
  error.value = ''
  try {
    const result = await settingStore.saveSettings(accountId, { automation: ranchAutomationOnly(model.value.automation) })
    if (accountId !== currentAccountId.value)
      return
    if (!result.ok)
      throw new Error(result.error || '保存失败')
    syncFromStore()
    toast.success('牧场策略已保存')
  }
  catch (cause) {
    showError(cause, '牧场策略保存失败')
  }
  finally {
    saving.value = false
  }
}
</script>

<template>
  <div class="page-stack flex flex-col gap-4">
    <EmptyState v-if="!currentAccountId" title="请先选择账号" description="在左侧选择账号后配置牧场自动化与养殖策略" icon="i-carbon-user-avatar" />
    <template v-else>
      <div v-if="isDirty || draftNotice || serverSettingsChanged" class="flex flex-col gap-2">
        <div v-if="serverSettingsChanged" class="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning" role="status">
          <span>服务器配置已更新，你的未保存修改已保留</span>
          <BaseButton variant="secondary" size="sm" :disabled="saving" @click="discardDraftAndReload">
            放弃草稿并重载最新配置
          </BaseButton>
        </div>
        <div v-else-if="draftNotice || isDirty" class="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-info-soft px-3 py-2 text-xs text-ink-2" role="status">
          <span>{{ draftNotice || '当前有尚未保存的修改' }}</span>
          <BaseButton variant="text" size="sm" :disabled="saving" @click="discardDraftAndReload">
            放弃草稿并重载最新配置
          </BaseButton>
        </div>
      </div>
      <p v-if="error" class="text-sm text-danger" role="alert">
        {{ error }}
      </p>
      <p v-if="settingsLoading" class="py-8 text-center text-sm text-ink-3" role="status">
        <span class="i-carbon-circle-dash mx-auto mb-2 inline-block animate-spin text-2xl" />
        加载中…
      </p>
      <BaseButton v-else-if="!ready" variant="secondary" size="sm" @click="load">
        重新读取策略
      </BaseButton>
      <template v-else>
        <AutomationSettingsForm
          v-model="model"
          in-ranch
          panel="strategy"
          hide-save
          :ranch-animal-options="ranchAnimalOptions"
          :ranch-animal-options-loading="animalOptionsLoading"
          :ranch-animal-options-error="animalOptionsError"
          :account-id="currentAccountId"
          :connected="currentAccountConnected"
          :saving="saving"
          :fertilizer-land-type-options="fertilizerLandTypeOptions"
          :fertilizer-options="fertilizerOptions"
          @save="save"
          @reload-animals="loadAnimalOptions"
        />
        <AutomationSettingsForm
          v-model="model"
          in-ranch
          panel="automation"
          hide-save
          :saving="saving"
          :fertilizer-land-type-options="fertilizerLandTypeOptions"
          :fertilizer-options="fertilizerOptions"
          @save="save"
        />
        <div class="flex flex-wrap items-center justify-end gap-3">
          <span class="text-xs" :class="isDirty ? 'text-warning font-medium' : 'text-ink-3'">
            {{ isDirty ? '有未保存的修改' : '配置已保存，未做修改' }}
          </span>
          <BaseButton variant="primary" size="sm" :loading="saving" :disabled="!isDirty || waitingForAnimalOptions" @click="save">
            {{ isDirty ? '保存牧场策略' : '已保存（无修改）' }}
          </BaseButton>
        </div>
      </template>
    </template>
  </div>
</template>
