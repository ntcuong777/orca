import { readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { findTeamPluginBlock, teamAllowsPluginInstallSource } from './plugin-team-install-policy'
import { requiredPluginInstallError } from './required-plugin-release-policy'
import {
  PLUGIN_CONTENT_HASH_PATTERN,
  upsertPluginLock,
  type PluginLockEntry
} from '../../../shared/plugins/installation/plugin-install-lockfile'
// FORK(trusted-plugin) begin: import
import {
  hasSetupTrustedMark,
  recordedPluginInstall
} from '../../../shared/plugins/installation/plugin-setup-trusted'
// FORK(trusted-plugin) end
import {
  readPluginCurrentPointer,
  restorePluginCurrentPointer,
  writePluginCurrentPointer
} from './plugin-current-pointer'
import { readPluginLockfile, writePluginLockfile } from './plugin-install-lockfile-store'
import {
  prunePluginInstallProvenance,
  readPluginInstallProvenance,
  writePluginInstallProvenance
} from './plugin-install-provenance'

/** Publish recoverable executable/provenance identity; retain one predecessor for rollback. */
export async function publishPluginInstall(input: {
  pluginsDir: string
  pluginDir: string
  entry: PluginLockEntry
}): Promise<void> {
  const previousContentHash = await readPluginCurrentPointer(input.pluginDir)
  const currentLock = await readPluginLockfile(input.pluginsDir)
  const provenanceCandidate =
    previousContentHash === input.entry.contentHash
      ? await readPluginInstallProvenance(input.pluginDir, input.entry.contentHash)
      : null
  const matchesCurrentIdentity = (entry: PluginLockEntry | undefined | null): boolean =>
    entry?.pluginKey === input.entry.pluginKey && entry.contentHash === input.entry.contentHash
  const existingProvenance = matchesCurrentIdentity(provenanceCandidate)
    ? provenanceCandidate
    : null
  const legacyLockEntry = currentLock.plugins[input.entry.pluginKey]
  const legacyCurrentEntry =
    previousContentHash === input.entry.contentHash && matchesCurrentIdentity(legacyLockEntry)
      ? legacyLockEntry
      : null
  // Same-byte reinstalls preserve immutable provenance; interrupted source changes must not appear published.
  // FORK(trusted-plugin) begin: the person's install replaces a setup record
  // was: const publishedEntry = existingProvenance ?? legacyCurrentEntry ?? input.entry
  const recordedEntry = existingProvenance ?? legacyCurrentEntry
  // Why: a setup record goes when this computer's list drops it, so an install of the same bytes by
  // the person must replace it.
  const replacesSetupRecord =
    !!recordedEntry &&
    hasSetupTrustedMark(recordedPluginInstall(recordedEntry)) &&
    !hasSetupTrustedMark(recordedPluginInstall(input.entry))
  const publishedEntry = replacesSetupRecord ? input.entry : (recordedEntry ?? input.entry)
  // FORK(trusted-plugin) end
  const policyError = pluginInstallPolicyError(publishedEntry)
  if (policyError) {
    throw new Error(policyError)
  }
  const nextLock = upsertPluginLock(currentLock, publishedEntry)
  // Provenance repairs crashes between pointer and global-index publication.
  // FORK(trusted-plugin) begin: the person's install replaces a setup record
  // was: if (!existingProvenance) {
  if (!existingProvenance || replacesSetupRecord) {
    // FORK(trusted-plugin) end
    await writePluginInstallProvenance(input.pluginDir, publishedEntry)
  }
  const currentPolicyError = pluginInstallPolicyError(publishedEntry)
  if (currentPolicyError) {
    throw new Error(currentPolicyError)
  }
  await writePluginCurrentPointer(input.pluginDir, input.entry.contentHash)
  try {
    await writePluginLockfile(input.pluginsDir, nextLock)
  } catch (publicationError) {
    try {
      await restorePluginCurrentPointer(input.pluginDir, previousContentHash)
    } catch (rollbackError) {
      throw new AggregateError(
        [publicationError, rollbackError],
        'plugin install publication and pointer rollback both failed'
      )
    }
    throw publicationError
  }
  // Reinstalling B must not collapse an existing A rollback into {B}.
  if (previousContentHash !== input.entry.contentHash) {
    await pruneHistoricalVersions(
      input.pluginDir,
      new Set(
        [input.entry.contentHash, previousContentHash].filter(
          (hash): hash is string =>
            typeof hash === 'string' && PLUGIN_CONTENT_HASH_PATTERN.test(hash)
        )
      )
    ).catch(() => undefined)
  }
}

function pluginInstallPolicyError(entry: PluginLockEntry): string | null {
  if (entry.source.kind === 'bundled') {
    return null
  }
  return (
    findTeamPluginBlock(entry.pluginKey)?.reason ??
    (!teamAllowsPluginInstallSource(entry.source)
      ? 'This plugin source is turned off by your team.'
      : requiredPluginInstallError(entry))
  )
}

async function pruneHistoricalVersions(pluginDir: string, retained: ReadonlySet<string>) {
  const entries = await readdir(pluginDir, { withFileTypes: true })
  await Promise.all(
    entries
      .filter(
        (entry) =>
          entry.isDirectory() &&
          PLUGIN_CONTENT_HASH_PATTERN.test(entry.name) &&
          !retained.has(entry.name)
      )
      .map((entry) => rm(join(pluginDir, entry.name), { recursive: true, force: true }))
  )
  await prunePluginInstallProvenance(pluginDir, retained)
}
