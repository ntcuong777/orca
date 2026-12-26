import { normalizePluginIdList } from '../../../shared/plugins/approval/plugin-consent-state'
import { splitQualifiedPluginKey } from '../../../shared/plugins/catalog/plugin-marketplace'
import { LOCAL_PLUGIN_PUBLISHER } from '../../../shared/plugins/installation/plugin-publisher-derivation'
import type { RootOwnedPathHost } from '../../filesystem/root-owned-path'
import type { Store } from '../../persistence/loading-store/store'
import type { PluginBundledBootstrapResult } from '../../plugins/bootstrap/plugin-bundled-bootstrap'
import {
  approveSetupTrustedPlugins,
  developmentFolderMayHold
} from '../../plugins/bootstrap/plugin-setup-trusted-approval'
import { bootstrapSetupTrustedPlugins } from '../../plugins/bootstrap/plugin-setup-trusted-bootstrap'
import { readSetupTrustedPluginList } from '../../plugins/bootstrap/plugin-setup-trusted-list'
import { getUserPluginsDir } from '../../plugins/discovery/plugin-discovery'
import { setVouchedSetupCopies } from '../../plugins/discovery/plugin-setup-vouched'
import {
  findTeamPluginBlock,
  teamAllowsMemberPluginSource,
  teamDevelopmentPluginError
} from '../../plugins/installation/plugin-team-install-policy'
import type { PluginService } from '../../plugins/plugin-service'

/**
 * One pass over the plugins this computer's setup trusts: read the list, install, remove, approve.
 * The result is null when there is no list to act on.
 */
export function createSetupTrustedPluginRun(input: {
  listPath: string
  userDataPath: string
  store: Store
  pluginService: PluginService
  hostVersion: string
  killListReason: (pluginKey: string) => string | null
  beforeRetire: (pluginKey: string) => void | Promise<void>
  afterRetire: (pluginKey: string) => void | Promise<void>
  host?: RootOwnedPathHost
}): () => Promise<PluginBundledBootstrapResult | null> {
  const { listPath, store, pluginService, hostVersion, killListReason } = input
  const pass = async () => {
    const list = await readSetupTrustedPluginList(listPath, input.host)
    if (list.kind === 'ignored') {
      console.warn(`[plugins] ignoring ${listPath}: ${list.reason}`)
    }
    if (list.kind !== 'read') {
      return { result: null, vouched: new Map<string, string>() }
    }
    for (const entry of list.refused) {
      console.warn(`[plugins] ignoring ${entry.pluginKey} in ${listPath}: ${entry.reason}`)
    }
    await pluginService.whenReady()
    const result = await bootstrapSetupTrustedPlugins({
      list,
      userDataPath: input.userDataPath,
      hostVersion,
      blockedPluginReason: killListReason,
      // Why the settings too: discovery leaves out a folder that a team rule turns off.
      developmentFolderMayHold: (pluginKey) =>
        developmentFolderMayHold(pluginService.getDiscovered(), pluginKey) ||
        (teamDevelopmentPluginError(pluginKey) !== null &&
          store.getSettings().devPluginPaths.length > 0),
      beforeRetire: input.beforeRetire,
      afterRetire: input.afterRetire
    })
    for (const failure of result.errors) {
      console.warn(
        `[plugins] not installing ${failure.pluginKey} from ${listPath}: ${failure.error}`
      )
    }
    if (result.installed.length > 0 || result.retired.length > 0) {
      await pluginService.refresh()
    }
    const present = new Set([...result.installed, ...result.unchanged])
    const vouched = await approveSetupTrustedPlugins(
      list.plugins
        .filter((plugin) => present.has(plugin.pluginKey))
        .map((plugin) => ({
          ...plugin,
          previousFingerprint: result.previousFingerprints.get(plugin.pluginKey)
        })),
      {
        store,
        pluginService,
        hostVersion,
        forbiddenReason: (pluginKey) =>
          killListReason(pluginKey) ??
          findTeamPluginBlock(pluginKey)?.reason ??
          (teamAllowsMemberPluginSource()
            ? null
            : 'your team allows only plugins from its catalogs')
      }
    )
    return { result, vouched }
  }
  const vouch = async (copies: ReadonlyMap<string, string>): Promise<void> => {
    if (setVouchedSetupCopies(getUserPluginsDir(input.userDataPath), copies)) {
      await pluginService.refresh()
    }
  }
  return async () => {
    // Why also on a failed pass: the right to proposed methods holds only while a pass vouches.
    const { result, vouched } = await pass().catch(async (error: unknown) => {
      await vouch(new Map())
      throw error
    })
    await vouch(vouched)
    return result
  }
}

/** A removed local plugin that was off stays off if a later list brings it back. */
export function keepsSetupPluginOff(store: Pick<Store, 'getSettings'>, pluginKey: string): boolean {
  return (
    splitQualifiedPluginKey(pluginKey)?.publisher === LOCAL_PLUGIN_PUBLISHER &&
    normalizePluginIdList(store.getSettings().disabledPlugins).includes(pluginKey)
  )
}
