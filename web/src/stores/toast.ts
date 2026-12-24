import { defineStore } from 'pinia'
import { ref } from 'vue'

export type ToastType = 'success' | 'error' | 'warning' | 'info'

export interface Toast {
  id: number
  message: string
  type: ToastType
  duration?: number
  count?: number
}

export const useToastStore = defineStore('toast', () => {
  const toasts = ref<Toast[]>([])
  const timers = new Map<number, ReturnType<typeof setTimeout>>()
  let nextId = 1

  function clearTimer(id: number) {
    const timer = timers.get(id)
    if (timer !== undefined) {
      clearTimeout(timer)
      timers.delete(id)
    }
  }

  function scheduleRemoval(id: number, duration: number) {
    clearTimer(id)
    if (duration > 0) {
      timers.set(id, setTimeout(() => {
        remove(id)
      }, duration))
    }
  }

  function add(message: string, type: ToastType = 'info', duration = 3000) {
    // 同类型同文案在可见期间合并：累加计数并重置自动关闭计时，绝不静默丢弃。
    const existing = toasts.value.find(t => t.message === message && t.type === type)
    if (existing) {
      existing.count = (existing.count || 1) + 1
      existing.duration = duration
      scheduleRemoval(existing.id, duration)
      return existing.id
    }

    const id = nextId++
    const toast: Toast = { id, message, type, duration, count: 1 }
    toasts.value.push(toast)
    scheduleRemoval(id, duration)
    return id
  }

  function remove(id: number) {
    clearTimer(id)
    const index = toasts.value.findIndex(t => t.id === id)
    if (index !== -1) {
      toasts.value.splice(index, 1)
    }
  }

  function success(message: string, duration = 3000) {
    return add(message, 'success', duration)
  }

  function error(message: string, duration = 5000) {
    return add(message, 'error', duration)
  }

  function warning(message: string, duration = 4000) {
    return add(message, 'warning', duration)
  }

  function info(message: string, duration = 3000) {
    return add(message, 'info', duration)
  }

  return {
    toasts,
    add,
    remove,
    success,
    error,
    warning,
    info,
  }
})
