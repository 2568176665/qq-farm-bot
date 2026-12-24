<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { NModal } from 'naive-ui/es/modal'
import { NCard } from 'naive-ui/es/card'
// embedded=true 时不再自带卡片外框与标题，由父级 SettingsSection 提供，
// 避免「卡片套卡片」的双层边框与重复标题。
withDefaults(defineProps<{ embedded?: boolean }>(), { embedded: false })
import api, { getApiErrorMessage } from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'

const loading = ref(false)
const loaded = ref(false)
const saving = ref(false)
const testing = ref(false)
const message = ref('')
const error = ref('')
const loadError = ref('')
const testTo = ref('')
const savedSnapshot = ref('')
const testConfirmOpen = ref(false)

const form = ref({
  host: 'smtp.qq.com',
  port: 465,
  secure: true,
  user: '',
  fromName: 'QQ农场 Bot',
  pass: '',
  hasPass: false,
})

const PRESETS = [
  { label: 'QQ 邮箱', host: 'smtp.qq.com', port: 465, secure: true },
  { label: '163 邮箱', host: 'smtp.163.com', port: 465, secure: true },
  { label: '126 邮箱', host: 'smtp.126.com', port: 465, secure: true },
  { label: '腾讯企业邮', host: 'smtp.exmail.qq.com', port: 465, secure: true },
  { label: 'Gmail', host: 'smtp.gmail.com', port: 465, secure: true },
]

function currentSnapshot(): string {
  return JSON.stringify({
    host: form.value.host.trim(),
    port: Number(form.value.port) || 465,
    secure: form.value.secure,
    user: form.value.user.trim(),
    fromName: form.value.fromName.trim(),
    hasPass: form.value.hasPass,
    newPass: Boolean(form.value.pass.trim()),
  })
}

const isDirty = computed(() => loaded.value && currentSnapshot() !== savedSnapshot.value)

function applyPreset(preset: typeof PRESETS[number]) {
  if (!loaded.value || saving.value)
    return
  form.value.host = preset.host
  form.value.port = preset.port
  form.value.secure = preset.secure
}

async function load() {
  if (loading.value)
    return
  loading.value = true
  error.value = ''
  loadError.value = ''
  try {
    const { data } = await api.get('/api/admin/smtp', { skipErrorToast: true } as any)
    if (data?.ok && data.data) {
      form.value = { ...form.value, ...data.data, pass: '' }
      testTo.value = form.value.user || ''
      loaded.value = true
      savedSnapshot.value = currentSnapshot()
    }
    else {
      loadError.value = getApiErrorMessage(data, '读取 SMTP 配置失败')
      if (loaded.value)
        error.value = loadError.value
    }
  }
  catch (e: any) {
    loadError.value = getApiErrorMessage(e, '读取 SMTP 配置失败')
    if (loaded.value)
      error.value = loadError.value
  }
  finally {
    loading.value = false
  }
}

async function save(): Promise<boolean> {
  if (!loaded.value || saving.value)
    return false
  saving.value = true
  message.value = ''
  error.value = ''
  try {
    const payload: any = {
      host: form.value.host.trim(),
      port: Number(form.value.port) || 465,
      secure: form.value.secure,
      user: form.value.user.trim(),
      fromName: form.value.fromName.trim(),
    }
    // 留空表示沿用已保存的授权码：后端拿到遮罩值回写会把真密码冲掉，所以不传。
    if (form.value.pass.trim())
      payload.pass = form.value.pass.trim()
    const { data } = await api.post('/api/admin/smtp', payload, { skipErrorToast: true } as any)
    if (data?.ok) {
      form.value = { ...form.value, ...data.data, pass: '' }
      savedSnapshot.value = currentSnapshot()
      message.value = data.message || 'SMTP 配置已保存'
      return true
    }
    else {
      error.value = getApiErrorMessage(data, '保存失败')
    }
  }
  catch (e: any) {
    error.value = getApiErrorMessage(e, '保存失败')
  }
  finally {
    saving.value = false
  }
  return false
}

async function runTest() {
  testing.value = true
  message.value = ''
  error.value = ''
  try {
    const { data } = await api.post('/api/admin/smtp/test', { to: testTo.value.trim() }, { skipErrorToast: true } as any)
    if (data?.ok)
      message.value = data.message || '测试邮件已发送'
    else
      error.value = getApiErrorMessage(data, '发送失败')
  }
  catch (e: any) {
    error.value = getApiErrorMessage(e, '发送失败')
  }
  finally {
    testing.value = false
  }
}

async function sendTest() {
  if (!loaded.value || testing.value || saving.value)
    return
  if (!testTo.value.trim()) {
    error.value = '请填写测试收件邮箱'
    return
  }
  // 后端 /api/admin/smtp/test 只读取服务端已保存的 SMTP 配置（body 仅取收件人 to）。
  if (isDirty.value) {
    testConfirmOpen.value = true
    return
  }
  await runTest()
}

async function testSavedOnly() {
  if (testing.value || saving.value)
    return
  testConfirmOpen.value = false
  await runTest()
}

async function saveThenTest() {
  if (testing.value || saving.value)
    return
  const ok = await save()
  if (ok) {
    testConfirmOpen.value = false
    await runTest()
  }
}

onMounted(load)
</script>

