import { PLUGIN_LAUNCH_GUARD_API } from '../../../../shared/plugins/workers/plugin-host-api-launch-guard-methods'
import {
  automationPause,
  type AutomationPauseSettingsStore
} from '../../../automations/automation-pause'
import { LAUNCH_HOOK_ON_ERROR_KEY } from '../../hooks/plugin-hook-on-error'
import { PluginHostCallError } from './plugin-host-call-scope'
import { bind, type BoundPluginHostMethod } from './plugin-host-method-bind'
import type { PluginHostServices } from './plugin-host-method-bindings'

function pauseStore(services: PluginHostServices): AutomationPauseSettingsStore {
  const store = services.pauseSettings?.()
  if (!store) {
    throw new PluginHostCallError('action_failed', 'Orca has no settings to pause with here')
  }
  return store
}

const api = PLUGIN_LAUNCH_GUARD_API

export const PLUGIN_LAUNCH_GUARD_HANDLERS = {
  'automation.setAllPaused': bind(api['automation.setAllPaused'], async ({ paused }, ctx) => {
    const store = pauseStore(ctx.services)
    if (!store.updateSettings) {
      throw new PluginHostCallError('action_failed', 'Orca cannot change its settings here')
    }
    const held = automationPause(store)
    if (held && held.pluginId !== ctx.pluginId) {
      throw new PluginHostCallError(
        'conflict',
        `${held.name} paused automations; only it or the person can change that.`
      )
    }
    const own = { pluginId: ctx.pluginId, name: ctx.scope.pluginName || ctx.pluginId }
    await store.updateSettings(
      { automationsPausedBy: paused ? own : null },
      { notifyListeners: true }
    )
    return { paused: automationPause(store) !== null }
  }),
  'automation.readAllPaused': bind(api['automation.readAllPaused'], async (_params, ctx) => ({
    paused: automationPause(pauseStore(ctx.services)) !== null
  })),
  'agent.setLaunchHookOnError': bind(
    api['agent.setLaunchHookOnError'],
    async ({ onError }, { pluginId, services }) => {
      const written = services.storage.set(pluginId, LAUNCH_HOOK_ON_ERROR_KEY, onError)
      if (!written.ok) {
        throw new PluginHostCallError('action_failed', written.error)
      }
      return { onError }
    }
  )
} satisfies Record<string, BoundPluginHostMethod>
