import { normalizePluginIdList } from '../../../shared/plugins/approval/plugin-consent-state'
import { isSetupTrustedInstall } from '../../../shared/plugins/installation/plugin-setup-trusted'
import type { Store } from '../../persistence/loading-store/store'
import { approveSetupTrustedPlugins } from '../../plugins/bootstrap/plugin-setup-trusted-approval'
import {
  readSetupTrustedPluginList,
  type SetupTrustedPlugin,
  type SetupTrustedPluginList,
  type SetupTrustHost
} from '../../plugins/bootstrap/plugin-setup-trusted-list'
import {
  findTeamPluginBlock,
  teamAllowsMemberPluginSource
} from '../../plugins/installation/plugin-team-install-policy'
import type { PluginService } from '../../plugins/plugin-service'

/** The two steps the bundled bootstrap takes for the plugins this computer's setup trusts. */
export function createSetupTrustedPluginStartup(input: {
  listPath: string
  store: Store
  pluginService: PluginService
  hostVersion: string
  killListReason: (pluginKey: string) => string | null
  host?: SetupTrustHost
}): {
  readSetupTrustedPlugins: () => Promise<SetupTrustedPluginList>
  approveSetupTrustedPlugins: (plugins: readonly SetupTrustedPlugin[]) => Promise<void>
} {
  const { listPath, store, pluginService, hostVersion, killListReason, host } = input
  return {
    readSetupTrustedPlugins: async () => {
      const list = await readSetupTrustedPluginList(listPath, host)
      if (list.kind === 'ignored') {
        console.warn(`[plugins] ignoring ${listPath}: ${list.reason}`)
      }
      for (const entry of list.kind === 'read' ? list.refused : []) {
        console.warn(`[plugins] ignoring ${entry.pluginKey} in ${listPath}: ${entry.reason}`)
      }
      return list
    },
    approveSetupTrustedPlugins: (plugins) =>
      approveSetupTrustedPlugins(plugins, {
        store,
        pluginService,
        hostVersion,
        forbiddenReason: (pluginKey) =>
          killListReason(pluginKey) ??
          findTeamPluginBlock(pluginKey)?.reason ??
          (teamAllowsMemberPluginSource()
            ? null
            : 'your team allows only plugins from its catalogs')
      })
  }
}

/** A retired setup plugin that was off stays off if a later list brings it back. */
export function keepsSetupPluginOff(store: Pick<Store, 'getSettings'>, pluginKey: string): boolean {
  return (
    isSetupTrustedInstall(pluginKey, 'bundled') &&
    normalizePluginIdList(store.getSettings().disabledPlugins).includes(pluginKey)
  )
}
