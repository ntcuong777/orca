import { Maximize2 } from 'lucide-react'
import { shownPluginPanelTab } from '@/components/right-sidebar/plugin-panels/plugin-panel-retention'
import { translate } from '@/i18n/i18n'
import { readSharedBotPendingOpen } from '@/lib/shared-bot-pending-open'
import { selectWorktreeCreationSurfaceShown } from '@/lib/workspace/creation/worktree-creation-surface'
import { useAppStore } from '@/store/index'
import { usePluginPanelFillStore } from '@/store/plugins/navigation/plugin-panel-fill'
import type { CmdJQuickAction } from './quick-actions'

function readShownPluginPanel(): string | null {
  const state = useAppStore.getState()
  return shownPluginPanelTab(
    state.rightSidebarOpen &&
      !selectWorktreeCreationSurfaceShown(state) &&
      readSharedBotPendingOpen() === null,
    state.rightSidebarEffectiveTab ?? ''
  )
}

export function getPluginPanelFillQuickAction(): CmdJQuickAction {
  return {
    id: 'toggle-plugin-panel-fill',
    kind: 'action',
    title: translate(
      'auto.components.cmdJ.togglePluginPanelFill',
      'Maximize or Restore Plugin Panel'
    ),
    description: '',
    icon: Maximize2,
    verbKeywords: ['maximize', 'restore', 'plugin panel'],
    isAvailable: () =>
      readShownPluginPanel() !== null
        ? { available: true }
        : { available: false, reason: 'no-visible-plugin-panel' },
    run: async () => {
      const panel = readShownPluginPanel()
      if (panel === null) {
        return { status: 'unavailable', reason: 'no-visible-plugin-panel' }
      }
      const { filledPanels, steppedAside, setFilled } = usePluginPanelFillStore.getState()
      setFilled(panel, steppedAside || !filledPanels.includes(panel))
      return { status: 'ok' }
    }
  }
}
