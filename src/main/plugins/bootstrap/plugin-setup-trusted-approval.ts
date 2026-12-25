import { requiresPluginContentApproval } from '../../../shared/plugins/approval/plugin-consent-fingerprint'
import { normalizePluginConsents } from '../../../shared/plugins/approval/plugin-consent-state'
import type { Store } from '../../persistence/loading-store/store'
import { revokePluginConsent } from '../activation/plugin-enablement'
import { hashPluginTree } from '../artifacts/plugin-content-hash'
import { isInvalidDiscoveredPlugin, type DiscoveredPlugin } from '../discovery/plugin-discovery'
import { inspectPluginInstallTree } from '../installation/plugin-install-staging'
import type { PluginService } from '../plugin-service'
import type { SetupTrustedPlugin } from './plugin-setup-trusted-list'

/** A listed plugin that is installed, ready to be approved. */
export type InstalledSetupPlugin = SetupTrustedPlugin & {
  /** The consent fingerprint of the copy the record named before this run, if any. */
  previousFingerprint?: string | undefined
}

type SetupTrustedApproval = {
  store: Store
  pluginService: PluginService
  hostVersion: string
  /** Why this computer's trust may not count: safety list or team policy. */
  forbiddenReason: (pluginKey: string) => string | null
}

/**
 * Records approval for exactly the listed bytes. It writes the consent alone, never
 * `disabledPlugins`, so a plugin the person turned off stays off. Returns what it vouches for:
 * the content hash by key, of each installed copy that is approved and holds the listed bytes.
 */
export async function approveSetupTrustedPlugins(
  plugins: readonly InstalledSetupPlugin[],
  context: SetupTrustedApproval
): Promise<ReadonlyMap<string, string>> {
  await context.pluginService.whenReady()
  const vouched: (readonly [string, string])[] = []
  for (const plugin of plugins) {
    try {
      if (await approveSetupTrustedPlugin(plugin, context)) {
        vouched.push([plugin.pluginKey, plugin.contentHash])
      }
    } catch (error) {
      console.warn(`[plugins] failed to approve ${plugin.pluginKey}:`, error)
    }
  }
  return new Map(vouched)
}

/** True also for a folder whose manifest cannot be read just now, which may hold any key. */
export function developmentFolderMayHold(
  discovered: readonly DiscoveredPlugin[],
  pluginKey: string
): boolean {
  return discovered.some((plugin) => plugin.isDev && (plugin.pluginKey ?? pluginKey) === pluginKey)
}

async function approveSetupTrustedPlugin(
  { pluginKey, sourcePath, contentHash, previousFingerprint }: InstalledSetupPlugin,
  { store, pluginService, hostVersion, forbiddenReason }: SetupTrustedApproval
): Promise<boolean> {
  const installed = pluginService.findValidPlugin(pluginKey)
  if (!installed) {
    return false
  }
  // Why never approved: consent is one value per key, so writing it here would also drop the
  // approval the person gave the development folder.
  if (installed.isDev) {
    console.warn(
      `[plugins] ${pluginKey}: the development folder ${installed.rootDir} runs, not the copy this computer trusts; it asks for its own approval`
    )
    return false
  }
  // Why from the listed source: discovery does not hash the installed tree, so what it read is
  // compared with what these bytes must give.
  const [listed, onDisk] = await Promise.all([
    inspectPluginInstallTree({ rootDir: sourcePath, hostVersion, identity: { pluginKey } }),
    hashPluginTree(installed.rootDir)
  ])
  if (!listed.ok) {
    console.warn(`[plugins] not approving ${pluginKey}: ${listed.error}`)
    return false
  }
  const recorded = normalizePluginConsents(store.getSettings().pluginConsents)[pluginKey]
  const forbidden = forbiddenReason(pluginKey)
  if (forbidden !== null) {
    console.warn(`[plugins] not approving ${pluginKey}: ${forbidden}`)
    // Why only these bytes' approval: any other value is the person's own, for another copy.
    if (recorded === listed.consentFingerprint) {
      await revokePluginConsent({ store, pluginService, pluginKey })()
    }
    return false
  }
  // Such an approval would hold for any bytes and any folder that claim the key.
  if (!requiresPluginContentApproval(listed.manifest)) {
    console.warn(
      `[plugins] not approving ${pluginKey}: an approval of it would not name its bytes; Orca asks as usual`
    )
    return false
  }
  if (
    !onDisk.ok ||
    listed.contentHash !== contentHash ||
    onDisk.hash !== contentHash ||
    installed.contentHash !== contentHash ||
    installed.consentFingerprint !== listed.consentFingerprint
  ) {
    console.warn(`[plugins] not approving ${pluginKey}: the installed copy is not the listed one`)
    return false
  }
  if (recorded === listed.consentFingerprint) {
    return true
  }
  // Why: while its manifest cannot be read, a development folder does not stand in for this copy,
  // and the recorded approval may be the one the person gave that folder. It is not when it names
  // the copy installed before: an approval of a folder also names the folder.
  const unreadable = pluginService
    .getDiscovered()
    .filter((plugin) => isInvalidDiscoveredPlugin(plugin))
  if (
    recorded !== undefined &&
    recorded !== previousFingerprint &&
    developmentFolderMayHold(unreadable, pluginKey)
  ) {
    console.warn(
      `[plugins] not approving ${pluginKey}: a development folder that may hold it cannot be read, and its approval is kept`
    )
    return false
  }
  store.updateSettings(
    {
      pluginConsents: {
        ...normalizePluginConsents(store.getSettings().pluginConsents),
        [pluginKey]: listed.consentFingerprint
      }
    },
    { notifyListeners: true }
  )
  console.info(`[plugins] approved ${pluginKey} ${contentHash}, trusted by this computer's setup`)
  await pluginService.reconcileActivationState()
  return true
}
