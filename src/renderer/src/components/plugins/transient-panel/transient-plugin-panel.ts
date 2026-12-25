import { flushSync } from 'react-dom'
import { create } from 'zustand'
import { isModalBackdropShown } from '@/lib/overlay-interaction/visible-overlay'
import { moveFocusOutOfPluginFrames } from '../frames/plugin-frame-focus'

type TransientPanel = {
  tabKey: string
  title: string
  host: 'sidebar' | 'root'
  previousFocus: HTMLElement | null
}

export const useTransientPluginPanel = create<{ panel: TransientPanel | null }>(() => ({
  panel: null
}))

const slots = new Map<string, HTMLDialogElement>()

export function registerTransientPanelSlot(tabKey: string, dialog: HTMLDialogElement): () => void {
  slots.set(tabKey, dialog)
  return () => {
    if (slots.get(tabKey) === dialog) {
      slots.delete(tabKey)
    }
    const { panel } = useTransientPluginPanel.getState()
    if (dialog.open && panel?.tabKey === tabKey) {
      // A layout change can remove the owning sidebar while its panel is promoted.
      queueMicrotask(() => {
        if (!dialog.isConnected && useTransientPluginPanel.getState().panel === panel) {
          dismissTransientPluginPanel(tabKey)
        }
      })
    }
  }
}

export function showTransientPluginPanel(tabKey: string, title: string): boolean {
  const { panel } = useTransientPluginPanel.getState()
  if (panel !== null) {
    const dialog = panel.tabKey === tabKey ? slots.get(tabKey) : undefined
    if (!dialog?.open) {
      return false
    }
    if (!dialog.contains(document.activeElement)) {
      focusPanelClose(dialog)
    }
    return true
  }

  if (isModalBackdropShown()) {
    return false
  }
  const previousFocus = document.activeElement
  flushSync(() => {
    useTransientPluginPanel.setState({
      panel: {
        tabKey,
        title,
        host: slots.has(tabKey) ? 'sidebar' : 'root',
        previousFocus: previousFocus instanceof HTMLElement ? previousFocus : null
      }
    })
  })
  const dialog = slots.get(tabKey)
  if (!dialog?.isConnected) {
    dismissTransientPluginPanel(tabKey)
    return false
  }
  try {
    dialog.showModal()
    if (dialog.open) {
      document.body.setAttribute('data-transient-plugin-panel-open', '')
      return true
    }
    dismissTransientPluginPanel(tabKey)
    return false
  } catch {
    dismissTransientPluginPanel(tabKey)
    return false
  }
}

export function dismissTransientPluginPanel(tabKey: string): boolean {
  const { panel } = useTransientPluginPanel.getState()
  if (panel?.tabKey !== tabKey) {
    return panel === null
  }
  const dialog = slots.get(tabKey)
  if (dialog?.open) {
    moveFocusOutOfPluginFrames(dialog)
    dialog.close()
  }
  document.body.removeAttribute('data-transient-plugin-panel-open')
  useTransientPluginPanel.setState({ panel: null })
  if (panel.previousFocus?.isConnected && !isModalBackdropShown()) {
    panel.previousFocus.focus({ preventScroll: true })
  }
  return true
}

function focusPanelClose(dialog: HTMLDialogElement): void {
  dialog.querySelector('button')?.focus({ preventScroll: true })
}
