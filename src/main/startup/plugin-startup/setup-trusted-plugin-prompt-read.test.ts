import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PluginRuntimeDelegate } from '../../plugins/workers/host-api/plugin-host-service-bindings'
import {
  KEY,
  build,
  list,
  pluginFiles,
  service,
  setUpComputer,
  settings,
  start,
  state,
  tearDownComputer,
  workers
} from './setup-trusted-plugin-test-computer'

/** A plugin Orca keeps a worker for, as it does for Desk. */
const promptReaderFiles = () => {
  const files = pluginFiles({ capabilities: ['prompt:read'] })
  return {
    ...files,
    'orca-plugin.json': JSON.stringify({
      ...(JSON.parse(files['orca-plugin.json']) as object),
      contributes: { hooks: [{ event: 'agent.launch.before' }] }
    })
  }
}

// Why Linux only: the list is read nowhere else, and these cases need POSIX modes.
describe.skipIf(process.platform !== 'linux')('prompt:read for a setup-trusted copy', () => {
  beforeEach(setUpComputer)
  afterEach(tearDownComputer)

  it('installs the listed copy with the right, without a question', async () => {
    await list(await build('desk-1', promptReaderFiles()))

    await start()

    expect(state()).toBe('approved')
    expect(settings.pluginConsents[KEY]).toBeDefined()
    await vi.waitFor(() => expect(workers.some((worker) => worker.running)).toBe(true))
    service.setRuntimeDelegate({
      callRuntime: async () => ({ worktree: { id: 'w' } }),
      listAgentStatuses: () => []
    } as unknown as PluginRuntimeDelegate)
    expect(
      await service.executeHostCall(KEY, 'chat.readPrompts', { workspaceId: 'w' }, 'worker')
    ).toEqual({ ok: true, value: { prompts: [], unread: [] } })
  })
})
