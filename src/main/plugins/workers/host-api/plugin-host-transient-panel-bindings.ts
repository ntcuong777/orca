import { randomUUID } from 'node:crypto'
import { PLUGIN_HOST_API } from '../../../../shared/plugins/workers/plugin-host-api'
import { askPluginHostRenderer } from '../../view/plugin-host-renderer-actions'
import { PluginHostCallError } from './plugin-host-call-scope'
import { bind } from './plugin-host-method-bind'

export const PLUGIN_TRANSIENT_PANEL_HANDLERS = {
  'panel.showTransient': bind(
    PLUGIN_HOST_API['panel.showTransient'],
    async ({ panelId, input }, { pluginId, scope }) => {
      scope.assertActive()
      const reply = await askPluginHostRenderer(
        {
          kind: 'show-transient-panel',
          pluginKey: pluginId,
          panelId,
          handle: randomUUID(),
          ...(input === undefined ? {} : { input })
        },
        pluginId,
        scope
      )
      if (!reply.transientPanelHandle) {
        throw new PluginHostCallError('action_failed', 'The desktop did not return a panel handle')
      }
      return { ok: true as const, handle: reply.transientPanelHandle }
    }
  ),
  'panel.dismissTransient': bind(
    PLUGIN_HOST_API['panel.dismissTransient'],
    async ({ panelId, handle }, { pluginId, scope }) => {
      scope.assertActive()
      await askPluginHostRenderer(
        {
          kind: 'dismiss-transient-panel',
          pluginKey: pluginId,
          panelId,
          handle
        },
        pluginId,
        scope
      )
      return { ok: true as const }
    }
  )
}
