import { existsSync } from 'node:fs'
import { chmod, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DesktopCore } from '../../core-desktop/desktop-core'
import { resolveRootOwned, type RootOwnedPathHost } from '../../filesystem/root-owned-path'
import type * as ListModule from '../../plugins/bootstrap/plugin-setup-trusted-list'
import type * as TeamInstallPolicy from '../../plugins/installation/plugin-team-install-policy'
import { PluginBundledBootstrapCoordinator } from '../../plugins/bootstrap/plugin-bundled-bootstrap-coordinator'
import { approveSetupTrustedPlugins } from '../../plugins/bootstrap/plugin-setup-trusted-approval'
import { readSetupTrustedPluginList } from '../../plugins/bootstrap/plugin-setup-trusted-list'
import { buildPluginList } from '../../plugins/discovery/plugin-list-projection'
import {
  installPluginFromLocalPath,
  readPluginLockfile
} from '../../plugins/installation/plugin-install'
import { createLazyBundledPluginBootstrapRequester } from './lazy-bundled-plugin-bootstrap'
import {
  KEY,
  HOST_VERSION,
  build,
  dataDir,
  host,
  installedDir,
  killed,
  launchService,
  list,
  listPath,
  lockEntry,
  makeReadOnly,
  logged,
  owners,
  pluginFiles,
  root,
  service,
  settings,
  setUpComputer,
  start,
  state,
  store,
  storeDir,
  tearDownComputer,
  uninstall,
  userDataPath,
  writePlugin
} from './setup-trusted-plugin-test-computer'

const team = vi.hoisted(() => ({ blocked: [] as string[], memberSources: true }))
vi.mock('../../plugins/installation/plugin-team-install-policy', async (importOriginal) => ({
  ...(await importOriginal<typeof TeamInstallPolicy>()),
  findTeamPluginBlock: (pluginKey: string) =>
    team.blocked.includes(pluginKey)
      ? { pluginKey, team: true, reason: 'Blocked by your team.' }
      : null,
  teamAllowsMemberPluginSource: () => team.memberSources
}))

function onlyOwner(path: string, owner: { uid: number; mode: number }): void {
  owners.clear()
  owners.set(path, owner)
}

/** The computer as the app's own wiring sees it: its constant list path and its file owners. */
const computer = vi.hoisted(() => ({
  listPath: '',
  host: undefined as RootOwnedPathHost | undefined,
  userDataPath: ''
}))
vi.mock('../../plugins/bootstrap/plugin-setup-trusted-list', async (importOriginal) => {
  const real = await importOriginal<typeof ListModule>()
  return {
    ...real,
    get SETUP_TRUSTED_PLUGIN_LIST_PATH() {
      return computer.listPath
    },
    readSetupTrustedPluginList: (path: string, host?: RootOwnedPathHost) =>
      real.readSetupTrustedPluginList(path, host ?? computer.host)
  }
})
vi.mock('electron', () => ({
  app: { getPath: () => computer.userDataPath, getVersion: () => '1.4.322' }
}))
vi.mock('../../plugins/panels/guest-isolation/plugin-frame-guest-sessions', () => ({
  clearPluginFrameStorage: async () => {}
}))

/** The app's own wiring, from the function main calls. Resolves when what it started has ended. */
async function appStarts(): Promise<{ settled: () => Promise<void> }> {
  await launchService()
  const requests = vi.spyOn(PluginBundledBootstrapCoordinator.prototype, 'request')
  const request = createLazyBundledPluginBootstrapRequester(
    { pluginService: service, pluginKillListService: null } as unknown as DesktopCore,
    store,
    service,
    join(root, 'release'),
    () => {}
  )
  // As main does after it: a changed development folder list is discovered again.
  store.onSettingsChanged((updates) => {
    if ('devPluginPaths' in updates) {
      void service.refresh()
    }
  })
  const settled = async (): Promise<void> => {
    await Promise.all(requests.mock.results.map((result) => result.value))
    await service.whenReady()
  }
  request()
  await settled()
  return { settled }
}

