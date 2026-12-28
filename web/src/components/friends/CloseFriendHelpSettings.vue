<script setup lang="ts">
import type { CloseHelpAutomationConfig } from './close-help-l4'
import { storeToRefs } from 'pinia'
import { ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useAccountStore } from '@/stores/account'
import { useToastStore } from '@/stores/toast'
import { CLOSE_HELP_HARVEST_KEY, CLOSE_HELP_PLANT_KEY } from './close-help-l4'

const accountStore = useAccountStore()
const toast = useToastStore()
const { currentAccountId } = storeToRefs(accountStore)

const harvestEnabled = ref(false)
const plantEnabled = ref(false)
const loading = ref(false)
const saving = ref(false)
const loadError = ref('')

let loadSeq = 0

async function loadSettings() {
  const accountId = String(currentAccountId.value || '')
  const seq = ++loadSeq
  harvestEnabled.value = false
  plantEnabled.value = false
  loadError.value = ''
  if (!accountId)
    return
  loading.value = true
  try {
    const { data } = await api.get('/api/settings', { headers: { 'x-account-id': accountId } })
    if (seq !== loadSeq)
      return
    const automation: CloseHelpAutomationConfig = data?.data?.automation || {}
    harvestEnabled.value = automation[CLOSE_HELP_HARVEST_KEY] === true
    plantEnabled.value = automation[CLOSE_HELP_PLANT_KEY] === true
  }
  catch (error: unknown) {
    if (seq !== loadSeq)
      return
    loadError.value = getApiErrorMessage(error, '读取密友帮收帮种设置失败')
  }
  finally {
    if (seq === loadSeq)
      loading.value = false
  }
}

async function saveSwitch(key: typeof CLOSE_HELP_HARVEST_KEY | typeof CLOSE_HELP_PLANT_KEY, value: boolean | undefined) {
  const accountId = String(currentAccountId.value || '')
  if (!accountId || saving.value) {
    // 保存中或未选账号时不落盘，恢复真实开关态。
    void loadSettings()
    return
  }
  const prevHarvest = harvestEnabled.value
  const prevPlant = plantEnabled.value
  const nextHarvest = key === CLOSE_HELP_HARVEST_KEY ? value === true : prevHarvest
  const nextPlant = key === CLOSE_HELP_PLANT_KEY ? value === true : prevPlant
  harvestEnabled.value = nextHarvest
  plantEnabled.value = nextPlant
  saving.value = true
  try {
    const { data } = await api.post('/api/settings/save', {
      automation: {
        [CLOSE_HELP_HARVEST_KEY]: nextHarvest,
        [CLOSE_HELP_PLANT_KEY]: nextPlant,
      },
    }, { headers: { 'x-account-id': accountId }, timeout: 15000 })
    if (!data?.ok)
      throw new Error(getApiErrorMessage(data, '保存失败'))
    toast.success('密友帮收帮种设置已保存')
  }
  catch (error: unknown) {
    harvestEnabled.value = prevHarvest
    plantEnabled.value = prevPlant
    toast.error(getApiErrorMessage(error, '密友帮收帮种设置保存失败'))
  }
  finally {
    saving.value = false
  }
}

watch(currentAccountId, () => {
  void loadSettings()
}, { immediate: true })
</script>

<template>
  <section class="farm-card space-y-3 border border-surface3 rounded-2xl p-4">
    <div class="flex items-center gap-2 text-ink-2 font-semibold">
      <span class="i-carbon-favorite text-success" />
      <h3 class="m-0 text-base font-semibold">
        密友帮收帮种
      </h3>
    </div>
    <p class="m-0 text-xs text-ink-3 leading-relaxed">
      仅对密友关系等级 ≥ 4 且对方未关闭权限的好友生效；自动帮收帮种随好友巡查一起执行，并遵守好友夜间静默、好友黑名单与不偷名单。
      帮种会消耗自己背包里的种子。两个开关默认关闭，最终资格以服务端 CheckCanHelp 判定为准。
    </p>
    <div class="flex flex-wrap items-center gap-x-8 gap-y-2">
      <BaseSwitch
        :model-value="harvestEnabled"
        :disabled="loading || saving || !currentAccountId"
        label="密友4级自动帮收"
        @update:model-value="(value: boolean | undefined) => saveSwitch(CLOSE_HELP_HARVEST_KEY, value)"
      />
      <BaseSwitch
        :model-value="plantEnabled"
        :disabled="loading || saving || !currentAccountId"
        label="密友4级自动帮种（用背包种子）"
        @update:model-value="(value: boolean | undefined) => saveSwitch(CLOSE_HELP_PLANT_KEY, value)"
      />
    </div>
    <p v-if="loadError" class="m-0 text-xs text-danger">
      {{ loadError }}
      <button type="button" class="ml-2 underline" @click="loadSettings">
        重试
      </button>
    </p>
  </section>
</template>
