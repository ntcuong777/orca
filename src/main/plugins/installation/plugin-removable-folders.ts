import { chmod, lstat, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'

/** A copy keeps its source's modes. A source in a read-only store (Nix) would leave folders whose
 *  files nobody can remove, so no later update, reinstall or removal of the plugin would work.
 *  A missing folder is left as it is. */
export async function makePluginFoldersRemovable(folder: string): Promise<void> {
  const found = await lstat(folder).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') {
      return null
    }
    throw error
  })
  if (!found?.isDirectory()) {
    return
  }
  await chmod(folder, found.mode | 0o200)
  const entries = await readdir(folder, { withFileTypes: true })
  await Promise.all(
    entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => makePluginFoldersRemovable(join(folder, entry.name)))
  )
}

/** Removes a copied tree also when a stopped copy left its folders read-only. */
export async function removePluginTree(folder: string): Promise<void> {
  await makePluginFoldersRemovable(folder)
  await rm(folder, { recursive: true, force: true })
}
