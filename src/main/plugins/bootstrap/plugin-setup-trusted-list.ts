import { readFile, realpath } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { z } from 'zod'
import { isQualifiedPluginKey } from '../../../shared/plugins/frames/plugin-tab-key'
import { splitQualifiedPluginKey } from '../../../shared/plugins/catalog/plugin-marketplace'
import { LOCAL_PLUGIN_PUBLISHER } from '../../../shared/plugins/installation/plugin-publisher-derivation'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { errorMessage } from '../../../shared/errors/error-message'
import {
  resolveRootOwned,
  systemRootOwnedPathHost,
  type RootOwnedPathHost
} from '../../filesystem/root-owned-path'

// The plugins this computer's setup vouches for, each pinned to one content hash. Only root may be
// able to write the list: whoever can, runs code in Orca without a question.

/** Constant on purpose: no environment variable, setting or argument may move it. */
export const SETUP_TRUSTED_PLUGIN_LIST_PATH = '/etc/orca/trusted-plugins.json'
const LIST_MAX_BYTES = 64 * 1024

export type SetupTrustedPlugin = { pluginKey: string; sourcePath: string; contentHash: string }

export type SetupTrustedPluginList =
  | { kind: 'missing' }
  /** Nothing in it counts, and nothing installed from an earlier list is removed. The same holds
   *  for a missing list. */
  | { kind: 'ignored'; reason: string }
  | {
      kind: 'read'
      /** The folder every listed plugin lies below. */
      storeDir: string
      plugins: SetupTrustedPlugin[]
      /** Listed but unusable: not installed or approved, and not removed either. */
      refused: { pluginKey: string; reason: string }[]
    }

const listSchema = lazyZodSchema(() =>
  z
    .object({
      version: z.literal(1),
      plugins: z
        .array(
          z
            .object({
              pluginKey: z.string().refine(isQualifiedPluginKey, 'invalid qualified plugin key'),
              path: z.string().min(1).max(4096),
              contentHash: z.string().regex(/^[0-9a-f]{64}$/)
            })
            .strict()
        )
        .max(32)
    })
    .strict()
    .refine(
      (list) => new Set(list.plugins.map((entry) => entry.pluginKey)).size === list.plugins.length,
      'a plugin key is listed twice'
    )
)

export async function readSetupTrustedPluginList(
  listPath: string,
  host: RootOwnedPathHost = systemRootOwnedPathHost
): Promise<SetupTrustedPluginList> {
  try {
    await host.lstat(listPath)
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'ENOENT'
      ? { kind: 'missing' }
      : { kind: 'ignored', reason: oneLine(error) }
  }
  try {
    const file = await resolveRootOwned(listPath, host)
    const metadata = await host.lstat(file)
    if (!metadata.isFile() || metadata.size > LIST_MAX_BYTES) {
      throw new Error(`not a file of at most ${LIST_MAX_BYTES} bytes`)
    }
    const list = listSchema.parse(JSON.parse(await readFile(file, 'utf8')))
    const checked = await Promise.all(list.plugins.map((entry) => checkEntry(entry, host)))
    return {
      kind: 'read',
      storeDir: host.storeDir,
      plugins: checked.flatMap((entry) => ('sourcePath' in entry ? [entry] : [])),
      refused: checked.flatMap((entry) => ('reason' in entry ? [entry] : []))
    }
  } catch (error) {
    return { kind: 'ignored', reason: oneLine(error) }
  }
}

/** A schema or JSON error spans lines; the log gets one. */
function oneLine(error: unknown): string {
  const text =
    error instanceof z.ZodError
      ? error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')
      : errorMessage(error)
  return text.replace(/\s+/g, ' ')
}

async function checkEntry(
  entry: { pluginKey: string; path: string; contentHash: string },
  host: RootOwnedPathHost
): Promise<SetupTrustedPlugin | { pluginKey: string; reason: string }> {
  const { pluginKey, contentHash } = entry
  // Why local only: official and catalog names keep their own sources and their own review.
  if (splitQualifiedPluginKey(pluginKey)?.publisher !== LOCAL_PLUGIN_PUBLISHER) {
    return { pluginKey, reason: 'only a local plugin can be trusted by this computer' }
  }
  const named = isAbsolute(entry.path) && isBelow(host.storeDir, resolve(entry.path))
  const sourcePath = named ? await realpath(entry.path).catch(() => null) : null
  return sourcePath && isBelow(host.storeDir, sourcePath)
    ? { pluginKey, sourcePath, contentHash }
    : { pluginKey, reason: `${entry.path} is not a folder below ${host.storeDir}` }
}

function isBelow(folder: string, path: string): boolean {
  const fromFolder = relative(folder, path)
  return (
    fromFolder !== '' &&
    fromFolder !== '..' &&
    !fromFolder.startsWith(`..${sep}`) &&
    !isAbsolute(fromFolder)
  )
}
