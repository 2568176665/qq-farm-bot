<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import api, { getApiErrorMessage } from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BrandMark from '@/components/ui/BrandMark.vue'
import { useUserStore } from '@/stores/user'

declare const __APP_VERSION__: string

const PASSWORD_RULE_HINT = '密码至少 6 位，需包含大写字母、小写字母、数字、特殊符号中的至少两类'
const DEFAULT_LOCKOUT_MS = 15 * 60 * 1000

const userStore = useUserStore()
const route = useRoute()
const router = useRouter()
const appVersion = __APP_VERSION__
const gameVersion = ref('')
const wxGameVersion = ref('')
const username = ref('')
const password = ref('')
const error = ref('')
const success = ref('')
const loading = ref(false)
const lockoutRemaining = ref(0)
const rateLimitRemaining = ref(0)
const lockoutUntilMs = ref(0)
const rateLimitUntilMs = ref(0)
const isLockoutMessage = ref(false)
const isRateLimitMessage = ref(false)

const needsPasswordChange = ref(false)
const passwordUpdated = ref(false)
const newPassword = ref('')
const confirmPassword = ref('')
const passwordSaving = ref(false)
let countdownTimer: ReturnType<typeof setInterval> | null = null

function getSafeRedirectTarget(): string {
  const raw = route.query.redirect
  const value = String(Array.isArray(raw) ? raw[0] ?? '' : raw ?? '').trim()
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\'))
    return '/'
  if (value === '/login' || value.startsWith('/login?') || value.startsWith('/login#'))
    return '/'
  return value
}

// 与 core/src/models/auth-security.ts 的 validatePasswordStrength 保持一致。
function validatePasswordStrength(pwd: string): string {
  if (pwd.length < 6)
    return '密码长度至少6位'
  if (pwd.length > 128)
    return '密码长度不能超过128位'
  let typeCount = 0
  if (/[a-z]/.test(pwd))
    typeCount++
  if (/[A-Z]/.test(pwd))
    typeCount++
  if (/\d/.test(pwd))
    typeCount++
  if (/[!@#$%^&*(),.?":{}|<>_\-+=[\]\\;'/`~]/.test(pwd))
    typeCount++
  if (typeCount < 2)
    return '密码必须包含大写字母、小写字母、数字、特殊符号中的至少两种'
  if (['password', '123456', 'qwerty', 'abc123', '111111', '000000'].includes(pwd.toLowerCase()))
    return '密码过于简单，请使用更复杂的密码'
  return ''
}

function formatLockDuration(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds))
  const minutes = Math.floor(total / 60)
  const rest = total % 60
  return minutes > 0 ? `${minutes} 分 ${rest} 秒` : `${rest} 秒`
}

function stopCountdownTimer() {
  if (countdownTimer !== null) {
    clearInterval(countdownTimer)
    countdownTimer = null
  }
}

function tickCountdowns() {
  const now = Date.now()
  if (lockoutUntilMs.value > 0) {
    lockoutRemaining.value = Math.max(0, Math.ceil((lockoutUntilMs.value - now) / 1000))
    if (lockoutRemaining.value <= 0) {
      lockoutUntilMs.value = 0
      lockoutRemaining.value = 0
      if (isLockoutMessage.value) {
        error.value = ''
        isLockoutMessage.value = false
      }
    }
  }
  if (rateLimitUntilMs.value > 0) {
    rateLimitRemaining.value = Math.max(0, Math.ceil((rateLimitUntilMs.value - now) / 1000))
    if (rateLimitRemaining.value <= 0) {
      rateLimitUntilMs.value = 0
      rateLimitRemaining.value = 0
      if (isRateLimitMessage.value) {
        error.value = ''
        isRateLimitMessage.value = false
      }
    }
  }
  if (lockoutRemaining.value <= 0 && rateLimitRemaining.value <= 0)
    stopCountdownTimer()
}

function startCountdownTimer() {
  if (countdownTimer === null)
    countdownTimer = setInterval(tickCountdowns, 1000)
}

