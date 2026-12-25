import type { PluginTransientPanelRequest } from '../../../../shared/plugins/workers/plugin-host-api-transient-panel'
import { PLUGIN_HOST_API } from '../../../../shared/plugins/workers/plugin-host-api'
import { askPluginHostRenderer } from '../../view/plugin-host-renderer-actions'
import { bind, type PluginHostMethodContext } from './plugin-host-method-bind'

function transientPanelHandler(kind: PluginTransientPanelRequest['kind']) {
  return async ({ panelId }: { panelId: string }, { pluginId, scope }: PluginHostMethodContext) => {
    scope.assertActive()
    await askPluginHostRenderer({ kind, pluginKey: pluginId, panelId })
    return { ok: true as const }
  }
}

export const PLUGIN_TRANSIENT_PANEL_HANDLERS = {
  'panel.showTransient': bind(
    PLUGIN_HOST_API['panel.showTransient'],
    transientPanelHandler('show-transient-panel')
  ),
  'panel.dismissTransient': bind(
    PLUGIN_HOST_API['panel.dismissTransient'],
    transientPanelHandler('dismiss-transient-panel')
  )
}
