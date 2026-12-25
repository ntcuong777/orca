import { chmod, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'

/** A copy keeps its source's modes. A source in a read-only store (Nix) would leave folders whose
 *  files nobody can remove, so no later update, reinstall or removal of the plugin would work. */
export async function makePluginFoldersRemovable(folder: string): Promise<void> {
  await chmod(folder, (await stat(folder)).mode | 0o200)
  const entries = await readdir(folder, { withFileTypes: true })
  await Promise.all(
    entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => makePluginFoldersRemovable(join(folder, entry.name)))
  )
}