function clearCountdowns() {
  lockoutUntilMs.value = 0
  rateLimitUntilMs.value = 0
  lockoutRemaining.value = 0
  rateLimitRemaining.value = 0
  isLockoutMessage.value = false
  isRateLimitMessage.value = false
  stopCountdownTimer()
}

function applyLoginFailure(info: { error?: string, errorType?: string, remainingMs?: number }) {
  if (info.errorType === 'rate_limit') {
    error.value = '请求过于频繁，请稍后再试'
    isRateLimitMessage.value = true
    rateLimitUntilMs.value = Date.now() + (Number(info.remainingMs) || 60_000)
    tickCountdowns()
    startCountdownTimer()
  }
  else if (info.errorType === 'locked') {
    error.value = '账户已被锁定，请稍后再试'
    isLockoutMessage.value = true
    const minutesMatch = String(info.error || '').match(/(\d+)\s*分钟/)
    const fallbackMs = minutesMatch ? Number(minutesMatch[1]) * 60_000 : DEFAULT_LOCKOUT_MS
    lockoutUntilMs.value = Date.now() + (Number(info.remainingMs) || fallbackMs)
    tickCountdowns()
    startCountdownTimer()
  }
  else {
    error.value = info.error || '登录失败'
  }
}

const usernameValid = computed(() => {
  const name = username.value
  if (!name)
    return { valid: false, message: '' }
  if (name.length < 3)
    return { valid: false, message: '用户名至少3位' }
  if (name.length > 32)
    return { valid: false, message: '用户名最多32位' }
  if (!/^\w+$/.test(name))
    return { valid: false, message: '只能包含字母、数字、下划线' }
  return { valid: true, message: '' }
})

function validateForm(): boolean {
  if (!username.value) {
    error.value = '请输入用户名'
    return false
  }
  if (!usernameValid.value.valid) {
    error.value = usernameValid.value.message
    return false
  }
  if (!password.value) {
    error.value = '请输入密码'
    return false
  }
  return true
}

async function handleSubmit() {
  if (loading.value || lockoutRemaining.value > 0 || rateLimitRemaining.value > 0)
    return
  if (!validateForm())
    return

  // 重新提交前先清除旧的锁定/限流文案，由本次请求结果重新判定。
  clearCountdowns()
  loading.value = true
  error.value = ''
  success.value = ''

  try {
    const result = await userStore.login(username.value, password.value)
    if (result.ok) {
      if (result.data?.mustChangePassword) {
        try {
          localStorage.setItem('mustChangeAdminPassword', '1')
        }
        catch {
          // 忽略隐私模式下存储不可用
        }
        needsPasswordChange.value = true
        passwordUpdated.value = false
        newPassword.value = ''
        confirmPassword.value = ''
        success.value = '登录成功：为保障账户安全，请先设置新密码后再进入系统'
      }
      else {
        success.value = '登录成功，正在进入…'
        await router.replace(getSafeRedirectTarget())
      }
    }
    else {
      applyLoginFailure(result)
    }
  }
  catch (e: any) {
    const data = e?.response?.data
    applyLoginFailure({
      error: getApiErrorMessage(data || e, '操作异常'),
      errorType: data?.errorType || e?.errorType,
      remainingMs: data?.remainingMs || e?.remainingMs,
    })
  }
  finally {
    loading.value = false
  }
}

async function handleChangePassword() {
  if (passwordSaving.value)
    return
  const strengthError = validatePasswordStrength(newPassword.value)
  if (strengthError) {
    error.value = strengthError
    return
  }
  if (newPassword.value !== confirmPassword.value) {
    error.value = '两次输入的新密码不一致'
    return
  }
  if (newPassword.value === password.value) {
    error.value = '新密码不能与当前密码相同'
    return
  }

  passwordSaving.value = true
  error.value = ''
  try {
    const res = await userStore.changePassword(password.value, newPassword.value)
    if (!res?.ok) {
      error.value = res?.error || '密码修改失败，请重试'
      return
    }

    try {
      localStorage.removeItem('mustChangeAdminPassword')
    }
    catch {
      // ignore storage errors
    }

    // 后端改密成功后会清空所有登录态，用新密码重新登录换取有效 token。
    const relogin = await userStore.login(username.value, newPassword.value)
    password.value = ''
    newPassword.value = ''
    confirmPassword.value = ''
    needsPasswordChange.value = false
    if (relogin.ok) {
      passwordUpdated.value = true
      success.value = '密码已更新，请尽快完成安全设置'
    }
    else {
      success.value = '密码已更新，请使用新密码重新登录'
    }
  }
  catch (e) {
    error.value = getApiErrorMessage(e, '修改密码失败，请稍后重试')
  }
  finally {
    passwordSaving.value = false
  }
}

