import type { Ref } from 'vue'
import { nextTick, watch } from 'vue'

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/** 自建弹层的最小键盘支持：打开时聚焦容器，Esc 关闭，Tab 在层内循环。 */
export function useModalA11y(rootRef: Ref<HTMLElement | null>, isOpen: () => boolean, onClose: () => void) {
  watch(isOpen, async (open) => {
    if (!open)
      return
    await nextTick()
    rootRef.value?.focus()
  })

  function onKeydown(event: KeyboardEvent) {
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
    if (!focusables.length)
      return
    const first = focusables[0]
    const last = focusables[focusables.length - 1]
    if (event.shiftKey && document.activeElement === first) {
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
