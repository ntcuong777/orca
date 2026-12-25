// FORK(trusted-plugin) begin: read-only copies go too
// was: import { realpath, rm } from 'node:fs/promises'
import { realpath } from 'node:fs/promises'
// FORK(trusted-plugin) end
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { isQualifiedPluginKey } from '../../../shared/plugins/manifest/plugin-manifest'
import { removePluginLock } from '../../../shared/plugins/installation/plugin-install-lockfile'
// FORK(trusted-plugin) begin: import
import {
  isSetupTrustedInstall,
  recordedPluginInstall
} from '../../../shared/plugins/installation/plugin-setup-trusted'
// FORK(trusted-plugin) end
import { readPluginLockfile, writePluginLockfile } from './plugin-install-lockfile-store'
import { serializePluginMutation } from './plugin-mutation-queue'
// FORK(trusted-plugin) begin: import
import { removePluginTree } from './plugin-removable-folders'
// FORK(trusted-plugin) end
import { assertPluginIsNotRequired } from './plugin-team-install-policy'

type PluginRemovalInput = {
  pluginsDir: string
  pluginsDataDir: string
  pluginKey: string
  /** Runs under the mutation lock before any file is deleted (e.g. revoking consent). */
  beforeRemove?: () => void | Promise<void>
}

export async function removeInstalledPlugin(input: PluginRemovalInput): Promise<void> {
  await serializePluginMutation(input.pluginsDir, async () => {
    if (!isQualifiedPluginKey(input.pluginKey)) {
      throw new Error(`invalid qualified plugin key: ${input.pluginKey}`)
    }
    const lock = await readPluginLockfile(input.pluginsDir)
    const entry = lock.plugins[input.pluginKey]
    if (entry?.source.kind === 'bundled') {
      throw new Error(`cannot remove protected plugin ${input.pluginKey}`)
    }
    assertPluginIsNotRequired(entry)
    await input.beforeRemove?.()
    await removePluginFiles(input)
  })
}

/** Removes a bundled install this Orca release no longer ships; any other source is left alone. */
export async function retireBundledPlugin(input: PluginRemovalInput): Promise<boolean> {
  return serializePluginMutation(input.pluginsDir, async () => {
    if (!isQualifiedPluginKey(input.pluginKey)) {
      throw new Error(`invalid qualified plugin key: ${input.pluginKey}`)
    }
    const source = (await readPluginLockfile(input.pluginsDir)).plugins[input.pluginKey]?.source
    if (source?.kind !== 'bundled' || source.bundleId !== input.pluginKey) {
      return false
    }
    await input.beforeRemove?.()
    await removePluginFiles(input)
    return true
  })
}

// FORK(trusted-plugin) begin: retire a setup install
/**
 * Removes a setup-trusted install that left this computer's list; any other source is left alone.
 * `keepData`: a development folder holds the key, so only the installed copy and its record go.
 */
export async function retireSetupTrustedPlugin(
  input: PluginRemovalInput & { storeDir: string; keepData: boolean }
): Promise<boolean> {
  return serializePluginMutation(input.pluginsDir, async () => {
    if (!isQualifiedPluginKey(input.pluginKey)) {
      throw new Error(`invalid qualified plugin key: ${input.pluginKey}`)
    }
    const entry = (await readPluginLockfile(input.pluginsDir)).plugins[input.pluginKey]
    if (!entry || !isSetupTrustedInstall(recordedPluginInstall(entry), input.storeDir)) {
      return false
    }
    if (input.keepData) {
      await removeResolvedPluginDirectory(input.pluginsDir, input.pluginKey)
      await removeLockEntry(input)
    } else {
      await input.beforeRemove?.()
      await removePluginFiles(input)
    }
    return true
  })
}

// FORK(trusted-plugin) end
// FORK(trusted-plugin) begin: why the order of removal
// Why the data second: when the installed copy cannot be removed, the data must still be there.
// FORK(trusted-plugin) end
async function removePluginFiles(input: PluginRemovalInput): Promise<void> {
  await removeResolvedPluginDirectory(input.pluginsDir, input.pluginKey)
  await removeResolvedPluginDirectory(input.pluginsDataDir, input.pluginKey)
  // FORK(trusted-plugin) begin: one function for the record, used by both removals
  await removeLockEntry(input)
}

async function removeLockEntry(input: PluginRemovalInput): Promise<void> {
  // FORK(trusted-plugin) end
  await writePluginLockfile(
    input.pluginsDir,
    removePluginLock(await readPluginLockfile(input.pluginsDir), input.pluginKey)
  )
}

async function removeResolvedPluginDirectory(rootDir: string, pluginKey: string): Promise<void> {
  const rootReal = await realpathIfPresent(resolve(rootDir))
  const targetReal = rootReal ? await realpathIfPresent(resolve(rootDir, pluginKey)) : null
  if (!rootReal || !targetReal) {
    return
  }
  const fromRoot = relative(rootReal, targetReal)
  if (
    fromRoot.length === 0 ||
    isAbsolute(fromRoot) ||
    fromRoot === '..' ||
    fromRoot.startsWith(`..${sep}`)
  ) {
    throw new Error(`refusing to remove plugin path outside ${rootReal}`)
  }
  // FORK(trusted-plugin) begin: read-only copies go too
  // was: await rm(resolve(rootDir, pluginKey), { recursive: true, force: true })
  await removePluginTree(resolve(rootDir, pluginKey))
  // FORK(trusted-plugin) end
}

async function realpathIfPresent(path: string): Promise<string | null> {
  try {
    return await realpath(path)
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return null
    }
    throw error
  }
}