async function goToSecuritySettings() {
  try {
    localStorage.setItem('mustChangeAdminPassword', '1')
  }
  catch {
    // ignore storage errors
  }
  needsPasswordChange.value = false
  await router.replace({ path: '/settings', query: { tab: 'system' } })
}

async function enterAfterPasswordChange() {
  await router.replace(getSafeRedirectTarget())
}

async function fetchGameVersion() {
  try {
    const res = await api.get('/api/game-version')
    if (res.data.ok)
      gameVersion.value = res.data.clientVersion
    wxGameVersion.value = res.data.wxClientVersion || ''
  }
  catch (e) {
    console.error('获取游戏版本失败:', e)
  }
}

onMounted(fetchGameVersion)

onBeforeUnmount(stopCountdownTimer)
</script>

<template>
  <main class="login-container">
    <section class="login-card">
      <header class="logo-area">
        <BrandMark class="logo-icon" :size="58" />
        <div>
          <span class="logo-kicker">QQ FARM</span>
          <h1 class="logo-title">
            QQ农场智能助手
          </h1>
          <p class="logo-subtitle">
            超级管理员登录
          </p>
        </div>
      </header>

      <!-- 强制改密步骤：提示常驻展示，改密成功后不再一闪而过 -->
      <div v-if="needsPasswordChange" class="form-area">
        <div class="step-banner">
          首次或安全策略要求修改默认密码，请设置符合复杂度要求的新密码。
        </div>
        <div class="form-group">
          <label class="form-label" for="new-password">
            <span class="i-carbon-locked" />
            新密码
          </label>
          <BaseInput
            id="new-password"
            v-model="newPassword"
            type="password"
            placeholder="请输入新密码"
            autocomplete="new-password"
            required
          />
          <p class="form-hint-muted">{{ PASSWORD_RULE_HINT }}</p>
        </div>
        <div class="form-group">
          <label class="form-label" for="confirm-password">
            <span class="i-carbon-locked" />
            确认新密码
          </label>
          <BaseInput
            id="confirm-password"
            v-model="confirmPassword"
            type="password"
            placeholder="请再次输入新密码"
            autocomplete="new-password"
            required
          />
        </div>

        <div v-if="error" class="message error-message" role="alert">
          <span class="i-carbon-warning-alt" />
          <span>{{ error }}</span>
        </div>
        <div v-if="success" class="message success-message" role="status">
          <span class="i-carbon-checkmark-filled" />
          {{ success }}
        </div>

        <BaseButton type="button" variant="primary" block :loading="passwordSaving" class="submit-btn" @click="handleChangePassword">
          <span class="inline-flex items-center gap-2">确认修改并继续</span>
        </BaseButton>
        <BaseButton type="button" variant="outline" block :disabled="passwordSaving" @click="goToSecuritySettings">
          稍后在设置中修改（前往安全设置）
        </BaseButton>
      </div>

      <div v-else-if="passwordUpdated" class="form-area">
        <div class="message success-message password-updated-message" role="status">
          <span class="i-carbon-checkmark-filled" />
          <div>
            <p class="password-updated-title">{{ success }}</p>
            <p class="password-updated-desc">密码已生效，你可以直接进入系统，或前往安全设置检查其他安全选项。</p>
          </div>
        </div>
        <BaseButton type="button" variant="primary" block class="submit-btn" @click="enterAfterPasswordChange">
          <span class="inline-flex items-center gap-2">进入系统</span>
        </BaseButton>
        <BaseButton type="button" variant="outline" block @click="router.replace({ path: '/settings', query: { tab: 'system' } })">
          前往安全设置
        </BaseButton>
      </div>

      <template v-else>
        <details class="default-credential-tip">
          <summary>首次使用？查看默认账号与密码</summary>
          <p>
            首次部署默认账号 <code>admin</code>、密码 <code>admin</code>。可直接使用默认凭证登录，登录后请尽快修改密码以保障账户安全。
          </p>
        </details>

        <form class="form-area" @submit.prevent="handleSubmit">
          <div class="form-group">
            <label class="form-label" for="username">
              <span class="i-carbon-user" />
              用户名
            </label>
            <BaseInput
              id="username"
              v-model="username"
              type="text"
              placeholder="请输入用户名"
              autocomplete="username"
              required
            />
            <p v-if="username && !usernameValid.valid" class="form-hint error">
              {{ usernameValid.message }}
            </p>
          </div>

          <div class="form-group">
            <label class="form-label" for="password">
              <span class="i-carbon-locked" />
              密码
            </label>
            <BaseInput
              id="password"
              v-model="password"
              type="password"
              placeholder="请输入密码"
              autocomplete="current-password"
              required
            />
            <p class="form-hint-muted">{{ PASSWORD_RULE_HINT }}</p>
          </div>

          <div v-if="error" class="message error-message" role="alert">
            <span class="i-carbon-warning-alt" />
            <div>
              {{ error }}
              <span v-if="lockoutRemaining > 0">（{{ formatLockDuration(lockoutRemaining) }} 后解锁）</span>
              <span v-if="rateLimitRemaining > 0">（{{ rateLimitRemaining }} 秒后可重试）</span>
            </div>
          </div>
          <div v-if="success" class="message success-message" role="status">
            <span class="i-carbon-checkmark-filled" />
            {{ success }}
          </div>

          <BaseButton
            type="submit"
            variant="primary"
            block
            :loading="loading"
            :disabled="lockoutRemaining > 0 || rateLimitRemaining > 0"
            class="submit-btn"
          >
            <span v-if="!loading" class="inline-flex items-center gap-2">
              <span class="i-carbon-login" />
              登录
            </span>
          </BaseButton>
        </form>
      </template>

      <footer class="card-footer">
        <div class="footer-info">
          <span>Web v{{ appVersion }}</span>
          <span v-if="gameVersion">QQ {{ gameVersion }}</span>
          <span v-if="wxGameVersion">微信 {{ wxGameVersion }}</span>
        </div>
        <a href="https://github.com/liyangpengs/qq-farm-bot" target="_blank" rel="noopener noreferrer" class="github-link" aria-label="GitHub">
          <span class="i-carbon-logo-github" />
        </a>
      </footer>
    </section>
  </main>
