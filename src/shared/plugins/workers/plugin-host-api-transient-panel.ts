import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { pluginIdSchema } from '../manifest/plugin-manifest-fields'
import { spec, WORKER_ONLY } from './plugin-host-method-spec'
import type { PluginJsonValue } from './plugin-host-api-storage-schemas'

export const PLUGIN_TRANSIENT_PANEL_EVENT = 'orca.panel.transient'

export type PluginTransientPanelOpen = {
  handle: string
  input?: PluginJsonValue
}

export const transientPanelHandleSchema = lazyZodSchema(() => z.uuid())
const transientPanelInputSchema = lazyZodSchema(() =>
  z
    .json()
    .refine(
      (value) => new TextEncoder().encode(JSON.stringify(value)).byteLength <= 32 * 1024,
      'transient panel input exceeds 32 KiB'
    )
)

const transientPanelMethod = {
  since: 10,
  scope: 'plugin-private',
  capability: null,
  mutation: true,
  surfaces: WORKER_ONLY
} as const

export const PLUGIN_TRANSIENT_PANEL_API = {
  'panel.showTransient': spec({
    ...transientPanelMethod,
    summary:
      'Shows this plugin’s declared panel over the current desktop view. Only that panel gets the open event with its handle and up to 32 KiB of optional input.',
    params: lazyZodSchema(() =>
      z.strictObject({ panelId: pluginIdSchema, input: transientPanelInputSchema.optional() })
    ),
    result: lazyZodSchema(() =>
      z.object({ ok: z.literal(true), handle: transientPanelHandleSchema })
    )
  }),
  'panel.dismissTransient': spec({
    ...transientPanelMethod,
    summary:
      'Dismisses this plugin’s matching transient panel in its original window, and notifies that panel.',
    params: lazyZodSchema(() =>
      z.strictObject({ panelId: pluginIdSchema, handle: transientPanelHandleSchema })
    ),
    result: lazyZodSchema(() => z.object({ ok: z.literal(true) }))
  })
}

export type PluginTransientPanelTarget = { pluginKey: string; panelId: string; handle: string }

export type PluginTransientPanelRequest = PluginTransientPanelTarget &
  ({ kind: 'show-transient-panel'; input?: PluginJsonValue } | { kind: 'dismiss-transient-panel' })
