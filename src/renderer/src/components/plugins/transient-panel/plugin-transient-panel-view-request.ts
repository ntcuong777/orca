import { pluginPanelTabKey } from '../../../../../shared/plugins/frames/plugin-tab-key'
import type {
  PluginViewReply,
  PluginViewRequest
} from '../../../../../shared/plugins/view/plugin-view-protocol'
import {
  isLivePlugin,
  usePluginPanelsStore
} from '@/store/plugins/catalog/plugin-contribution-catalog'
import { dismissTransientPluginPanel, showTransientPluginPanel } from './transient-plugin-panel'

export function handleTransientPluginPanelRequest(
  request: Extract<PluginViewRequest, { kind: 'show-transient-panel' | 'dismiss-transient-panel' }>
): PluginViewReply {
  const { kind, panelId, pluginKey, requestId, handle } = request
  const tabKey = pluginPanelTabKey(pluginKey, panelId)
  if (kind === 'dismiss-transient-panel') {
    return dismissTransientPluginPanel(tabKey, handle)
      ? { requestId, ok: true }
      : {
          requestId,
          ok: false,
          code: 'action_unavailable',
          message: 'This panel does not own the popup.'
        }
  }
  const plugin = usePluginPanelsStore
    .getState()
    .plugins.find((entry) => entry.pluginKey === pluginKey && isLivePlugin(entry))
  const panel = plugin?.panels.find((entry) => entry.id === panelId)
  const transientPanelHandle = panel
    ? showTransientPluginPanel(tabKey, panel.title, {
        handle,
        ...(request.input === undefined ? {} : { input: request.input })
      })
    : null
  if (!transientPanelHandle) {
    return {
      requestId,
      ok: false,
      code: 'action_unavailable',
      message: 'The plugin popup is unavailable.'
    }
  }
  return { requestId, ok: true, transientPanelHandle }
}
