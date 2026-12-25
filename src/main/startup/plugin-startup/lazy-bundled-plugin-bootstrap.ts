import { app } from 'electron'
import { pluginHostVersion } from '../../../shared/plugins/installation/plugin-host-version'
import type { DesktopCore } from '../../core-desktop/desktop-core'
import type { Store } from '../../persistence/loading-store/store'
import { approveBundledPluginsFromStore } from '../../plugins/bootstrap/plugin-bundled-approval'
import { PluginBundledBootstrapCoordinator } from '../../plugins/bootstrap/plugin-bundled-bootstrap-coordinator'
import { SETUP_TRUSTED_PLUGIN_LIST_PATH } from '../../plugins/bootstrap/plugin-setup-trusted-list'
import { createSetupTrustedPluginRun, keepsSetupPluginOff } from './setup-trusted-plugin-startup'
import type { clearRemovedPluginSettings } from '../../plugins/installation/plugin-removal-settings'
import type { clearPluginFrameStorage } from '../../plugins/panels/guest-isolation/plugin-frame-guest-sessions'
import type { markPendingPluginFrameClear } from '../../plugins/panels/guest-isolation/plugin-frame-storage-cleanup'
import type { PluginService } from '../../plugins/plugin-service'
import { isPluginSystemEffectivelyEnabled } from './idle-plugin-inventory'

/** Defers loading bundled-plugin retirement helpers while keeping startup bootstrap in the plugin-startup chunk. */
export function createLazyBundledPluginBootstrapRequester(
  core: DesktopCore,
  store: Store,
  pluginService: PluginService,
  bundledPluginRoot: string,
  registerRollback: (undo: () => void) => void
): () => void {
  type RetirementHelpers = {
    clearRemovedPluginSettings: typeof clearRemovedPluginSettings
    clearPluginFrameStorage: typeof clearPluginFrameStorage
    markPendingPluginFrameClear: typeof markPendingPluginFrameClear
  }
  let retirementHelpers: RetirementHelpers | null = null
  const loadRetirementHelpers = async (): Promise<RetirementHelpers> => {
    if (!retirementHelpers) {
      const [
        { clearRemovedPluginSettings },
        { clearPluginFrameStorage },
        { markPendingPluginFrameClear }
      ] = await Promise.all([
        import('../../plugins/installation/plugin-removal-settings'),
        import('../../plugins/panels/guest-isolation/plugin-frame-guest-sessions'),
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

  // Load both retirement helpers and persist pending-clear marker before removal starts.
  const beforeRetire = async (pluginKey: string): Promise<void> => {
    const helpers = await loadRetirementHelpers()
    await helpers.markPendingPluginFrameClear(app.getPath('userData'), pluginKey)
    helpers.clearRemovedPluginSettings(store, pluginKey, {
      keepDisabled: keepsSetupPluginOff(store, pluginKey)
    })
  }
  const afterRetire = async (pluginKey: string): Promise<void> => {
    const helpers = retirementHelpers ?? (await loadRetirementHelpers())
    await helpers.clearPluginFrameStorage(pluginKey)
  }

  let coordinator: PluginBundledBootstrapCoordinator | null = null
  const getCoordinator = (): PluginBundledBootstrapCoordinator =>
    (coordinator ??= new PluginBundledBootstrapCoordinator({
      root: bundledPluginRoot,
      userDataPath: app.getPath('userData'),
      hostVersion: pluginHostVersion(app.getVersion()),
      isEnabled: () => isPluginSystemEffectivelyEnabled(store.getSettings()),
      blockedPluginReason: (pluginKey) => core.pluginKillListService?.reason(pluginKey) ?? null,
      beforeRetire,
      afterRetire,
      refreshPlugins: () => core.pluginService?.refresh() ?? Promise.resolve(),
      approveContentPlugins: (pluginKeys) =>
        approveBundledPluginsFromStore(store, pluginService, pluginKeys),
      // Why Linux only: elsewhere the path means nothing, and Windows reports no file owner.
      ...(process.platform === 'linux'
        ? {
            afterBootstrap: createSetupTrustedPluginRun({
              listPath: SETUP_TRUSTED_PLUGIN_LIST_PATH,
              userDataPath: app.getPath('userData'),
              store,
              pluginService,
              hostVersion: pluginHostVersion(app.getVersion()),
              killListReason: (pluginKey) => core.pluginKillListService?.reason(pluginKey) ?? null,
              beforeRetire,
              afterRetire
            })
          }
        : {})
    }))

  const request = (): void => {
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
}
