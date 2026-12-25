import { existsSync } from 'node:fs'
import { chmod, mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as TeamInstallPolicy from '../../plugins/installation/plugin-team-install-policy'
import type { PluginCliInstallDeps } from '../../plugins/cli/plugin-cli-install'
import { updateAllPluginsFromCli } from '../../plugins/cli/plugin-cli-update'
import {
  installPluginFromLocalPath,
  readPluginLockfile
} from '../../plugins/installation/plugin-install'
import { makePluginFoldersRemovable } from '../../plugins/installation/plugin-removable-folders'
import {
  KEY,
  HOST_VERSION,
  build,
  dataDir,
  installedDir,
  list,
  lockEntry,
  logged,
  pluginFiles,
  root,
  service,
  settings,
  setUpComputer,
  start,
  state,
  tearDownComputer,
  userDataPath,
  writePlugin
} from './setup-trusted-plugin-test-computer'

const team = vi.hoisted(() => ({ memberSources: true }))
vi.mock('../../plugins/installation/plugin-team-install-policy', async (importOriginal) => ({
  ...(await importOriginal<typeof TeamInstallPolicy>()),
  teamAllowsMemberPluginSource: () => team.memberSources,
  teamDevelopmentPluginError: () =>
    team.memberSources ? null : 'Development folders are turned off by your team.'
}))

// Why Linux only: the list is read nowhere else, and these cases need POSIX modes.
describe.skipIf(process.platform !== 'linux')('what a setup-trusted install keeps', () => {
  beforeEach(async () => {
    await setUpComputer()
    team.memberSources = true
  })

  afterEach(tearDownComputer)

  it('approves the next build although a deleted development folder is still listed', async () => {
    await list(await build('desk-1'))
    await start()
    settings.devPluginPaths = [join(root, 'deleted-worktree')]
    await list(await build('desk-2', pluginFiles({ code: 'export default 2\n' })))

    await start()

    expect(state()).toBe('approved')
    expect(logged()).toEqual([])
  })

  it('keeps an approval it did not give, beside a development folder that cannot be read', async () => {
    await list(await build('desk-1'))
    await start()
    settings.devPluginPaths = [join(root, 'deleted-worktree')]
    settings.pluginConsents = { [KEY]: 'the-folder-approval' }
    await list(await build('desk-2', pluginFiles({ code: 'export default 2\n' })))

    await start()

    expect(settings.pluginConsents).toEqual({ [KEY]: 'the-folder-approval' })
  })

  it('removes an installed copy that holds read-only folders', async () => {
    const built = await build('desk-1', { ...pluginFiles(), 'src/a.js': '1' })
    await list(built)
    await start()
    await chmod(join(installedDir(built.contentHash), 'src'), 0o555)
    await list()

    const result = await start()

    expect(result.errors).toEqual([])
    expect(existsSync(join(userDataPath, 'plugins', KEY))).toBe(false)
  })

  it('keeps the data when the installed copy cannot be removed', async () => {
    await list(await build('desk-1'))
    await start()
    await mkdir(dataDir(), { recursive: true })
    await list()
    const pluginsDir = join(userDataPath, 'plugins')
    // Nothing can be unlinked from the folder that holds the installed copy.
    await chmod(pluginsDir, 0o555)

    const result = await start()
    await chmod(pluginsDir, 0o755)

    expect(result.errors).toEqual([expect.objectContaining({ pluginKey: KEY })])
    expect(existsSync(dataDir())).toBe(true)
  })

  it('takes a folder install of the same bytes as the record, and keeps it', async () => {
    const built = await build('desk-1')
    await list(built)
    await start()
    await mkdir(dataDir(), { recursive: true })
    const mine = join(root, 'mine')
    await writePlugin(mine, pluginFiles())
    const pluginsDir = join(userDataPath, 'plugins')
    await installPluginFromLocalPath({ pluginsDir, sourcePath: mine, hostVersion: HOST_VERSION })
    await list()

    const result = await start()

    expect(result.retired).toEqual([])
    expect(await lockEntry()).toMatchObject({
      source: { kind: 'local-path', path: mine },
      resolvedCommit: null
    })
    expect(existsSync(installedDir(built.contentHash))).toBe(true)
    expect(existsSync(dataDir())).toBe(true)
  })

  it('reports a setup install as pinned when everything is updated', async () => {
    const built = await build('desk-1')
    await list(built)
    await start()
    // As after the store collected the path the record names.
    await makePluginFoldersRemovable(built.path)
    await rm(built.path, { recursive: true })

    const result = await updateAllPluginsFromCli({
      service,
      catalogs: {
        installer: {
          readInstallLockfile: () => readPluginLockfile(join(userDataPath, 'plugins'))
        }
      }
    } as unknown as PluginCliInstallDeps)

    expect(result.failed).toEqual([])
    expect(result.updates).toEqual([expect.objectContaining({ pluginKey: KEY, status: 'pinned' })])
  })

  it('leaves the data to a development folder that a team rule hides', async () => {
    await list(await build('desk-1'))
    await start()
    await mkdir(dataDir(), { recursive: true })
    const dev = join(root, 'checkout')
    await writePlugin(dev, pluginFiles())
    settings.devPluginPaths = [dev]
    settings.pluginConsents = { [KEY]: 'the-folder-approval' }
    team.memberSources = false
    await list()

    const result = await start()

    expect(result.retired).toEqual([KEY])
    expect(existsSync(dataDir())).toBe(true)
    expect(settings.pluginConsents).toEqual({ [KEY]: 'the-folder-approval' })
  })
})
