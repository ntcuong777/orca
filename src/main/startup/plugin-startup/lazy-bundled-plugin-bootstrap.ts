import type { PluginStartupState } from './plugin-startup-state'
import type { Store } from '../../persistence/loading-store/store'
import { approveBundledPluginsFromStore } from '../../plugins/bootstrap/plugin-bundled-approval'
import { PluginBundledBootstrapCoordinator } from '../../plugins/bootstrap/plugin-bundled-bootstrap-coordinator'
// FORK(trusted-plugin) begin: import
import { SETUP_TRUSTED_PLUGIN_LIST_PATH } from '../../plugins/bootstrap/plugin-setup-trusted-list'
import { createSetupTrustedPluginRun, keepsSetupPluginOff } from './setup-trusted-plugin-startup'
// FORK(trusted-plugin) end
import type { clearRemovedPluginSettings } from '../../plugins/installation/plugin-removal-settings'
import type { PluginStartupHost } from './main-process-plugins'
import type { markPendingPluginFrameClear } from '../../plugins/panels/guest-isolation/plugin-frame-storage-cleanup'
import type { PluginService } from '../../plugins/plugin-service'
import { isPluginSystemEffectivelyEnabled } from './idle-plugin-inventory'

/** Defers loading bundled-plugin retirement helpers while keeping startup bootstrap in the plugin-startup chunk. */
export function createLazyBundledPluginBootstrapRequester(
  // FORK(trusted-plugin) begin: only these services participate in the bootstrap
  // was: core: PluginStartupState,
  core: Pick<PluginStartupState, 'pluginService' | 'pluginKillListService'>,
  // FORK(trusted-plugin) end
  store: Store,
  pluginService: PluginService,
  bundledPluginRoot: string,
  // FORK(trusted-plugin) begin: the caller undoes the settings subscription
  // was: inputs: Pick<PluginStartupHost, 'userDataPath' | 'hostVersion' | 'loadFrameStorageClear'>
  inputs: Pick<PluginStartupHost, 'userDataPath' | 'hostVersion' | 'loadFrameStorageClear'>,
  registerRollback: (undo: () => void) => void
  // FORK(trusted-plugin) end
): () => void {
  type RetirementHelpers = {
    clearRemovedPluginSettings: typeof clearRemovedPluginSettings
    clearPluginFrameStorage: Awaited<ReturnType<PluginStartupHost['loadFrameStorageClear']>>
    markPendingPluginFrameClear: typeof markPendingPluginFrameClear
  }
  let retirementHelpers: RetirementHelpers | null = null
  const loadRetirementHelpers = async (): Promise<RetirementHelpers> => {
    if (!retirementHelpers) {
      const [
        { clearRemovedPluginSettings },
        clearPluginFrameStorage,
        { markPendingPluginFrameClear }
      ] = await Promise.all([
        import('../../plugins/installation/plugin-removal-settings'),
        inputs.loadFrameStorageClear(),
        import('../../plugins/panels/guest-isolation/plugin-frame-storage-cleanup')
      ])
      retirementHelpers = {
        clearRemovedPluginSettings,
        clearPluginFrameStorage,
        markPendingPluginFrameClear
      }
    }
    return retirementHelpers
  }

  // FORK(trusted-plugin) begin: both plugin sources retire the same way
  // Load both retirement helpers and persist pending-clear marker before removal starts.
  const beforeRetire = async (pluginKey: string): Promise<void> => {
    const helpers = await loadRetirementHelpers()
    await helpers.markPendingPluginFrameClear(inputs.userDataPath, pluginKey)
    helpers.clearRemovedPluginSettings(store, pluginKey, {
      keepDisabled: keepsSetupPluginOff(store, pluginKey)
    })
  }
  const afterRetire = async (pluginKey: string): Promise<void> => {
    const helpers = retirementHelpers ?? (await loadRetirementHelpers())
    await helpers.clearPluginFrameStorage(pluginKey)
  }
  // FORK(trusted-plugin) end

  let coordinator: PluginBundledBootstrapCoordinator | null = null
  const getCoordinator = (): PluginBundledBootstrapCoordinator =>
    (coordinator ??= new PluginBundledBootstrapCoordinator({
      root: bundledPluginRoot,
      userDataPath: inputs.userDataPath,
      hostVersion: inputs.hostVersion,
      isEnabled: () => isPluginSystemEffectivelyEnabled(store.getSettings()),
      blockedPluginReason: (pluginKey) => core.pluginKillListService?.reason(pluginKey) ?? null,
      // FORK(trusted-plugin) begin: shared with the setup run
      // was: // Load both retirement helpers and persist pending-clear marker before removal starts.
      // was: beforeRetire: async (pluginKey) => {
      // was:   const helpers = await loadRetirementHelpers()
      // was:   await helpers.markPendingPluginFrameClear(inputs.userDataPath, pluginKey)
      // was:   helpers.clearRemovedPluginSettings(store, pluginKey)
      // was: },
      // was: afterRetire: async (pluginKey) => {
      // was:   const helpers = retirementHelpers ?? (await loadRetirementHelpers())
      // was:   await helpers.clearPluginFrameStorage(pluginKey)
      // was: },
      beforeRetire,
      afterRetire,
      // FORK(trusted-plugin) end
      refreshPlugins: () => core.pluginService?.refresh() ?? Promise.resolve(),
      // FORK(trusted-plugin) begin: then what this computer's setup trusts
      // was: approveContentPlugins: (pluginKeys) =>
      // was:   approveBundledPluginsFromStore(store, pluginService, pluginKeys)
      approveContentPlugins: (pluginKeys) =>
        approveBundledPluginsFromStore(store, pluginService, pluginKeys),
      // Why Linux only: elsewhere the path means nothing, and Windows reports no file owner.
      ...(process.platform === 'linux'
        ? {
            afterBootstrap: createSetupTrustedPluginRun({
              listPath: SETUP_TRUSTED_PLUGIN_LIST_PATH,
              userDataPath: inputs.userDataPath,
              store,
              pluginService,
              hostVersion: inputs.hostVersion,
              killListReason: (pluginKey) => core.pluginKillListService?.reason(pluginKey) ?? null,
              beforeRetire,
              afterRetire
            })
          }
        : {})
      // FORK(trusted-plugin) end
    }))

  // FORK(trusted-plugin) begin: named, to run again later
  // was: return (): void => {
  const request = (): void => {
    // FORK(trusted-plugin) end
    if (!isPluginSystemEffectivelyEnabled(store.getSettings())) {
      return
    }
    void getCoordinator()
      .request()
      .then((result) => {
        for (const failure of result?.errors ?? []) {
          console.warn(`[plugins] failed to publish bundled ${failure.pluginKey}:`, failure.error)
        }
      })
      .catch((error) => console.warn('[plugins] failed to bootstrap bundled plugins:', error))
  }

  // FORK(trusted-plugin) begin: run again when a development folder is unloaded
  if (process.platform === 'linux') {
    // Why: unloading a development folder uncovers the installed copy, which may need approval.
    registerRollback(
      store.onSettingsChanged((updates) => {
        if ('devPluginPaths' in updates) {
          request()
        }
      })
    )
  }
  return request
  // FORK(trusted-plugin) end
}
