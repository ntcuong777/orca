import { Suspense, useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { XIcon } from 'lucide-react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { Button } from '@/components/ui/button'
import { moveFocusOutOfPluginFrames, refuseFocusWhile } from '../frames/plugin-frame-focus'
import { useTranslate } from '@/i18n/use-translate'
import { usePluginPanels } from '@/store/plugins/catalog/plugin-contribution-catalog'
import {
  dismissTransientPluginPanel,
  registerTransientPanelSlot,
  useTransientPluginPanel
} from './transient-plugin-panel'

const PluginPanel = lazy(() => import('../../right-sidebar/plugin-panels/PluginPanel'))

export function TransientPluginPanelSlot({
  tabKey,
  sidebarVisible,
  children
}: {
  tabKey: string
  sidebarVisible?: boolean
  children: ReactNode
}): React.JSX.Element {
  const panel = useTransientPluginPanel((state) =>
    state.panel?.tabKey === tabKey ? state.panel : null
  )
  const ref = useRef<HTMLDialogElement>(null)
  const t = useTranslate()
  const visible = sidebarVisible !== false || panel !== null
  const visibleRef = useRef(visible)

  // Hide in place: moving or detaching an Electron webview destroys its guest.
  useLayoutEffect(() => {
    visibleRef.current = visible
    const dialog = ref.current
    if (!dialog) {
      return
    }
    if (!visible) {
      moveFocusOutOfPluginFrames(dialog)
    }
    dialog.style.display = visible ? '' : 'none'
    dialog.inert = !visible
  }, [visible])
  useEffect(() => {
    const dialog = ref.current
    return dialog ? refuseFocusWhile(dialog, () => !visibleRef.current) : undefined
  }, [])

  useLayoutEffect(() => {
    const dialog = ref.current
    return dialog ? registerTransientPanelSlot(tabKey, dialog) : undefined
  }, [tabKey])

  const dismiss = () => dismissTransientPluginPanel(tabKey)
  return (
    <dialog
      ref={ref}
      role={panel ? 'dialog' : 'presentation'}
      data-state={panel ? 'open' : undefined}
      aria-label={panel?.title}
      aria-hidden={visible ? undefined : true}
      data-right-sidebar-panel={sidebarVisible && !panel ? '' : undefined}
      data-plugin-panel-surface={sidebarVisible && !panel ? tabKey : undefined}
      className={
        panel
          ? 'fixed inset-0 m-auto hidden h-[min(42rem,90dvh)] max-h-none w-[min(56rem,94vw)] max-w-none flex-col overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-floating backdrop:bg-black/55 open:flex'
          : 'static m-0 flex h-auto min-h-0 w-auto min-w-0 flex-1 flex-col overflow-hidden border-0 bg-transparent p-0 text-inherit'
      }
      onCancel={(event) => {
        event.preventDefault()
        dismiss()
      }}
      onClose={() => {
        // Why: Chromium may close on Escape with no cancel event. A panel shown again since is open.
        if (panel && !ref.current?.open) {
          dismiss()
        }
      }}
    >
      {panel && (
        <div className="flex h-9 shrink-0 items-center justify-between border-b border-border px-3">
          <span className="truncate text-sm font-medium">{panel.title}</span>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t('auto.components.plugins.TransientPluginPanelSlot.close', 'Close')}
            onClick={dismiss}
          >
            <XIcon />
          </Button>
        </div>
      )}
      {children}
    </dialog>
  )
}

export function TransientPluginPanelHost(): React.JSX.Element | null {
  const panel = useTransientPluginPanel((state) => state.panel)
  const panels = usePluginPanels()
  const available = panel !== null && panels.some(({ tabKey }) => tabKey === panel.tabKey)
  useLayoutEffect(() => {
    if (panel && !available) {
      dismissTransientPluginPanel(panel.tabKey)
    }
  }, [available, panel])

  useEffect(() => {
    if (!panel) {
      return
    }
    // Orca-owned dialogs must remain above plugin UI even when opened asynchronously.
    const observer = new MutationObserver(() => {
      if (document.body.hasAttribute('data-modal-overlay-open')) {
        dismissTransientPluginPanel(panel.tabKey)
      }
    })
    observer.observe(document.body, {
      attributes: true,
      attributeFilter: ['data-modal-overlay-open']
    })
    return () => observer.disconnect()
  }, [panel])

  if (!available || panel.host !== 'root') {
    return null
  }
  return (
    <TransientPluginPanelSlot key={panel.tabKey} tabKey={panel.tabKey}>
      <Suspense fallback={null}>
        <PluginPanel tabKey={panel.tabKey} />
      </Suspense>
    </TransientPluginPanelSlot>
  )
}
