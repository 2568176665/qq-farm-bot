<script setup lang="ts">
import { NButton } from 'naive-ui/es/button'
import { computed, nextTick, ref } from 'vue'
import { useRouter } from 'vue-router'
import { getApiErrorMessage } from '@/api'
import { useCopyFeedback } from '@/composables/useCopyFeedback'
import { useToastStore } from '@/stores/toast'
import { useUserStore } from '@/stores/user'

const router = useRouter()
const userStore = useUserStore()
const toast = useToastStore()
const { copied: tokenCopied, copy: copyText } = useCopyFeedback()

const tokenVisible = ref(false)
const loggingOut = ref(false)
const tokenCopyFailed = ref(false)
const tokenPlainInput = ref<HTMLInputElement | null>(null)

const userAvatar = computed(() => String(userStore.avatar || '').trim())
const failedUserAvatar = ref('')
const showAvatar = computed(() => !!userAvatar.value && userAvatar.value !== failedUserAvatar.value)

function handleAvatarError(event: Event) {
  failedUserAvatar.value = (event.target as HTMLImageElement).getAttribute('src') || ''
}

function selectTokenPlainText() {
  tokenPlainInput.value?.focus()
  tokenPlainInput.value?.select()
}

async function toggleTokenPlainText() {
  tokenVisible.value = !tokenVisible.value
  if (tokenVisible.value) {
    await nextTick()
    selectTokenPlainText()
  }
}

async function copyToken() {
  const tokenValue = userStore.token
  if (!tokenValue) {
    toast.warning('当前未登录，没有可复制的 Token')
    return
  }
  try {
    await copyText(tokenValue)
    tokenCopyFailed.value = false
    toast.success('Token 已复制')
  }
  catch (e) {
    console.error('复制失败', e)
    tokenCopyFailed.value = true
    tokenVisible.value = true
    toast.warning('自动复制失败，已展开完整令牌，请按 Ctrl+C 复制')
    await nextTick()
    selectTokenPlainText()
  }
}

async function handleLogout() {
  if (loggingOut.value)
    return
  loggingOut.value = true
  try {
    await userStore.logout()
    await router.replace('/login')
  }
  catch (e) {
    // userStore.logout 在 finally 中已清除本地 token，此时本地已是登出态，必须到达登录页。
    if (!userStore.token) {
      await router.replace('/login')
      toast.warning('已清除本地登录状态，请重新登录')
    }
    else {
      toast.error(getApiErrorMessage(e, '退出登录失败，请稍后重试'))
    }
  }
  finally {
    loggingOut.value = false
  }
}
</script>

