import { useStorage } from '@vueuse/core'
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'

export interface Account {
  id: string
  name: string
  nick?: string
  uin?: number
  avatar?: string
  platform?: string
  running?: boolean
  runtimeState?: 'logging_in' | 'relogin_waiting' | 'running' | 'offline' | 'stopping' | 'stopped'
  reloginAt?: number | null
  connected?: boolean
  // Add other fields as discovered
}

export interface AccountLog {
  time: string
  action: string
  msg: string
  reason?: string
}

export function getPlatformLabel(p?: string) {
  if (p === 'qq')
    return 'QQ'
  if (p === 'wx')
    return '微信'
  return ''
}

export function getPlatformClass(p?: string) {
  if (p === 'qq')
    return 'bg-info-soft text-info'
  if (p === 'wx')
    return 'bg-success-soft text-success'
  return ''
}

export const useAccountStore = defineStore('account', () => {
  const accounts = ref<Account[]>([])
  const currentAccountId = useStorage('current_account_id', '')
  const loading = ref(false)
  const accountsError = ref('')
  const logs = ref<AccountLog[]>([])
  let accountsRequestSequence = 0

  const currentAccount = computed(() =>
    accounts.value.find(a => String(a.id) === currentAccountId.value),
  )

  async function fetchAccounts() {
    const sequence = ++accountsRequestSequence
    loading.value = true
    accountsError.value = ''
    try {
      // api interceptor adds x-admin-token
      const res = await api.get('/api/accounts')
      if (sequence !== accountsRequestSequence)
        return
      const list = res.data?.ok === true ? res.data?.data?.accounts : null
      if (Array.isArray(list)) {
        accounts.value = list
        accountsError.value = ''

        if (list.length === 0) {
          // 仅明确成功且列表确实为空时才清空当前选中的账号ID
          currentAccountId.value = ''
        }
        else if (!currentAccountId.value) {
          // 仅在未选中账号时自动选第一个，绝不因重连/刷新覆盖已选账号
          currentAccountId.value = String(list[0].id)
        }
      }
      else {
        accountsError.value = getApiErrorMessage(res.data, '获取账号列表失败，请稍后重试')
      }
    }
    catch (e) {
      if (sequence !== accountsRequestSequence)
        return
      console.error('获取账号失败', e)
      // 请求失败时保留已有账号列表与当前选中账号
      accountsError.value = getApiErrorMessage(e, '获取账号列表失败，请检查网络后重试')
    }
    finally {
      if (sequence === accountsRequestSequence)
        loading.value = false
    }
  }

  function selectAccount(id: string) {
    currentAccountId.value = id
  }

  function setCurrentAccount(acc: Account) {
    selectAccount(acc.id)
  }

  function syncAccountAvatar(id: string, avatar: string) {
    const account = accounts.value.find(item => String(item.id) === String(id))
    if (account && avatar) {
      account.avatar = avatar
    }
  }

  async function startAccount(id: string) {
    await api.post(`/api/accounts/${id}/start`)
    await fetchAccounts()
  }

  async function stopAccount(id: string) {
    await api.post(`/api/accounts/${id}/stop`)
    await fetchAccounts()
  }

  async function deleteAccount(id: string) {
    await api.delete(`/api/accounts/${id}`)
    if (currentAccountId.value === id) {
      currentAccountId.value = ''
    }
    await fetchAccounts()
  }

  async function fetchLogs() {
    try {
      const res = await api.get('/api/account-logs?limit=100')
      if (Array.isArray(res.data)) {
        logs.value = res.data
      }
    }
    catch (e) {
      console.error('获取账号日志失败', e)
    }
  }

  async function addAccount(payload: any) {
    try {
      await api.post('/api/accounts', payload)
      await fetchAccounts()
    }
    catch (e) {
      console.error('添加账号失败', e)
      throw e
    }
  }

  async function updateAccount(id: string, payload: any) {
    try {
      // core uses POST /api/accounts for both add and update (if id is present)
      await api.post('/api/accounts', { ...payload, id })
      await fetchAccounts()
    }
    catch (e) {
      console.error('更新账号失败', e)
      throw e
    }
  }

  return {
    accounts,
    currentAccountId,
    currentAccount,
    loading,
    accountsError,
    logs,
    fetchAccounts,
    selectAccount,
    startAccount,
    stopAccount,
    deleteAccount,
    fetchLogs,
    addAccount,
    updateAccount,
    setCurrentAccount,
    syncAccountAvatar,
  }
})
