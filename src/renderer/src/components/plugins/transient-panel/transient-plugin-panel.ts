import { flushSync } from 'react-dom'
import { create } from 'zustand'
import { isModalBackdropShown } from '@/lib/overlay-interaction/visible-overlay'
import type { PluginTransientPanelOpen } from '../../../../../shared/plugins/workers/plugin-host-api-transient-panel'
import { moveFocusOutOfPluginFrames } from '../frames/plugin-frame-focus'

type TransientPanel = {
  tabKey: string
  title: string
  host: 'sidebar' | 'root'
  previousFocus: HTMLElement | null
  presentation: PluginTransientPanelOpen
  open: boolean
}

export const useTransientPluginPanel = create<{ panel: TransientPanel | null }>(() => ({
  panel: null
}))

export function useTransientPanelPresentation(tabKey: string): PluginTransientPanelOpen | null {
  return useTransientPluginPanel(({ panel }) =>
    panel?.tabKey === tabKey && panel.open ? panel.presentation : null
  )
}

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
        if (!dialog.isConnected) {
          dismissTransientPluginPanel(tabKey, panel.presentation.handle)
        }
      })
    }
  }
}

export function showTransientPluginPanel(
  tabKey: string,
  title: string,
  presentation: PluginTransientPanelOpen
): string | null {
  const { panel } = useTransientPluginPanel.getState()
  if (panel !== null) {
    if (panel.tabKey !== tabKey || !slots.get(tabKey)?.open) {
      return null
    }
    const { handle } = panel.presentation
    useTransientPluginPanel.setState({
      panel: { ...panel, presentation: { ...presentation, handle } }
    })
    return handle
  }

  if (isModalBackdropShown()) {
    return null
  }
  const previousFocus = document.activeElement
  const next: TransientPanel = {
    tabKey,
    title,
    host: slots.has(tabKey) ? 'sidebar' : 'root',
    previousFocus: previousFocus instanceof HTMLElement ? previousFocus : null,
    presentation,
    open: false
  }
  flushSync(() => useTransientPluginPanel.setState({ panel: next }))
  const dialog = slots.get(tabKey)
  try {
    dialog?.showModal()
    if (dialog?.open) {
      document.body.setAttribute('data-transient-plugin-panel-open', '')
      useTransientPluginPanel.setState({ panel: { ...next, open: true } })
      return presentation.handle
    }
  } catch {
    // A disconnected or already modal dialog cannot enter the top layer.
  }
  dismissTransientPluginPanel(tabKey)
  return null
}

export function dismissTransientPluginPanel(tabKey: string, expectedHandle?: string): boolean {
  const { panel } = useTransientPluginPanel.getState()
  // Escape may have already closed the dialog before its guest replies.
  if (!panel) {
    return true
  }
  if (
    panel.tabKey !== tabKey ||
    (expectedHandle !== undefined && expectedHandle !== panel.presentation.handle)
  ) {
    return false
  }
  const dialog = slots.get(tabKey)
  if (dialog?.open) {
    if (document.hasFocus()) {
      moveFocusOutOfPluginFrames(dialog)
    }
    dialog.close()
  }
  document.body.removeAttribute('data-transient-plugin-panel-open')
  useTransientPluginPanel.setState({ panel: null })
  if (panel.previousFocus?.isConnected && !isModalBackdropShown()) {
    panel.previousFocus.focus({ preventScroll: true })
  }
  return true
}
