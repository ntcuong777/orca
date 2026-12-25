import { splitQualifiedPluginKey } from '../catalog/plugin-marketplace'
import type { PluginLockEntry } from './plugin-install-lockfile'
import { LOCAL_PLUGIN_PUBLISHER } from './plugin-publisher-derivation'

export const SETUP_TRUSTED_STORE_DIR = '/nix/store'

/** What Orca recorded of an install, as the lockfile or the plugin list gives it. */
export type RecordedPluginInstall = {
  pluginKey: string
  sourceKind: string | undefined
  /** The folder, for a local folder install. */
  sourcePath: string | undefined
  resolvedCommit: string | null | undefined
  contentHash: string | undefined
}

export function recordedPluginInstall(entry: PluginLockEntry): RecordedPluginInstall {
  return {
    pluginKey: entry.pluginKey,
    sourceKind: entry.source.kind,
    sourcePath: entry.source.kind === 'local-path' ? entry.source.path : undefined,
    resolvedCommit: entry.resolvedCommit,
    contentHash: entry.contentHash
  }
}

/**
 * What tells a setup install from a folder the person installed: the content hash stands where a
 * Git commit would, which a folder install leaves empty.
 */
export function hasSetupTrustedMark(install: RecordedPluginInstall): boolean {
  return (
    install.sourceKind === 'local-path' &&
    splitQualifiedPluginKey(install.pluginKey)?.publisher === LOCAL_PLUGIN_PUBLISHER &&
    install.contentHash !== undefined &&
    install.resolvedCommit === install.contentHash
  )
}

/**
 * Whether this computer's trusted list made the install. It is recorded as a local folder install
 * from the read-only store, so an Orca without this code keeps it as one and loses nothing.
 */
export function isSetupTrustedInstall(
  install: RecordedPluginInstall,
  storeDir: string = SETUP_TRUSTED_STORE_DIR
): boolean {
  return hasSetupTrustedMark(install) && (install.sourcePath?.startsWith(`${storeDir}/`) ?? false)
}
