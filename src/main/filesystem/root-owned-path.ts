import type { Stats } from 'node:fs'
import { lstat, readlink } from 'node:fs/promises'
import { isAbsolute, join, sep } from 'node:path'

// Apart from the plugins on purpose: startup reads files with this too, and may not load a plugin module.

const MAX_LINK_HOPS = 40

/** What the checks ask of the computer. Tests stand in for it; the app always uses the real one. */
export type RootOwnedPathHost = {
  storeDir: string
  lstat: (path: string) => Promise<Stats>
}

export const systemRootOwnedPathHost: RootOwnedPathHost = { storeDir: '/nix/store', lstat }

/**
 * The real file behind the absolute `path`. Throws unless only root can change it, every folder on
 * the way to it (from `/`), and every link followed, so also the folders that hold those links.
 */
export async function resolveRootOwned(
  path: string,
  host: RootOwnedPathHost = systemRootOwnedPathHost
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
  host: RootOwnedPathHost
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

async function assertRootOnly(path: string, host: RootOwnedPathHost): Promise<Stats> {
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
