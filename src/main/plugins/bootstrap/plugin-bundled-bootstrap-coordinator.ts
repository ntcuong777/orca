import {
  bootstrapBundledPlugins,
  type PluginBundledBootstrapResult
} from './plugin-bundled-bootstrap'
import { hasOfficialPluginPublisher } from '../../../shared/plugins/catalog/plugin-marketplace'
import type { SetupTrustedPlugin, SetupTrustedPluginList } from './plugin-setup-trusted-list'

type PluginBundledBootstrapRequest = Parameters<typeof bootstrapBundledPlugins>[0]

export class PluginBundledBootstrapCoordinator {
  private readonly options: PluginBundledBootstrapRequest & {
    isEnabled: () => boolean
    refreshPlugins: () => Promise<void>
    /** Turns on shipped plugins that are content only; anything else waits for review. */
    approveContentPlugins?: (pluginKeys: readonly string[]) => Promise<void>
    readSetupTrustedPlugins?: () => Promise<SetupTrustedPluginList>
    /** Gets only the listed plugins this run installed or found intact. */
    approveSetupTrustedPlugins?: (plugins: readonly SetupTrustedPlugin[]) => Promise<void>
    bootstrap?: typeof bootstrapBundledPlugins
  }
  private pending: Promise<void> = Promise.resolve()

  constructor(options: PluginBundledBootstrapCoordinator['options']) {
    this.options = options
  }

  request(): Promise<PluginBundledBootstrapResult | null> {
    const run = this.pending.then(() => this.runOnce())
    // Preserve overlapping startup/toggle request order even after resource-read failure.
    this.pending = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  private async runOnce(): Promise<PluginBundledBootstrapResult | null> {
    if (!this.options.isEnabled()) {
      return null
    }
    const setupTrusted = await this.options.readSetupTrustedPlugins?.()
    const result = await (this.options.bootstrap ?? bootstrapBundledPlugins)({
      root: this.options.root,
      userDataPath: this.options.userDataPath,
      hostVersion: this.options.hostVersion,
      ...(this.options.blockedPluginReason
        ? { blockedPluginReason: this.options.blockedPluginReason }
        : {}),
      ...(this.options.beforeRetire ? { beforeRetire: this.options.beforeRetire } : {}),
      ...(this.options.afterRetire ? { afterRetire: this.options.afterRetire } : {}),
      ...(setupTrusted ? { setupTrusted } : {})
    })
    if (result.installed.length > 0 || result.retired.length > 0) {
      await this.options.refreshPlugins()
    }
    const present = [...result.installed, ...result.unchanged]
    // Why official only: a release vouches for what it ships, not for this computer's plugins.
    await this.options.approveContentPlugins?.(present.filter(hasOfficialPluginPublisher))
    if (setupTrusted?.kind === 'read') {
      await this.options.approveSetupTrustedPlugins?.(
        setupTrusted.plugins.filter((plugin) => present.includes(plugin.pluginKey))
      )
    }
    return result
  }
}
