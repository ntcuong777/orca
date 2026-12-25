import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installPluginFromLocalPath } from '../../plugins/installation/plugin-install'
import type { PluginRuntimeDelegate } from '../../plugins/workers/host-api/plugin-host-service-bindings'
import {
  KEY,
  HOST_VERSION,
  build,
  list,
  listPath,
  owners,
  pluginFiles,
  rerun,
  root,
  service,
  settings,
  setUpComputer,
  start,
  state,
  tearDownComputer,
  uninstall,
  userDataPath,
  workers,
  writePlugin
} from './setup-trusted-plugin-test-computer'

/** A plugin Orca keeps a worker for, as it does for Desk. */
const guard = (options: { capabilities?: string[]; code?: string } = {}) => {
  const files = pluginFiles({ capabilities: ['agent:launch'], ...options })
  return {
    ...files,
    'orca-plugin.json': JSON.stringify({
      ...(JSON.parse(files['orca-plugin.json']) as object),
      contributes: { hooks: [{ event: 'agent.launch.before' }] }
    })
  }
}

const runningWorkers = () => workers.filter((worker) => worker.running)

/** What the running worker's `host.has` answers from, and what the main process says to a call. */
const proposed = async () => {
  await vi.waitFor(() => expect(runningWorkers()).toHaveLength(1))
  // Why empty: this method needs only the plugin's data folder, but no call runs without one.
  service.setRuntimeDelegate({} as PluginRuntimeDelegate)
  const params = { onError: 'deny' }
  const call = await service.executeHostCall(KEY, 'agent.setLaunchHookOnError', params, 'worker')
  return { has: runningWorkers()[0]!.allowProposed, call: call.ok ? 'ok' : call.code }
}

const offered = { has: true, call: 'ok' }
const refused = { has: false, call: 'not_permitted' }

// Why Linux only: the list is read nowhere else, and these cases need POSIX modes.
describe.skipIf(process.platform !== 'linux')('proposed methods for a setup-trusted copy', () => {
  beforeEach(setUpComputer)
  afterEach(tearDownComputer)

  it('offers them to the listed copy from its first start', async () => {
    await list(await build('desk-1', guard()))

    await start()

    expect(await proposed()).toEqual(offered)
  })

  it('restarts a worker that started before the list was read', async () => {
    await list(await build('desk-1', guard()))
    await start()

    await start()

    expect(await proposed()).toEqual(offered)
    expect(workers[0]).toEqual({ allowProposed: false, running: false })
  })

  it.each([
    ['is gone', () => rm(listPath)],
    ['is ignored', async () => void owners.set(listPath, { uid: 1000, mode: 0o644 })],
    [
      'names another build that cannot be installed',
      async () =>
        list({ pluginKey: KEY, path: join(root, 'store', 'none'), contentHash: 'b'.repeat(64) })
    ]
  ])('refuses them at a start where the list %s, whatever the record says', async (_, change) => {
    await list(await build('desk-1', guard()))
    await start()
    await change()

    await start()

    expect(state()).toBe('approved')
    expect(await proposed()).toEqual(refused)
  })

  it('refuses them on an Orca that reads no list, as on another system', async () => {
    await list(await build('desk-1', guard()))
    await start()

    await start({ unpatched: true })

    expect(await proposed()).toEqual(refused)
  })

  it('takes them from the running copy when a later pass finds no list', async () => {
    await list(await build('desk-1', guard()))
    await start()
    expect(await proposed()).toEqual(offered)
    await rm(listPath)

    await rerun()

    expect(await proposed()).toEqual(refused)
  })

  it('refuses them to the person own install of the same bytes, made while Orca runs', async () => {
    await list(await build('desk-1', guard()))
    await start()
    const mine = join(root, 'mine')
    await writePlugin(mine, guard())
    await uninstall()

    const installed = await installPluginFromLocalPath({
      pluginsDir: join(userDataPath, 'plugins'),
      sourcePath: mine,
      hostVersion: HOST_VERSION
    })
    await service.refresh()
    // The person turns the new install on and approves it.
    settings.disabledPlugins = []
    settings.pluginConsents = { [KEY]: service.findValidPlugin(KEY)!.consentFingerprint }
    await service.reconcileActivationState()
    await service.refresh()

    expect(installed.ok).toBe(true)
    expect(await proposed()).toEqual(refused)
  })

  it('still asks for the capability the method names', async () => {
    await list(await build('desk-1', guard({ capabilities: [] })))

    await start()

    expect(await proposed()).toEqual({ has: true, call: 'capability_denied' })
  })
})
