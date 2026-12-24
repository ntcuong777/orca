// A plugin may make its own launch hook fail closed while it runs, on top of its manifest's
// `onError`. Kept in the plugin's storage, so it holds when its worker no longer starts.
import { PluginKvStore } from '../storage/plugin-storage-store'

export const LAUNCH_HOOK_ON_ERROR_KEY = 'orca.launch-hook-on-error'

export function pluginLaunchHookRefusesOnError(
  pluginsDataDir: string,
  pluginKey: string,
  event: string
): boolean {
  return (
    event === 'agent.launch.before' &&
    new PluginKvStore(pluginsDataDir, pluginKey, 'storage.json').get(LAUNCH_HOOK_ON_ERROR_KEY) ===
      'deny'
  )
}