</template>

<style scoped>
.login-container {
  position: relative;
  display: grid;
  width: 100%;
  min-height: 100dvh;
  place-items: center;
  overflow: hidden;
  padding: 28px 18px;
  color: var(--ui-ink);
  background-color: var(--ui-bg);
  background-image:
    linear-gradient(rgba(67, 141, 99, 0.045) 1px, transparent 1px),
    linear-gradient(90deg, rgba(67, 141, 99, 0.045) 1px, transparent 1px);
  background-size: 42px 42px;
}

.login-container::before {
  position: absolute;
  inset: 8% 7%;
  border: 1px solid rgba(67, 141, 99, 0.08);
  border-radius: 36px;
  background: color-mix(in srgb, var(--ui-surface-strong) 22%, transparent);
  content: '';
}

.login-card {
  position: relative;
  z-index: 1;
  width: min(430px, 100%);
  padding: 30px;
  border: 1px solid var(--ui-border);
  border-radius: 18px;
  background: color-mix(in srgb, var(--ui-bg) 82%, transparent);
  box-shadow:
    0 28px 76px rgba(55, 75, 61, 0.16),
    inset 0 1px 0 var(--glass-highlight);
  -webkit-backdrop-filter: blur(24px) saturate(135%);
  backdrop-filter: blur(24px) saturate(135%);
}