<template>
  <div class="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
    <!-- 面板用户（从原侧栏移入设置） -->
    <section class="farm-card rounded-lg p-4">
      <div class="mb-3 flex items-start justify-between gap-3">
        <div class="flex items-center gap-3 min-w-0">
          <div class="h-10 w-10 flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-surface3 ring-2 ring-success/30">
            <img
              v-if="showAvatar"
              :src="userAvatar"
              alt=""
              class="h-full w-full object-cover"
              @error="handleAvatarError"
            >
            <span v-else class="i-carbon-user-avatar text-xl text-ink-3" aria-hidden="true" />
          </div>
          <div class="min-w-0">
            <h4 class="truncate text-base text-ink font-bold">
              {{ userStore.username || '面板用户' }}
            </h4>
            <p class="text-xs text-ink-3">
              面板用户 · 当前角色为超级管理员
            </p>
          </div>
        </div>
        <span class="shrink-0 rounded-lg bg-success-soft px-2.5 py-1 text-xs text-success font-medium">超级管理员</span>
      </div>
      <p class="mb-4 text-xs leading-relaxed text-ink-3">
        当前登录 Web 面板的账号与角色；修改密码可在下方「修改管理员密码」卡片操作。
      </p>
      <div class="flex items-center">
        <NButton size="small" secondary type="error" :disabled="loggingOut" @click="handleLogout">
          <span class="i-carbon-logout mr-1.5 text-sm" />
          {{ loggingOut ? '退出中…' : '退出当前账号登录' }}
        </NButton>
      </div>
    </section>

    <!-- 面板访问令牌（从原侧栏手风琴移入设置） -->
    <section v-if="userStore.token" class="farm-card rounded-lg p-4">
      <div class="mb-3 flex items-center gap-3">
        <div class="h-9 w-9 flex shrink-0 items-center justify-center rounded-lg bg-info-soft text-info">
          <span class="i-carbon-password text-xl" />
        </div>
        <div>
          <h4 class="text-base text-ink font-bold">
            面板访问令牌
          </h4>
          <p class="mt-0.5 text-xs text-ink-3">
            用于接口请求鉴权（请求头 <code>x-admin-token</code>），请勿泄露给他人
          </p>
        </div>
      </div>
      <div class="token-field" :class="{ 'is-revealed': tokenVisible }">
        <input
          v-if="tokenVisible"
          ref="tokenPlainInput"
          type="text"
          readonly
          :value="userStore.token"
          class="token-field__input"
          aria-label="完整访问令牌明文"
          @focus="selectTokenPlainText"
          @click="selectTokenPlainText"
        >
        <code v-else class="token-field__value" aria-label="已隐藏的访问令牌">••••••••••••••••</code>
        <button
          type="button"
          class="token-field__action"
          :title="tokenVisible ? '隐藏 Token' : '显示完整 Token'"
          :aria-label="tokenVisible ? '隐藏 Token' : '显示完整 Token'"
          @click="toggleTokenPlainText"
        >
          <span :class="tokenVisible ? 'i-carbon-view-off' : 'i-carbon-view'" />
        </button>
        <button
          type="button"
          class="token-field__action"
          :class="{ 'is-done': tokenCopied }"
          :title="tokenCopied ? '已复制' : '复制 Token'"
          :aria-label="tokenCopied ? '已复制' : '复制 Token'"
          @click="copyToken"
        >
          <span :class="tokenCopied ? 'i-carbon-checkmark' : 'i-carbon-copy'" />
        </button>
      </div>
      <p v-if="tokenCopyFailed && tokenVisible" class="mt-2 text-xs leading-snug text-warning">
        已显示完整令牌并选中，按 Ctrl+C（Mac 按 ⌘C）即可复制
      </p>
      <p v-else class="mt-2 text-xs text-ink-3">
        当前前端请求会自动携带此令牌；外部脚本调用 <code>/api/*</code> 时可复制使用。
      </p>
    </section>
  </div>
</template>

<style scoped>
.token-field {
  display: flex;
  min-height: 38px;
  align-items: center;
  gap: 4px;
  padding: 4px 4px 4px 12px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-control);
  background: var(--glass-input);
}

.token-field__value {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  color: var(--ui-muted);
  font-family: ui-monospace, 'Cascadia Mono', Consolas, monospace;
  font-size: 12px;
  letter-spacing: 0.04em;
  line-height: 1.45;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.token-field__input {
  min-width: 0;
  flex: 1;
  padding: 0;
  border: none;
  outline: none;
  background: transparent;
  color: var(--ui-ink);
  font-family: ui-monospace, 'Cascadia Mono', Consolas, monospace;
  font-size: 12px;
  user-select: all;
}

.token-field.is-revealed .token-field__value {
  color: var(--ui-ink);
  letter-spacing: 0;
  white-space: normal;
  word-break: break-all;
}

.token-field__action {
  display: inline-flex;
  width: 30px;
  height: 30px;
  flex: none;
  align-items: center;
  justify-content: center;
  border-radius: 7px;
  color: var(--ui-muted);
  font-size: 15px;
  transition: color 0.15s ease, background-color 0.15s ease;
}

.token-field__action:hover {
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}

.token-field__action.is-done {
  color: var(--ui-primary);
}
</style>
