import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { pluginIdSchema } from '../manifest/plugin-manifest-fields'
import { spec, WORKER_ONLY } from './plugin-host-method-spec'

const transientPanelMethod = {
  since: 10,
  scope: 'plugin-private',
  capability: null,
  mutation: true,
  surfaces: WORKER_ONLY,
  params: lazyZodSchema(() => z.strictObject({ panelId: pluginIdSchema })),
  result: lazyZodSchema(() => z.object({ ok: z.literal(true) }))
} as const

export const PLUGIN_TRANSIENT_PANEL_API = {
  'panel.showTransient': spec({
    ...transientPanelMethod,
    summary: 'Shows this plugin’s declared panel over the current desktop view.'
  }),
  'panel.dismissTransient': spec({
    ...transientPanelMethod,
    summary: 'Dismisses this plugin’s matching transient panel in the desktop view.'
  })
}

export type PluginTransientPanelRequest = {
  kind: 'show-transient-panel' | 'dismiss-transient-panel'
  pluginKey: string
  panelId: string
}
