import { normalizePluginConsents } from '../../../shared/plugins/approval/plugin-consent-state'
import type { Store } from '../../persistence/loading-store/store'
import { revokePluginConsent } from '../activation/plugin-enablement'
import { hashPluginTree } from '../artifacts/plugin-content-hash'
import { inspectPluginInstallTree } from '../installation/plugin-install-staging'
import type { PluginService } from '../plugin-service'
import type { SetupTrustedPlugin } from './plugin-setup-trusted-list'

type SetupTrustedApproval = {
  store: Store
  pluginService: PluginService
  hostVersion: string
  /** Why this computer's trust may not count: safety list or team policy. */
  forbiddenReason: (pluginKey: string) => string | null
}

/**
 * Records approval for exactly the listed bytes. It writes the consent alone, never
 * `disabledPlugins`, so a plugin the person turned off stays off.
 */
export async function approveSetupTrustedPlugins(
  plugins: readonly SetupTrustedPlugin[],
  context: SetupTrustedApproval
): Promise<void> {
  await context.pluginService.whenReady()
  for (const plugin of plugins) {
    try {
      await approveSetupTrustedPlugin(plugin, context)
    } catch (error) {
      console.warn(`[plugins] failed to approve ${plugin.pluginKey}:`, error)
    }
  }
}

async function approveSetupTrustedPlugin(
  { pluginKey, sourcePath, contentHash }: SetupTrustedPlugin,
  { store, pluginService, hostVersion, forbiddenReason }: SetupTrustedApproval
): Promise<void> {
  const installed = pluginService.findValidPlugin(pluginKey)
  if (!installed) {
    return
  }
  // Why never approved: consent is one value per key, so writing it here would also drop the
  // approval the person gave the development folder.
  if (installed.isDev) {
    console.warn(
      `[plugins] ${pluginKey}: the development folder ${installed.rootDir} runs, not the copy this computer trusts; it asks for its own approval`
    )
    return
  }
  const forbidden = forbiddenReason(pluginKey)
  if (forbidden !== null) {
    console.warn(`[plugins] not approving ${pluginKey}: ${forbidden}`)
    await revokePluginConsent({ store, pluginService, pluginKey })()
    return
  }
  // Why from the listed source: discovery does not hash the installed tree, so what it read is
  // compared with what these bytes must give.
  const [listed, onDisk] = await Promise.all([
    inspectPluginInstallTree({ rootDir: sourcePath, hostVersion, identity: { pluginKey } }),
    hashPluginTree(installed.rootDir)
  ])
  if (
    !listed.ok ||
    !onDisk.ok ||
    listed.contentHash !== contentHash ||
    onDisk.hash !== contentHash ||
    installed.contentHash !== contentHash ||
    installed.consentFingerprint !== listed.consentFingerprint
  ) {
    console.warn(`[plugins] not approving ${pluginKey}: the installed copy is not the listed one`)
    return
  }
  const consents = normalizePluginConsents(store.getSettings().pluginConsents)
  if (consents[pluginKey] === listed.consentFingerprint) {
    return
  }
  store.updateSettings(
    { pluginConsents: { ...consents, [pluginKey]: listed.consentFingerprint } },
    { notifyListeners: true }
  )
  console.info(`[plugins] approved ${pluginKey} ${contentHash}, trusted by this computer's setup`)
  await pluginService.reconcileActivationState()
}
