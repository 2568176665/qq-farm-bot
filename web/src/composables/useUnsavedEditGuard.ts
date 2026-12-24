import type { ComputedRef, Ref } from 'vue'
import { onBeforeUnmount, watch } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import { useAppUpdateStore } from '@/stores/app-update'

export interface UnsavedEditGuardOptions {
  guardRoute?: boolean
  guardReload?: boolean
}

export const UNSAVED_LEAVE_CONFIRM_MESSAGE = '当前有未保存的修改，离开将丢失这些修改。确定离开吗？'

export function useUnsavedEditGuard(
  isDirty: Ref<boolean> | ComputedRef<boolean>,
  options: UnsavedEditGuardOptions = {},
): void {
  const appUpdateStore = useAppUpdateStore()
  const guardId = Symbol('unsaved-edit-guard')

  watch(isDirty, (dirty) => {
    appUpdateStore.setEditGuard(guardId, Boolean(dirty))
  }, { immediate: true })

  if (options.guardRoute) {
    onBeforeRouteLeave(() => {
      if (!isDirty.value)
        return true
      if (typeof window === 'undefined' || typeof window.confirm !== 'function')
        return true
      return window.confirm(UNSAVED_LEAVE_CONFIRM_MESSAGE)
    })
  }

  const handleBeforeUnload = (event: BeforeUnloadEvent) => {
    if (!isDirty.value)
      return
    event.preventDefault()
    event.returnValue = ''
    return ''
  }

  if (options.guardReload && typeof window !== 'undefined') {
    window.addEventListener('beforeunload', handleBeforeUnload)
  }

  onBeforeUnmount(() => {
    if (options.guardReload && typeof window !== 'undefined')
      window.removeEventListener('beforeunload', handleBeforeUnload)
    appUpdateStore.removeEditGuard(guardId)
  })
}