.logo-area {
  display: flex;
  align-items: center;
  gap: 14px;
  padding-bottom: 24px;
  border-bottom: 1px solid var(--ui-border);
}

.logo-icon {
  flex: none;
  filter: drop-shadow(0 8px 18px rgba(45, 122, 83, 0.24));
}

.logo-kicker {
  color: var(--ui-primary);
  font-size: 10px;
  font-weight: var(--fw-700);
}

.logo-title {
  margin: 2px 0 0;
  font-size: 22px;
  line-height: 1.2;
  letter-spacing: 0;
}

.logo-subtitle {
  margin: 5px 0 0;
  color: var(--ui-muted);
  font-size: 12px;
}

.form-area {
  display: flex;
  flex-direction: column;
  gap: 17px;
  padding-top: 24px;
}

.default-credential-tip {
  margin-top: 20px;
  padding: 9px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: color-mix(in srgb, var(--ui-primary-soft) 55%, transparent);
  color: var(--ui-muted);
  font-size: 12px;
  line-height: 1.6;
}

.default-credential-tip summary {
  color: var(--ui-primary);
  cursor: pointer;
  font-weight: var(--fw-600);
}

.default-credential-tip p {
  margin: 6px 0 0;
}

.default-credential-tip code {
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--ui-surface3, rgba(107, 114, 128, 0.12));
  color: var(--ui-ink);
  font-family: ui-monospace, Consolas, monospace;
}

.step-banner {
  padding: 10px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-primary-soft);
  color: var(--ui-ink);
  font-size: 12px;
  line-height: 1.6;
}

.form-hint-muted {
  margin: 0;
  color: var(--ui-muted);
  font-size: 11px;
  line-height: 1.5;
}

.password-updated-message {
  padding: 14px;
}

.password-updated-title {
  margin: 0;
  font-size: 14px;
  font-weight: var(--fw-600);
}

.password-updated-desc {
  margin: 6px 0 0;
  color: var(--ui-muted);
  font-size: 12px;
}

.form-group {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 7px;
}

.form-label {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  color: var(--ui-ink);
  font-size: 13px;
  font-weight: var(--fw-600);
}

.form-label > span {
  color: var(--ui-primary);
}

.login-card :deep(.base-input) {
  height: 42px;
  border-color: var(--ui-border);
  border-radius: 10px;
  color: var(--ui-ink);
  background: color-mix(in srgb, var(--ui-surface-strong) 70%, transparent);
}

.login-card :deep(.base-input:focus) {
  border-color: rgba(67, 141, 99, 0.55);
  box-shadow: 0 0 0 3px rgba(67, 141, 99, 0.1);
}

.form-hint {
  margin: 0;
  color: var(--ui-danger);
  font-size: 11px;
}

.message {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 11px;
  border: 1px solid transparent;
  border-radius: 8px;
  font-size: 12px;
  line-height: 1.5;
}

.error-message {
  border-color: rgba(201, 95, 102, 0.18);
  color: var(--ui-danger);
  background: var(--ui-danger-soft);
}

.success-message {
  border-color: rgba(67, 141, 99, 0.18);
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}

.submit-btn {
  margin-top: 2px;
}

.card-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 22px;
  padding-top: 17px;
  border-top: 1px solid var(--ui-border);
  color: var(--ui-subtle);
  font-size: 10px;
}

.footer-info {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
}

.github-link {
  display: grid;
  width: 30px;
  height: 30px;
  place-items: center;
  border-radius: 8px;
  color: var(--ui-muted);
  text-decoration: none;
}

.github-link:hover {
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}

@media (max-width: 480px) {
  .login-container {
    align-items: center;
    padding: 16px 12px;
  }

  .login-container::before {
    inset: 4%;
    border-radius: 24px;
  }

  .login-card {
    padding: 24px 20px;
    border-radius: 16px;
  }

  .logo-icon {
    width: 52px;
    height: 52px;
  }

  .logo-title {
    font-size: 19px;
  }
}
</style>
