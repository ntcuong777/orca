import type { Stats } from 'node:fs'
import { lstat, readFile, readlink, realpath } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { z } from 'zod'
import { isQualifiedPluginKey } from '../../../shared/plugins/frames/plugin-tab-key'
import { splitQualifiedPluginKey } from '../../../shared/plugins/catalog/plugin-marketplace'
import { LOCAL_PLUGIN_PUBLISHER } from '../../../shared/plugins/installation/plugin-publisher-derivation'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { errorMessage } from '../../../shared/errors/error-message'

// The plugins this computer's setup vouches for, each pinned to one content hash. Only root may be
// able to write the list: whoever can, runs code in Orca without a question.

/** Constant on purpose: no environment variable, setting or argument may move it. */
export const SETUP_TRUSTED_PLUGIN_LIST_PATH = '/etc/orca/trusted-plugins.json'
const LIST_MAX_BYTES = 64 * 1024
const MAX_LINK_HOPS = 40

/** What the checks ask of the computer. Tests stand in for it; the app always uses the real one. */
export type SetupTrustHost = {
  storeDir: string
  lstat: (path: string) => Promise<Stats>
}

const systemHost: SetupTrustHost = { storeDir: '/nix/store', lstat }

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
  host: SetupTrustHost = systemHost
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
  host: SetupTrustHost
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

/**
 * The real file behind the absolute `path`. Throws unless only root can change it, every folder on
 * the way to it (from `/`), and every link followed, so also the folders that hold those links.
 */
export async function resolveRootOwned(
  path: string,
  host: SetupTrustHost = systemHost
): Promise<string> {
  if (!isAbsolute(path)) {
    throw new Error(`${path} is not an absolute path`)
  }
  await assertRootOnly(sep, host)
  return walkRootOwned(sep, pathNames(path), MAX_LINK_HOPS, host)
}

/** `folder` holds no link and was checked; `names` are still to be followed from it. */
async function walkRootOwned(
  folder: string,
  names: readonly string[],
  linksLeft: number,
  host: SetupTrustHost
): Promise<string> {
  const [name, ...rest] = names
  if (name === undefined) {
    return folder
  }
  const path = join(folder, name)
  const entry = await assertRootOnly(path, host)
  if (!entry.isSymbolicLink()) {
    return walkRootOwned(path, rest, linksLeft, host)
  }
  if (linksLeft === 0) {
    throw new Error(`too many links at ${path}`)
  }
  const target = await readlink(path)
  return walkRootOwned(
    isAbsolute(target) ? sep : folder,
    [...pathNames(target), ...rest],
    linksLeft - 1,
    host
  )
}

function pathNames(path: string): string[] {
  return path.split(sep).filter((name) => name !== '')
}

async function assertRootOnly(path: string, host: SetupTrustHost): Promise<Stats> {
  const entry = await host.lstat(path)
  // A link's own mode means nothing: who may replace it is decided by the folder that holds it.
  const writableByOthers = !entry.isSymbolicLink() && (entry.mode & 0o022) !== 0
  // Why the store is let through: it is root:nixbld with mode 1775, so that build users can add
  // paths. The sticky bit stops them from renaming or removing a path that root owns, and every
  // path followed below it must be root's. World-writable is never accepted.
  const isStickyStore =
    path === host.storeDir &&
    entry.isDirectory() &&
    (entry.mode & 0o1000) !== 0 &&
    (entry.mode & 0o002) === 0
  if (entry.uid !== 0 || (writableByOthers && !isStickyStore)) {
    throw new Error(`${path} can be changed by someone other than root`)
  }
  return entry
}
