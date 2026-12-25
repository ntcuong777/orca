import { splitQualifiedPluginKey } from '../catalog/plugin-marketplace'
import type { PluginInstallSource } from './plugin-install-lockfile'
import { LOCAL_PLUGIN_PUBLISHER } from './plugin-publisher-derivation'

/** A `local.*` plugin installed the way a bundled one is: only this computer's trusted list does
 *  that, because every bundled plugin of an Orca release uses the official publisher. */
export function isSetupTrustedInstall(
  pluginKey: string,
  sourceKind: PluginInstallSource['kind'] | undefined
): boolean {
  return (
    sourceKind === 'bundled' &&
    splitQualifiedPluginKey(pluginKey)?.publisher === LOCAL_PLUGIN_PUBLISHER
  )
}
