import { lstat, readFile } from 'node:fs/promises'
import { z } from 'zod'
import { errorMessage } from '../../../shared/errors/error-message'
import { resolveRootOwned, type RootOwnedPathHost } from '../../filesystem/root-owned-path'

// A file by which this computer's setup tells Orca what to run, such as agent programs or Bots.
// Whoever writes one picks what Orca runs, so only root may be able to.

const MAX_BYTES = 64 * 1024

/** What `load` makes of the JSON at `path`; null with no file, or with one warned about and refused. */
export async function readComputerSetupFile<T>(
  path: string,
  load: (content: unknown) => T | Promise<T>,
  logTag: string,
  host?: RootOwnedPathHost
): Promise<T | null> {
  try {
    await lstat(path)
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return null
    }
  }
  try {
    const file = await resolveRootOwned(path, host)
    const metadata = await lstat(file)
    if (!metadata.isFile() || metadata.size > MAX_BYTES) {
      throw new Error(`not a file of at most ${MAX_BYTES} bytes`)
    }
    return await load(JSON.parse(await readFile(file, 'utf8')))
  } catch (error) {
    const reason =
      error instanceof z.ZodError
        ? error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')
        : errorMessage(error)
    console.warn(`${logTag} ignoring ${path}: ${reason.replace(/\s+/g, ' ')}`)
    return null
  }
}
