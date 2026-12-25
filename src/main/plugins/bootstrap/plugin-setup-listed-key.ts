import {
  readSetupTrustedPluginList,
  SETUP_TRUSTED_PLUGIN_LIST_PATH
} from './plugin-setup-trusted-list'

/** Whether this computer's trusted list names the key, usable entry or not. */
export async function isSetupListedPluginKey(pluginKey: string): Promise<boolean> {
  if (process.platform !== 'linux') {
    return false
  }
  const list = await readSetupTrustedPluginList(SETUP_TRUSTED_PLUGIN_LIST_PATH)
  return (
    list.kind === 'read' &&
    [...list.plugins, ...list.refused].some((entry) => entry.pluginKey === pluginKey)
  )
}
