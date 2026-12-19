import type { Ref } from 'vue'
import { nextTick, watch } from 'vue'

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/** 自建弹层的最小键盘支持：打开时聚焦容器，Esc 关闭，Tab 在层内循环。 */
export function useModalA11y(rootRef: Ref<HTMLElement | null>, isOpen: () => boolean, onClose: () => void) {
  watch(isOpen, async (open, _, onCleanup) => {
    if (!open)
      return
    const trigger = document.activeElement
    onCleanup(() => {
      if (trigger instanceof HTMLElement && trigger.isConnected)
        trigger.focus({ preventScroll: true })
    })
    await nextTick()
    if (isOpen())
      rootRef.value?.focus({ preventScroll: true })
  }, { immediate: true })

  function onKeydown(event: KeyboardEvent) {
    if (event.defaultPrevented || event.isComposing)
      return
    if (event.key === 'Escape') {
      event.preventDefault()
      onClose()
      return
    }
    if (event.key !== 'Tab')
      return
    const root = rootRef.value
    if (!root)
      return
    const focusables = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE))
      .filter(el => el.tabIndex >= 0 && el.getClientRects().length > 0 && !el.closest('[inert]'))
    const first = focusables[0]
    const last = focusables.at(-1)
    if (!first || !last) {
      event.preventDefault()
      root.focus()
      return
    }
    if (event.shiftKey && (document.activeElement === first || document.activeElement === root)) {
      event.preventDefault()
      last.focus()
    }
    else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  return { onKeydown }
}
