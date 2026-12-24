import { useEffect, useRef } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import type { ActivityBarPosition } from '../../../../../shared/ui-chrome/ui-chrome-types'
import { useAppStoreFields, useAppStoreKey } from '@/store/use-app-store-keys'
import { onWorkspaceActivation } from '@/lib/workspace/activation/workspace-activation-signal'
import { usePluginViewCaptureStore } from '@/store/plugins/capture/plugin-view-capture'
import { usePluginPanelFillStore } from '@/store/plugins/navigation/plugin-panel-fill'
import { selectRightSidebarOccupiedWidth } from '../layout/right-sidebar-width'
import { useWindowWidth } from '../layout/use-window-width'
import { PluginPanelFillButton } from './PluginPanelFillButton'

type PluginPanelFill = {
  /** The panel card's place and width while it covers the workspace, or null at its sidebar width. */
  card: CSSProperties | null
  /** The fill button, then the sidebar's own close button. */
  buttonBeside: (closeButton: ReactNode) => ReactNode
}

/** The width in px of the activity strip at the window's side: `w-10` in the sidebar. */
const SIDE_ACTIVITY_STRIP_WIDTH = 40
/** Above the workspace and its splits, below Orca's menus and dialogs. */
const FILLED_PANEL_LAYER = 30

/** Keys must not reach a terminal the person can no longer see. */
function leaveCoveredWorkspace(): void {
  const focused = document.activeElement
  if (focused instanceof HTMLElement && focused.closest('[data-app-page-column]')) {
    focused.blur()
  }
}

/**
 * Lets the shown plugin panel cover the workspace.
 * It covers rather than squeezes: a terminal behind it keeps its columns.
 */
export function usePluginPanelFill(
  shownPanel: string | null,
  activityBarPosition: ActivityBarPosition
): PluginPanelFill {
  const filled = usePluginPanelFillStore(
    (s) => shownPanel !== null && !s.steppedAside && s.filledPanels.includes(shownPanel)
  )
  const stepAside = usePluginPanelFillStore((s) => s.stepAside)
  const comeBack = usePluginPanelFillStore((s) => s.comeBack)
  // `orca plugin shot --width` asks for one width, so that capture is not filled.
  const captureWidth = usePluginViewCaptureStore((s) => s.panelWidth)
  const windowWidth = useWindowWidth()
  const occupiedWidth = useAppStoreFields(
    [
      'activeView',
      'activityBarPosition',
      'appRailIntroStage',
      'appRailPreview',
      'settings',
      'sidebarOpen',
      'sidebarWidth'
    ],
    selectRightSidebarOccupiedWidth
  )
  const routeRequestId = useAppStoreKey('rightSidebarRouteRequestId')
  const rightSidebarOpen = useAppStoreKey('rightSidebarOpen')
  const activeWorktreeId = useAppStoreKey('activeWorktreeId')
  const activeTabId = useAppStoreKey('activeTabId')
  const activeFileId = useAppStoreKey('activeFileId')
  const activeBrowserTabId = useAppStoreKey('activeBrowserTabId')
  const activeTabType = useAppStoreKey('activeTabType')
  // Moves when Orca reveals a workspace for an agent or a link, also the one that is active already.
  const lastVisit = useAppStoreFields(['lastVisitedAtByWorktreeId'], (s) =>
    Object.values(s.lastVisitedAtByWorktreeId).reduce((a, b) => Math.max(a, b), 0)
  )
  const work = [
    activeWorktreeId,
    activeTabId,
    activeFileId,
    activeBrowserTabId,
    activeTabType,
    lastVisit
  ].join('\n')
  const lastWork = useRef(work)

  useEffect(comeBack, [comeBack, routeRequestId, rightSidebarOpen])
  // After the effect above: opening work wins when both change at once.
  useEffect(() => {
    if (lastWork.current !== work) {
      lastWork.current = work
      stepAside()
    }
  }, [stepAside, work])

  // A click on the open workspace, and `orca` asking for its open tab, change no state.
  useEffect(() => onWorkspaceActivation(stepAside), [stepAside])
  useEffect(() => window.api.ui.onActivateWorktree(stepAside), [stepAside])

  const fills = filled && captureWidth === null && windowWidth !== null
  useEffect(() => {
    if (!fills) {
      return
    }
    leaveCoveredWorkspace()
    // Tab, or Orca giving the focus back, can reach the covered terminal later. The next frame
    // lets a panel that steps aside for that terminal do so first.
    const frames = new Set<number>()
    const onFocus = (): void => {
      frames.add(requestAnimationFrame(leaveCoveredWorkspace))
    }
    document.addEventListener('focusin', onFocus)
    return () => {
      document.removeEventListener('focusin', onFocus)
      frames.forEach(cancelAnimationFrame)
    }
  }, [fills])
  const card: CSSProperties | null = fills
    ? {
        position: 'absolute',
        top: 'var(--app-header-height)',
        bottom: 0,
        right: activityBarPosition === 'side' ? SIDE_ACTIVITY_STRIP_WIDTH : 0,
        zIndex: FILLED_PANEL_LAYER,
        width: windowWidth - occupiedWidth
      }
    : null
  return {
    card,
    buttonBeside: (closeButton) => (
      <>
        <PluginPanelFillButton tabKey={shownPanel} fills={fills} />
        {closeButton}
      </>
    )
  }
}