<template>
  <section :class="embedded ? '' : 'farm-card rounded-lg p-4'">
    <div v-if="!embedded" class="mb-4 flex items-start gap-3">
      <div class="h-9 w-9 flex shrink-0 items-center justify-center rounded-lg bg-success-soft text-success">
        <span class="i-carbon-email text-xl" />
      </div>
      <div>
        <h4 class="text-base text-ink font-bold">
          邮件服务（SMTP）
        </h4>
        <p class="mt-0.5 text-xs text-ink-3">
          全局发件配置，所有「邮箱」推送渠道都使用这里的发件邮箱。
        </p>
      </div>
    </div>

    <div class="mb-3 flex flex-wrap gap-2">
      <button
        v-for="preset in PRESETS"
        :key="preset.host"
        type="button"
        :disabled="!loaded || saving"
        class="rounded-md border border-line px-2.5 py-1 text-xs text-ink-2 hover:border-success hover:text-success disabled:cursor-not-allowed disabled:opacity-50"
        @click="applyPreset(preset)"
      >
        {{ preset.label }}
      </button>
    </div>

    <div v-if="loading && !loaded" class="py-4 text-center text-sm text-ink-3">
      加载中…
    </div>
    <div
      v-else-if="!loaded"
      role="alert"
      class="rounded-md border border-danger/30 bg-danger-soft px-4 py-4 text-sm text-danger"
    >
      <p class="font-medium">
        SMTP 配置加载失败，未加载成功前不可保存或测试。
      </p>
      <p class="mt-1 text-xs">
        {{ loadError || error || '读取 SMTP 配置失败' }}
      </p>
      <BaseButton class="mt-3" variant="secondary" size="sm" :loading="loading" @click="load">
        重试加载
      </BaseButton>
    </div>
    <div v-else class="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
      <BaseInput v-model="form.host" label="SMTP 服务器" type="text" placeholder="smtp.qq.com" :disabled="!loaded" />
      <BaseInput v-model.number="form.port" label="端口" type="number" placeholder="465" :disabled="!loaded" />
      <BaseInput v-model="form.user" label="发件邮箱" type="text" placeholder="your@qq.com" :disabled="!loaded" />
      <BaseInput
        v-model="form.pass"
        :label="form.hasPass ? '授权码（留空则不修改）' : '授权码 / 密码'"
        type="password"
        placeholder="邮箱客户端授权码，不是登录密码"
        :disabled="!loaded"
      />
      <BaseInput v-model="form.fromName" label="发件人名称" type="text" placeholder="QQ农场 Bot" :disabled="!loaded" />
      <div class="flex items-end pb-1">
        <BaseSwitch v-model="form.secure" label="SSL 加密（465 端口开启）" :disabled="!loaded" />
      </div>
    </div>

    <p class="mt-2 text-xs text-ink-3 leading-relaxed">
      QQ / 163 邮箱需要在网页端开启 SMTP 服务并生成“授权码”；587 端口请关闭 SSL。
    </p>

    <div v-if="message" class="mt-3 rounded-md bg-success-soft px-3 py-2 text-xs text-success">
      {{ message }}
    </div>
    <div v-if="error && loaded" class="mt-3 rounded-md bg-danger-soft px-3 py-2 text-xs text-danger" role="alert">
      {{ error }}
    </div>

    <div class="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-3">
      <div class="flex flex-wrap items-center gap-2">
        <BaseInput v-model="testTo" placeholder="测试收件邮箱" type="text" :disabled="!loaded || testing" />
        <BaseButton variant="secondary" size="sm" :loading="testing" :disabled="!loaded || saving" @click="sendTest">
          发送测试邮件
        </BaseButton>
        <span class="text-xs text-ink-3">测试基于已保存配置</span>
      </div>
      <BaseButton variant="primary" size="sm" :loading="saving" :disabled="!loaded || testing" @click="save">
        保存 SMTP
      </BaseButton>
    </div>

    <NModal :show="testConfirmOpen" :close-on-esc="!saving && !testing" :mask-closable="!saving && !testing" @update:show="v => { if (!v && !saving && !testing) testConfirmOpen = false }">
      <NCard
        class="w-[min(440px,calc(100vw-32px))]"
        role="dialog"
        aria-modal="true"
        title="SMTP 配置有未保存修改"
        :bordered="false"
        size="medium"
      >
        <p class="m-0 text-sm leading-relaxed">
          测试基于服务端已保存配置，当前未保存修改不会生效（上方填写的收件邮箱仍会作为本次收件人）。你可以选择先保存再测试，或仅测试已保存配置。
        </p>
        <p v-if="error" role="alert" class="mt-3 text-xs text-danger">
          {{ error }}
        </p>
        <template #footer>
          <div class="flex flex-wrap justify-end gap-2">
            <BaseButton variant="ghost" size="sm" :disabled="saving || testing" @click="testConfirmOpen = false">
              取消
            </BaseButton>
            <BaseButton variant="secondary" size="sm" :loading="testing" :disabled="saving" @click="testSavedOnly">
              仅测已保存配置
            </BaseButton>
            <BaseButton variant="primary" size="sm" :loading="saving" :disabled="testing" @click="saveThenTest">
              先保存再测试
            </BaseButton>
          </div>
        </template>
      </NCard>
    </NModal>
  </section>
</template>
