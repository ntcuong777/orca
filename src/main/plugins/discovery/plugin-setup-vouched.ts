// The right to proposed host methods for a copy this computer's setup trusts. What a setup run
// vouched for is held in memory only: a program of the person can write every record Orca keeps.
import {
  hasSetupTrustedMark,
  recordedPluginInstall
} from '../../../shared/plugins/installation/plugin-setup-trusted'
import { readPluginLockfile } from '../installation/plugin-install-lockfile-store'
import {
  isInvalidDiscoveredPlugin,
  type DiscoveredPlugin,
  type ValidDiscoveredPlugin
} from './plugin-discovery'

/** Content hash by plugin key, for each plugins folder. */
const vouchedCopies = new Map<string, ReadonlyMap<string, string>>()

/** Replaces what the setup run vouched for; the next discovery reads it. True when it changed. */
export function setVouchedSetupCopies(
  pluginsDir: string,
  copies: ReadonlyMap<string, string>
): boolean {
  const before = vouchedCopies.get(pluginsDir) ?? new Map<string, string>()
  vouchedCopies.set(pluginsDir, copies)
  return copies.size !== before.size || [...copies].some(([key, hash]) => before.get(key) !== hash)
}

/**
 * Flags each installed plugin that is still the setup install the run vouched for. The record is
 * read too: an install of the person's own drops the mark, even one of the same bytes.
 */
export async function markVouchedSetupCopies(
  pluginsDir: string,
  installed: DiscoveredPlugin[]
): Promise<DiscoveredPlugin[]> {
  const copies = vouchedCopies.get(pluginsDir)
  if (!copies?.size) {
    return installed
  }
  const { plugins: locked } = await readPluginLockfile(pluginsDir)
  return installed.map((plugin) => {
    if (isInvalidDiscoveredPlugin(plugin)) {
      return plugin
    }
    const hash = copies.get(plugin.pluginKey)
    const entry = locked[plugin.pluginKey]
    return hash !== undefined &&
      plugin.contentHash === hash &&
      entry?.contentHash === hash &&
      hasSetupTrustedMark(recordedPluginInstall(entry))
      ? { ...plugin, setupTrusted: true }
      : plugin
  })
}

/** Proposed host methods are for development folders and for vouched setup copies. */
export function pluginMayCallProposed(
  plugin: Pick<ValidDiscoveredPlugin, 'isDev' | 'setupTrusted'>
): boolean {
  return plugin.isDev || plugin.setupTrusted === true
}
