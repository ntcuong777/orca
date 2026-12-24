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
    const focused = document.activeElement
    // Keys must not reach a terminal the person can no longer see.
    if (fills && focused instanceof HTMLElement && focused.closest('[data-app-page-column]')) {
      focused.blur()
    }
  }, [fills])
  const card: CSSProperties | null = fills
    ? {
        position: 'absolute',
        top: 'var(--app-header-height)',
        bottom: 0,
        // A side activity strip is 40px wide and stays in sight.
        right: activityBarPosition === 'side' ? 40 : 0,
        zIndex: 30,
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
