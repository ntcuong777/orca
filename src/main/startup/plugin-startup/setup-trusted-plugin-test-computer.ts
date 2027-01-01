import { chmod, lstat, mkdir, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { vi, type MockInstance } from 'vitest'
import type { RootOwnedPathHost } from '../../filesystem/root-owned-path'
import type { Store } from '../../persistence/loading-store/store'
import { hashPluginTree } from '../../plugins/artifacts/plugin-content-hash'
import { approveBundledPluginsFromStore } from '../../plugins/bootstrap/plugin-bundled-approval'
import { PluginBundledBootstrapCoordinator } from '../../plugins/bootstrap/plugin-bundled-bootstrap-coordinator'
import { readPluginLockfile } from '../../plugins/installation/plugin-install'
import { makePluginFoldersRemovable } from '../../plugins/installation/plugin-removable-folders'
import { clearRemovedPluginSettings } from '../../plugins/installation/plugin-removal-settings'
import { uninstallInstalledPlugin } from '../../plugins/installation/plugin-uninstall'
import { setVouchedSetupCopies } from '../../plugins/discovery/plugin-setup-vouched'
import { PluginService } from '../../plugins/plugin-service'
import { installPluginResidentWorkerWarmer } from '../../plugins/workers/worker-admission/plugin-resident-worker'
import type { PluginWorkerFactory } from '../../plugins/workers/worker-supervision/plugin-worker-startup'
import { createSetupTrustedPluginRun, keepsSetupPluginOff } from './setup-trusted-plugin-startup'

export const KEY = 'local.desk-cards'
export const HOST_VERSION = '1.4.322'

type Settings = {
  pluginConsents: Record<string, string>
  disabledPlugins: string[]
  devPluginPaths: string[]
  pluginSystemEnabled: boolean
}

export let root: string
export let storeDir: string
export let listPath: string
export let userDataPath: string
export let settings: Settings
export let service: PluginService
export const killed: string[] = []
/** What the faked computer says of a path; everything else is root's and not writable by others. */
export const owners = new Map<string, { uid: number; mode: number }>()
let warnings: MockInstance<typeof console.warn>
let listeners: ((updates: Partial<Settings>) => void)[]

// Why faked ownership: a test can create nothing that root owns. Links and files are real.
export const host = (): RootOwnedPathHost => ({
  storeDir,
  lstat: async (path) => {
    const real = await lstat(path)
    const owner = owners.get(path) ?? { uid: 0, mode: real.mode & ~0o022 }
    return Object.assign(real, owner)
  }
})

export const store = {
  getSettings: () => settings,
  updateSettings: (updates: Partial<Settings>) => {
    settings = { ...settings, ...updates }
    for (const listener of listeners) {
      listener(updates)
    }
  },
  onSettingsChanged: (listener: (updates: Partial<Settings>) => void) => {
    listeners.push(listener)
    return () => {
      listeners = listeners.filter((other) => other !== listener)
    }
  }
} as unknown as Store

export async function writePlugin(folder: string, files: Record<string, string>): Promise<string> {
  await Promise.all(
    Object.entries(files).map(async ([name, content]) => {
      await mkdir(dirname(join(folder, name)), { recursive: true })
      await writeFile(join(folder, name), content)
    })
  )
  const hashed = await hashPluginTree(folder)
  if (!hashed.ok) {
    throw new Error(hashed.error)
  }
  return hashed.hash
}

export function pluginFiles(options: { id?: string; capabilities?: string[]; code?: string } = {}) {
  return {
    'orca-plugin.json': JSON.stringify({
      manifestVersion: 2,
      id: options.id ?? 'desk-cards',
      name: 'Desk',
      version: '0.1.0',
      engines: { orca: '>=1.4.291' },
      execution: 'trusted-worker',
      pluginApi: 1,
      main: 'worker.js',
      capabilities: (options.capabilities ?? []).map((kind) => ({ kind }))
    }),
    'worker.js': options.code ?? 'export default () => {}\n'
  }
}

export type Built = { pluginKey: string; path: string; contentHash: string }

/** A plugin as the setup's build leaves it in the store. */
export async function build(
  name: string,
  files: Record<string, string> = pluginFiles(),
  pluginKey = KEY
): Promise<Built> {
  const path = join(storeDir, name)
  const contentHash = await writePlugin(path, files)
  // As in the store: nothing may be written, so a copy starts without write rights either.
  await makeReadOnly(path)
  return { pluginKey, path, contentHash }
}

export async function makeReadOnly(folder: string): Promise<void> {
  const entries = await readdir(folder, { withFileTypes: true })
  await Promise.all(
    entries.map((entry) =>
      entry.isDirectory()
        ? makeReadOnly(join(folder, entry.name))
        : chmod(join(folder, entry.name), 0o444)
    )
  )
  await chmod(folder, 0o555)
}

export async function list(...plugins: Built[]): Promise<void> {
  await writeFile(listPath, JSON.stringify({ version: 1, plugins }))
}

/** Every worker started, with what its `host.has` answers from and whether it still runs. */
export const workers: { allowProposed: boolean; running: boolean }[] = []

// Why faked: a test has no built worker host; all a start decides reaches this call.
const workerFactory: PluginWorkerFactory = async ({ allowProposed }) => {
  const worker = { allowProposed: allowProposed === true, running: true }
  workers.push(worker)
  return {
    commands: [],
    invokeCommand: async () => undefined,
    deliverEvent: () => {},
    requestFromPanel: async () => undefined,
    runHook: async () => undefined,
    notifyDataChanged: () => {},
    lastActivityAt: () => Date.now(),
    inFlightCount: () => 0,
    dispose: async () => void (worker.running = false),
    kill: () => void (worker.running = false),
    onExit: () => {}
  }
}

/** Runs the list pass of the last start again, as a changed development folder list does. */
export let rerun: () => Promise<unknown>

export async function launchService(): Promise<void> {
  await service?.dispose()
  // A new Orca holds nothing of the last one's run.
  setVouchedSetupCopies(join(userDataPath, 'plugins'), new Map())
  workers.length = 0
  service = new PluginService({
    userDataPath,
    hostVersion: HOST_VERSION,
    isPluginSystemEnabled: () => true,
    getDisabledPlugins: () => settings.disabledPlugins,
    getPluginConsents: () => settings.pluginConsents,
    getDevPluginPaths: () => settings.devPluginPaths,
    getPluginKillListEntry: (pluginKey) =>
      killed.includes(pluginKey) ? { pluginKey, reason: 'unsafe' } : null,
    workerFactory
  })
  installPluginResidentWorkerWarmer(service)
  await service.initialize()
}

type Start = {
  listPath?: string
  host?: RootOwnedPathHost
  /** An Orca without this change: the shipped plugins' bootstrap alone, which `personal` has too. */
  unpatched?: boolean
}

/** One start of Orca's plugin system, wired as the app wires it. */
export async function start(options: Start = { listPath, host: host() }) {
  await launchService()
  const retirement = {
    beforeRetire: (pluginKey: string) =>
      clearRemovedPluginSettings(store, pluginKey, {
        keepDisabled: keepsSetupPluginOff(store, pluginKey)
      }),
    afterRetire: () => {}
  }
  let setup: Awaited<ReturnType<ReturnType<typeof createSetupTrustedPluginRun>>> = null
  const run = createSetupTrustedPluginRun({
    listPath: options.listPath ?? listPath,
    host: options.host,
    userDataPath,
    store,
    pluginService: service,
    hostVersion: HOST_VERSION,
    killListReason: (pluginKey) => (killed.includes(pluginKey) ? 'unsafe' : null),
    ...retirement
  })
  rerun = run
  const coordinator = new PluginBundledBootstrapCoordinator({
    root: join(root, 'release'),
    userDataPath,
    hostVersion: HOST_VERSION,
    isEnabled: () => true,
    refreshPlugins: () => service.refresh(),
    approveContentPlugins: (keys) => approveBundledPluginsFromStore(store, service, keys),
    ...retirement,
    ...(options.unpatched
      ? {}
      : {
          afterBootstrap: async () => {
            setup = await run()
          }
        })
  })
  const shipped = (await coordinator.request())!
  await service.whenReady()
  const none = { installed: [], unchanged: [], retired: [], errors: [] }
  return { ...none, ...(setup as typeof shipped | null), shipped }
}

/** 'approved' runs without a question; 'pending' is Orca asking. */
export function state(pluginKey = KEY): string {
  const plugin = service.findValidPlugin(pluginKey)
  return plugin ? service.activationState(plugin) : 'absent'
}

export const installedDir = (contentHash: string): string =>
  join(userDataPath, 'plugins', KEY, contentHash)

export const dataDir = (): string => join(userDataPath, 'plugins-data', KEY)

export const lockEntry = async () =>
  (await readPluginLockfile(join(userDataPath, 'plugins'))).plugins[KEY]

export const uninstall = () =>
  uninstallInstalledPlugin({ pluginService: service, store, pluginKey: KEY })

export const logged = (): string[] => warnings.mock.calls.map((call) => call.join(' '))

/** A computer of its own for one test: a store, a list path, a profile and no shipped plugin. */
export async function setUpComputer(): Promise<void> {
  root = await realpath(await mkdtemp(join(tmpdir(), 'orca-setup-trust-')))
  storeDir = join(root, 'store')
  listPath = join(root, 'etc', 'orca', 'trusted-plugins.json')
  userDataPath = join(root, 'user-data')
  await mkdir(dirname(listPath), { recursive: true })
  await mkdir(storeDir, { recursive: true })
  await mkdir(join(root, 'release'), { recursive: true })
  await writeFile(
    join(root, 'release', 'bundled-plugins.json'),
    JSON.stringify({ version: 1, plugins: [] })
  )
  settings = {
    pluginConsents: {},
    disabledPlugins: [],
    devPluginPaths: [],
    pluginSystemEnabled: true
  }
  listeners = []
  killed.length = 0
  owners.clear()
  warnings = vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'info').mockImplementation(() => {})
}

export async function tearDownComputer(): Promise<void> {
  await service?.dispose()
  vi.restoreAllMocks()
  await makePluginFoldersRemovable(root)
  await rm(root, { recursive: true, force: true })
}
