import { errorMessage } from '../../../shared/errors/error-message'
import {
  isSetupTrustedInstall,
  recordedPluginInstall
} from '../../../shared/plugins/installation/plugin-setup-trusted'
import { getPluginsDataDir, getUserPluginsDir } from '../discovery/plugin-discovery'
import { readPluginLockfile } from '../installation/plugin-install-lockfile-store'
import {
  inspectPluginInstallTree,
  installStagedPluginTree
} from '../installation/plugin-install-staging'
import { serializePluginMutation } from '../installation/plugin-mutation-queue'
import { retireSetupTrustedPlugin } from '../installation/plugin-removal'
import {
  bundledInstallIsIntact,
  type PluginBundledBootstrapResult
} from './plugin-bundled-bootstrap'
import type { SetupTrustedPlugin, SetupTrustedPluginList } from './plugin-setup-trusted-list'

type SetupTrustedBootstrap = {
  /** Only a list that was read: a missing or unusable one installs and removes nothing. */
  list: Extract<SetupTrustedPluginList, { kind: 'read' }>
  userDataPath: string
  hostVersion: string
  blockedPluginReason: (pluginKey: string) => string | null
  /** Data and approval are shared by key, so a removal leaves both to such a folder. */
  developmentFolderMayHold: (pluginKey: string) => boolean
  beforeRetire: (pluginKey: string) => void | Promise<void>
  afterRetire: (pluginKey: string) => void | Promise<void>
}

type Installed = {
  outcome: 'installed' | 'unchanged'
  /** The consent fingerprint of the copy the record named before this run, if any. */
  previousFingerprint: string | undefined
}

export type SetupTrustedBootstrapResult = PluginBundledBootstrapResult & {
  previousFingerprints: ReadonlyMap<string, string>
}

/** Installs what the list names and removes the setup installs it no longer names. */
export async function bootstrapSetupTrustedPlugins(
  options: SetupTrustedBootstrap
): Promise<SetupTrustedBootstrapResult> {
  const previousFingerprints = new Map<string, string>()
  const result: PluginBundledBootstrapResult = {
    installed: [],
    unchanged: [],
    retired: [],
    errors: []
  }
  const { list } = options
  const pluginsDir = getUserPluginsDir(options.userDataPath)
  const failed = (pluginKey: string, error: unknown): void => {
    result.errors.push({ pluginKey, error: errorMessage(error) })
  }
  for (const plugin of list.plugins) {
    try {
      const { outcome, previousFingerprint } = await installListedPlugin(
        pluginsDir,
        plugin,
        options
      )
      result[outcome].push(plugin.pluginKey)
      if (previousFingerprint !== undefined) {
        previousFingerprints.set(plugin.pluginKey, previousFingerprint)
      }
    } catch (error) {
      failed(plugin.pluginKey, error)
    }
  }
  const listed = new Set([...list.plugins, ...list.refused].map((entry) => entry.pluginKey))
  const lock = await readPluginLockfile(pluginsDir)
  for (const [pluginKey, locked] of Object.entries(lock.plugins)) {
    if (
      listed.has(pluginKey) ||
      !isSetupTrustedInstall(recordedPluginInstall(locked), list.storeDir)
    ) {
      continue
    }
    try {
      const keepData = options.developmentFolderMayHold(pluginKey)
      const retired = await retireSetupTrustedPlugin({
        pluginsDir,
        pluginsDataDir: getPluginsDataDir(options.userDataPath),
        pluginKey,
        storeDir: list.storeDir,
        keepData,
        beforeRemove: () => options.beforeRetire(pluginKey)
      })
      if (retired) {
        result.retired.push(pluginKey)
      }
      if (retired && !keepData) {
        await options.afterRetire(pluginKey)
      }
    } catch (error) {
      failed(pluginKey, error)
    }
  }
  return { ...result, previousFingerprints }
}

async function installListedPlugin(
  pluginsDir: string,
  { pluginKey, sourcePath, contentHash }: SetupTrustedPlugin,
  { list, hostVersion, blockedPluginReason }: SetupTrustedBootstrap
): Promise<Installed> {
  return serializePluginMutation(pluginsDir, async () => {
    const locked = (await readPluginLockfile(pluginsDir)).plugins[pluginKey]
    // Why: an install from anywhere else is the person's choice; it is never replaced.
    if (locked && !isSetupTrustedInstall(recordedPluginInstall(locked), list.storeDir)) {
      throw new Error(
        'it is installed from somewhere else, so the copy this computer trusts is not used'
      )
    }
    if (
      locked?.contentHash === contentHash &&
      (await bundledInstallIsIntact(pluginsDir, pluginKey, contentHash))
    ) {
      return { outcome: 'unchanged', previousFingerprint: locked.consentFingerprint }
    }
    const identity = { pluginKey }
    const source = await inspectPluginInstallTree({ rootDir: sourcePath, hostVersion, identity })
    if (!source.ok) {
      throw new Error(source.error)
    }
    if (source.contentHash !== contentHash) {
      throw new Error("plugin content does not match the hash in this computer's trusted list")
    }
    const installed = await installStagedPluginTree({
      pluginsDir,
      stagingDir: sourcePath,
      hostVersion,
      source: { kind: 'local-path', path: sourcePath },
      // The mark of a setup install: see isSetupTrustedInstall.
      resolvedCommit: contentHash,
      identity,
      expectedContentHash: contentHash,
      blockedPluginReason
    })
    if (!installed.ok) {
      throw new Error(installed.error)
    }
    return { outcome: 'installed', previousFingerprint: locked?.consentFingerprint }
  })
}