// Why Linux only: the list is read nowhere else, and these cases need POSIX modes and links.
describe.skipIf(process.platform !== 'linux')('plugins this computer trusts', () => {
  beforeEach(async () => {
    await setUpComputer()
    computer.listPath = listPath
    computer.host = host()
    computer.userDataPath = userDataPath
    team.blocked = []
    team.memberSources = true
  })

  afterEach(tearDownComputer)

  it('hashes a tree as the setup’s build does', async () => {
    const files = {
      'B.txt': 'upper',
      'b.txt': 'lower',
      'a-b': 'dash',
      'a.txt': 'dot',
      'a/b/c.txt': 'deep',
      'a/.git/x': 'kept',
      '.git/x': 'left out',
      empty: '',
      'đ.txt': 'viet'
    }

    await expect(writePlugin(join(root, 'tree'), files)).resolves.toBe(
      'f68016491d638757af09e1956497d0f656b3ce18085043102f556e5858c41f89'
    )
  })

  it('installs a listed plugin and turns it on without a question', async () => {
    const built = await build('desk-1')
    await list(built)

    const result = await start()

    expect(result.errors).toEqual([])
    expect(result.installed).toEqual([KEY])
    expect(state()).toBe('approved')
    expect(service.findValidPlugin(KEY)!.rootDir).toBe(installedDir(built.contentHash))
    expect(logged()).toEqual([])
    // Recorded as a folder install from the store, which every Orca knows.
    expect(await lockEntry()).toMatchObject({
      source: { kind: 'local-path', path: built.path },
      resolvedCommit: built.contentHash
    })
    const lock = await readPluginLockfile(join(userDataPath, 'plugins'))
    expect(await buildPluginList(service, lock)).toEqual([
      expect.objectContaining({ pluginKey: KEY, official: false, bundled: false })
    ])
  })

  it('asks nothing after a rebuild that changes the code and the rights', async () => {
    await list(await build('desk-1'))
    await start()
    const first = settings.pluginConsents[KEY]
    const next = await build(
      'desk-2',
      pluginFiles({ capabilities: ['workspace:read'], code: 'export default 2\n' })
    )
    await list(next)

    await start()

    expect(state()).toBe('approved')
    expect(service.findValidPlugin(KEY)!.contentHash).toBe(next.contentHash)
    expect(settings.pluginConsents[KEY]).not.toBe(first)
  })

  it('refuses bytes that do not fit the hash and approves nothing anew', async () => {
    const good = await build('desk-1')
    await list(good)
    await start()
    settings.pluginConsents = {}
    const next = await build('desk-2', pluginFiles({ code: 'export default 2\n' }))
    await list({ ...next, contentHash: good.contentHash.replace(/^./, 'f').replace(/.$/, '0') })

    const result = await start()

    expect(result.errors).toEqual([
      {
        pluginKey: KEY,
        error: "plugin content does not match the hash in this computer's trusted list"
      }
    ])
    expect(existsSync(installedDir(next.contentHash))).toBe(false)
    expect(settings.pluginConsents).toEqual({})
    expect(state()).toBe('pending')
  })

  it.each([
    ['the list is not root’s', () => [listPath], { uid: 1000, mode: 0o100644 }],
    ['its group may write the list', () => [listPath], { uid: 0, mode: 0o100664 }],
    ['anyone may write the list', () => [listPath], { uid: 0, mode: 0o100646 }],
    ['a folder above it is writable', () => [join(root, 'etc')], { uid: 0, mode: 0o40775 }],
    ['the top folder is not root’s', () => ['/'], { uid: 1000, mode: 0o40755 }]
  ])('ignores the whole list when %s', async (_name, paths, owner) => {
    await list(await build('desk-1'))
    for (const path of paths()) {
      owners.set(path, owner)
    }

    const result = await start()

    expect(result.installed).toEqual([])
    expect(state()).toBe('absent')
    expect(logged()).toEqual([
      expect.stringContaining(`ignoring ${listPath}: ${paths()[0]} can be changed`)
    ])
  })

  it('checks the file a link leads to, and the folder that holds the link', async () => {
    const built = await build('desk-1')
    const target = join(storeDir, 'etc-list', 'list.json')
    await mkdir(dirname(target))
    await writeFile(target, JSON.stringify({ version: 1, plugins: [built] }))
    await symlink(join('..', '..', 'store', 'etc-list', 'list.json'), listPath)

    owners.set(target, { uid: 1000, mode: 0o100444 })
    expect((await start()).installed).toEqual([])
    onlyOwner(dirname(listPath), { uid: 0, mode: 0o40777 })
    expect((await start()).installed).toEqual([])
    onlyOwner(dirname(target), { uid: 1000, mode: 0o40555 })
    expect((await start()).installed).toEqual([])
    owners.clear()
    expect((await start()).installed).toEqual([KEY])
  })

  it('lets through the store that its build group may add to, only while it is sticky', async () => {
    await list(await build('desk-1'))
    await writeFile(join(storeDir, 'list.json'), '{}')
    const throughStore = (mode: number) => {
      onlyOwner(storeDir, { uid: 0, mode })
      return resolveRootOwned(join(storeDir, 'list.json'), host())
    }

    await expect(throughStore(0o41775)).resolves.toBe(join(storeDir, 'list.json'))
    await expect(throughStore(0o40775)).rejects.toThrow('can be changed')
    await expect(throughStore(0o41777)).rejects.toThrow('can be changed')
    onlyOwner(join(root, 'etc'), { uid: 0, mode: 0o41775 })
    await expect(resolveRootOwned(listPath, host())).rejects.toThrow('can be changed')
    await expect(resolveRootOwned('list.json', host())).rejects.toThrow('not an absolute path')
  })

  // Why skipped elsewhere: only NixOS has /etc/static, a root-owned chain into the real store.
  it.skipIf(!existsSync('/etc/static/os-release'))(
    'accepts this computer’s own /etc files and refuses a file the person owns',
    async () => {
      await list()

      await expect(resolveRootOwned('/etc/os-release')).resolves.toMatch(/^\/nix\/store\//)
      await expect(resolveRootOwned(listPath)).rejects.toThrow('can be changed')
    }
  )

  // Why opt-in: it needs a list that a build put in the real store, so that nothing is faked, not
  // even who owns it. nix-darwin repository: `nix build .#desk-orca-plugin.trustedList`, then
  // ORCA_TEST_SETUP_TRUSTED_LIST=<the path it prints>.
  it.skipIf(!process.env.ORCA_TEST_SETUP_TRUSTED_LIST)(
    'turns on what a list built into this computer’s store names',
    async () => {
      computer.host = undefined
      const built = { listPath: process.env.ORCA_TEST_SETUP_TRUSTED_LIST! }

      const first = await start(built)
      const second = await start(built)

      expect(first).toMatchObject({ installed: [KEY], unchanged: [], retired: [], errors: [] })
      expect(second).toMatchObject({ installed: [], unchanged: [KEY], retired: [], errors: [] })
      expect(state()).toBe('approved')
      settings.disabledPlugins = [KEY]
      await start(built)
      expect(state()).toBe('disabled')
      expect(logged()).toEqual([])
    }
  )

  it('ignores an entry whose folder is outside the store or leaves it through a link', async () => {
    const outside = join(root, 'outside')
    const contentHash = await writePlugin(outside, pluginFiles())
    await symlink(outside, join(storeDir, 'linked'))
    const other = await build('other', pluginFiles({ id: 'other' }), 'local.other')

    for (const path of [outside, join(storeDir, 'linked'), `${storeDir}/../outside`]) {
      await list({ pluginKey: KEY, path, contentHash }, other)
      await start()
      expect(state()).toBe('absent')
      expect(state('local.other')).toBe('approved')
    }
    expect(logged()[0]).toContain(`ignoring ${KEY} in ${listPath}`)
  })

  it('trusts no plugin under a publisher other than local', async () => {
    const files = pluginFiles()
    await list(await build('desk-1', files, 'stablyai.desk-cards'))

    const result = await start()

    expect(result.installed).toEqual([])
    expect(logged()).toEqual([expect.stringContaining('only a local plugin')])
  })

  it('says nothing when there is no list', async () => {
    const result = await start()

    expect(result).toMatchObject({ installed: [], unchanged: [], retired: [], errors: [] })
    expect(logged()).toEqual([])
  })

  it('removes nothing when the list is gone', async () => {
    const built = await build('desk-1')
    await list(built)
    await start()
    await mkdir(dataDir(), { recursive: true })
    await rm(listPath)

    const result = await start()

    expect(result.retired).toEqual([])
    expect(existsSync(installedDir(built.contentHash))).toBe(true)
    expect(existsSync(dataDir())).toBe(true)
    expect(state()).toBe('approved')
  })

  it('removes nothing that the list still names but that it cannot use', async () => {
    const built = await build('desk-1')
    await list(built)
    await start()
    await list({ ...built, path: join(root, 'outside') })

    const result = await start()

    expect(result.retired).toEqual([])
    expect(existsSync(installedDir(built.contentHash))).toBe(true)
  })

  it.each([
    ['on', [] as string[], 'approved'],
    ['off', [KEY], 'disabled']
  ])(
    'loses nothing in an Orca without this change and back, with the plugin %s',
    async (_name, disabled, expected) => {
      const built = await build('desk-1')
      await list(built)
      await start()
      settings.disabledPlugins = disabled
      await mkdir(dataDir(), { recursive: true })
      const approved = settings.pluginConsents[KEY]

      const older = await start({ unpatched: true })

      expect(older.shipped.retired).toEqual([])
      expect(state()).toBe(expected)
      expect(await start()).toMatchObject({ unchanged: [KEY], retired: [] })
      expect(state()).toBe(expected)
      expect(settings.pluginConsents[KEY]).toBe(approved)
      expect(existsSync(dataDir())).toBe(true)
    }
  )

  const entry = { pluginKey: KEY, path: '/x', contentHash: 'a'.repeat(64) }
  it.each([
    ['broken', '{"version":1,'],
    ['too large', `{"version":1,"plugins":[]}${' '.repeat(64 * 1024)}`],
    ['of an unknown version', '{"version":2,"plugins":[]}'],
    ['naming a key twice', JSON.stringify({ version: 1, plugins: [entry, entry] })]
  ])('ignores a list that is %s, keeping what is installed', async (_name, content) => {
    const built = await build('desk-1')
    await list(built)
    await start()
    await writeFile(listPath, content)

    const result = await start()

    expect(result.retired).toEqual([])
    expect(existsSync(installedDir(built.contentHash))).toBe(true)
    expect(logged()).toEqual([expect.stringContaining(`ignoring ${listPath}: `)])
    expect(logged()[0]).not.toContain('\n')
  })

  it('leaves a plugin the person turned off, also after an update', async () => {
    await list(await build('desk-1'))
    await start()
    settings.disabledPlugins = [KEY]
    await list(await build('desk-2', pluginFiles({ code: 'export default 2\n' })))

    await start()

    expect(settings.disabledPlugins).toEqual([KEY])
    expect(state()).toBe('disabled')
    settings.disabledPlugins = []
    expect(state()).toBe('approved')
  })

  it('keeps a plugin on the safety list blocked', async () => {
    await list(await build('desk-1'))
    killed.push(KEY)

    await start()
    expect(state()).toBe('absent')
    killed.length = 0
    await start()
    killed.push(KEY)
    await start()

    expect(state()).toBe('disabled')
    expect(settings.pluginConsents).toEqual({})
  })

  it.each([
    ['blocks it', () => (team.blocked = [KEY])],
    ['allows only its catalogs', () => (team.memberSources = false)]
  ])('does not approve a plugin when the team policy %s', async (_name, forbid) => {
    await list(await build('desk-1'))
    await start()
    forbid()

    await start()

    expect(settings.pluginConsents).toEqual({})
    expect(logged()).toEqual([expect.stringContaining(`not approving ${KEY}`)])
  })

  it('removes a plugin that left the list, as a retired bundled one', async () => {
    const built = await build('desk-1')
    await list(built)
    await start()
    await mkdir(dataDir(), { recursive: true })
    settings.disabledPlugins = [KEY]
    await list()

    const result = await start()

    expect(result.retired).toEqual([KEY])
    expect(existsSync(installedDir(built.contentHash))).toBe(false)
    expect(existsSync(dataDir())).toBe(false)
    expect(await lockEntry()).toBeUndefined()
    expect(settings.pluginConsents).toEqual({})
    expect(settings.disabledPlugins).toEqual([KEY])
  })

  it.each([
    ['whose manifest reads', pluginFiles()],
    ['whose manifest cannot be read', { 'orca-plugin.json': '{' }]
  ])(
    'leaves data and approval to a development folder %s when the entry leaves the list',
    async (_name, files) => {
      const built = await build('desk-1')
      await list(built)
      await start()
      await mkdir(dataDir(), { recursive: true })
      const dev = join(root, 'checkout')
      await mkdir(dev)
      await writeFile(join(dev, 'orca-plugin.json'), files['orca-plugin.json'])
      await writeFile(join(dev, 'worker.js'), '1')
      settings.devPluginPaths = [dev]
      settings.pluginConsents = { [KEY]: 'the-folder-approval' }
      await list()

      const result = await start()

      expect(result.retired).toEqual([KEY])
      expect(existsSync(installedDir(built.contentHash))).toBe(false)
      expect(existsSync(dataDir())).toBe(true)
      expect(settings.pluginConsents).toEqual({ [KEY]: 'the-folder-approval' })
    }
  )

  it('keeps a folder the person installed from the store themselves', async () => {
    const own = await build('mine')
    const pluginsDir = join(userDataPath, 'plugins')
    await installPluginFromLocalPath({
      pluginsDir,
      sourcePath: own.path,
      hostVersion: HOST_VERSION
    })
    await list()

    const result = await start()

    expect(result.retired).toEqual([])
    expect(existsSync(installedDir(own.contentHash))).toBe(true)
  })

  it('brings a setup plugin that was off and removed back off, whatever the list then says', async () => {
    const built = await build('desk-1')
    await list(built)
    await start()
    settings.disabledPlugins = [KEY]
    await writeFile(listPath, '{')

    await expect(uninstall()).resolves.toBe(true)
    await list(built)
    await start()

    expect(state()).toBe('disabled')
  })

  it('brings a listed plugin back off after an install from elsewhere was removed', async () => {
    const mine = join(root, 'mine')
    await writePlugin(mine, pluginFiles({ code: 'export default "mine"\n' }))
    const pluginsDir = join(userDataPath, 'plugins')
    await installPluginFromLocalPath({ pluginsDir, sourcePath: mine, hostVersion: HOST_VERSION })
    await list(await build('desk-1'))
    await start()
    settings.disabledPlugins = [KEY]

    await expect(uninstall()).resolves.toBe(true)
    await start()

    expect(state()).toBe('disabled')
  })

  it('runs a development folder with the same key, which keeps its own approval', async () => {
    await list(await build('desk-1'))
    const dev = join(root, 'checkout')
    await writePlugin(dev, pluginFiles())
    settings.devPluginPaths = [dev]

    await start()

    expect(service.findValidPlugin(KEY)!.isDev).toBe(true)
    expect(state()).toBe('pending')
    expect(settings.pluginConsents).toEqual({})
    expect(logged()).toEqual([expect.stringContaining(`the development folder ${dev} runs`)])

    const devApproval = service.findValidPlugin(KEY)!.consentFingerprint
    settings.pluginConsents = { [KEY]: devApproval }
    await start()
    expect(settings.pluginConsents).toEqual({ [KEY]: devApproval })

    settings.devPluginPaths = []
    await start()
    expect(service.findValidPlugin(KEY)!.isDev).toBe(false)
    expect(state()).toBe('approved')
    expect(settings.pluginConsents[KEY]).not.toBe(devApproval)
  })

  it('asks as before for any other plugin, and keeps the person’s own install', async () => {
    const mine = join(root, 'mine')
    await writePlugin(mine, pluginFiles({ code: 'export default "mine"\n' }))
    const other = join(root, 'other')
    await writePlugin(other, pluginFiles({ id: 'other' }))
    const pluginsDir = join(userDataPath, 'plugins')
    for (const sourcePath of [mine, other]) {
      await installPluginFromLocalPath({ pluginsDir, sourcePath, hostVersion: HOST_VERSION })
    }
    await list(await build('desk-1'))

    const result = await start()

    expect(result.installed).toEqual([])
    expect(state()).toBe('pending')
    expect(state('local.other')).toBe('pending')
    expect(settings.pluginConsents).toEqual({})
    expect(logged()).toEqual([expect.stringContaining(`not installing ${KEY}`)])
    expect(logged()[0]).toContain('installed from somewhere else')
  })

  it('replaces and prunes copies of a source nothing may write to', async () => {
    const builds = [
      await build('desk-1', { ...pluginFiles(), 'src/a.js': '1' }),
      await build('desk-2', { ...pluginFiles(), 'src/a.js': '2' }),
      await build('desk-3', { ...pluginFiles(), 'src/a.js': '3' })
    ]

    for (const built of builds) {
      await list(built)
      expect((await start()).errors).toEqual([])
    }

    expect(existsSync(installedDir(builds[0]!.contentHash))).toBe(false)
    expect(state()).toBe('approved')
  })

  it('installs again over a copy that something wrote into', async () => {
    const built = await build('desk-1')
    await list(built)
    await start()
    const worker = join(installedDir(built.contentHash), 'worker.js')
    await chmod(worker, 0o644)
    await writeFile(worker, 'export default "changed"\n')

    const result = await start()

    expect(result.installed).toEqual([KEY])
    expect(await readFile(worker, 'utf8')).toBe('export default () => {}\n')
    expect(state()).toBe('approved')
  })

  it('does not approve a copy that changed after it was installed this run', async () => {
    const built = await build('desk-1')
    await list(built)
    await start()
    settings.pluginConsents = {}
    const worker = join(installedDir(built.contentHash), 'worker.js')
    await chmod(worker, 0o644)
    await writeFile(worker, 'export default 3\n')
    const read = await readSetupTrustedPluginList(listPath, host())

    await approveSetupTrustedPlugins(read.kind === 'read' ? read.plugins : [], {
      store,
      pluginService: service,
      hostVersion: HOST_VERSION,
      forbiddenReason: () => null
    })

    expect(settings.pluginConsents).toEqual({})
    expect(logged()).toEqual([expect.stringContaining('the installed copy is not the listed one')])
  })

  it('does not approve a plugin whose approval would not name its bytes', async () => {
    const manifest = JSON.parse(pluginFiles()['orca-plugin.json'])
    const data = { ...manifest, execution: 'data', main: undefined, pluginApi: undefined }
    await list(await build('desk-1', { 'orca-plugin.json': JSON.stringify(data) }))

    const result = await start()

    expect(result.errors).toEqual([])
    expect(result.installed).toEqual([KEY])
    expect(state()).toBe('pending')
    expect(settings.pluginConsents).toEqual({})
    expect(logged()).toEqual([expect.stringContaining('would not name its bytes')])
  })

  it('takes back only its own approval when the plugin is forbidden', async () => {
    await list(await build('desk-1'))
    await start()
    settings.pluginConsents = { [KEY]: 'an-approval-the-person-gave' }
    team.blocked = [KEY]

    await start()

    expect(settings.pluginConsents).toEqual({ [KEY]: 'an-approval-the-person-gave' })
  })

  it('keeps the approval of a development folder that cannot be read just now', async () => {
    await list(await build('desk-1'))
    const dev = join(root, 'checkout')
    await mkdir(dev)
    await writeFile(join(dev, 'orca-plugin.json'), '{')
    settings.devPluginPaths = [dev]
    settings.pluginConsents = { [KEY]: 'the-folder-approval' }

    await start()

    expect(settings.pluginConsents).toEqual({ [KEY]: 'the-folder-approval' })
    expect(logged()).toEqual([expect.stringContaining('cannot be read')])
  })

  it('installs over a read-only folder that a stopped copy left behind', async () => {
    const built = await build('desk-1', { ...pluginFiles(), 'src/a.js': '1' })
    await list(built)
    const left = join(userDataPath, 'plugins', KEY, `${built.contentHash}.staging`)
    await writePlugin(left, { 'src/a.js': '1' })
    await makeReadOnly(left)

    const result = await start()

    expect(result.errors).toEqual([])
    expect(existsSync(left)).toBe(false)
    expect(state()).toBe('approved')
  })

  it('stays off, in the app’s own wiring, after it left the list and came back', async () => {
    const built = await build('desk-1')
    await list(built)
    await appStarts()
    expect(state()).toBe('approved')
    settings.disabledPlugins = [KEY]
    await list()
    await appStarts()
    expect(state()).toBe('absent')
    await list(built)

    await appStarts()

    expect(state()).toBe('disabled')
  })

  it('turns the trusted copy on, in the app’s own wiring, when a development folder goes', async () => {
    await list(await build('desk-1'))
    const dev = join(root, 'checkout')
    await writePlugin(dev, pluginFiles())
    settings.devPluginPaths = [dev]
    const app = await appStarts()
    expect(state()).toBe('pending')

    store.updateSettings({ devPluginPaths: [] })
    await app.settled()

    expect(state()).toBe('approved')
  })

  it('reads no list anywhere but on Linux', async () => {
    await list(await build('desk-1'))
    const linux = process.platform
    Object.defineProperty(process, 'platform', { value: 'darwin' })
    try {
      await appStarts()
    } finally {
      Object.defineProperty(process, 'platform', { value: linux })
    }

    expect(state()).toBe('absent')
  })
})
