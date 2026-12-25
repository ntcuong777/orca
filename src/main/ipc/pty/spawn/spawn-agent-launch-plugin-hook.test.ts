import { beforeEach, expect, it, vi } from 'vitest'
import { applyAgentLaunchPluginHook } from './spawn-agent-launch-plugin-hook'

const hook = vi.hoisted(() => ({
  run: vi.fn(async (_event: string, _schema: unknown, payload: { command: string }) => ({
    ...payload,
    command: `desk wall -- ${payload.command}`,
    env: {}
  })),
  alive: false
}))
vi.mock('../../../plugins/hooks/plugin-hook-dispatch', () => ({
  pluginHookWanted: () => true,
  runPluginHook: hook.run
}))
vi.mock('../../../providers/pty/registry', () => ({
  getProvider: () => ({ probePtyLiveness: async () => hook.alive })
}))
vi.mock('../../../ai-vault/structured-sessions/structured-session-ownership', () => ({
  assertLegacyAiVaultResumeCommandAllowed: async () => {}
}))

const args = { launchAgent: 'claude', command: 'claude' } as const
const payload = () => hook.run.mock.lastCall?.[2]

beforeEach(() => {
  hook.run.mockClear()
  hook.alive = false
})

it('asks about launches, restores and resumes, and says which and where', async () => {
  await expect(applyAgentLaunchPluginHook(args, undefined)).resolves.toMatchObject({
    command: 'desk wall -- claude'
  })
  expect(payload()).toMatchObject({ kind: 'launch' })
  expect(payload()).not.toHaveProperty('host')

  await applyAgentLaunchPluginHook({ ...args, resumeProviderSession: { id: 's' } }, undefined)
  expect(payload()).toMatchObject({ kind: 'restore' })

  await applyAgentLaunchPluginHook({ ...args, connectionId: 'ssh-1' }, undefined)
  expect(payload()).toMatchObject({ host: 'ssh' })

  const platform = process.platform
  Object.defineProperty(process, 'platform', { value: 'win32' })
  try {
    await applyAgentLaunchPluginHook({ ...args, shellOverride: 'wsl.exe' }, undefined)
  } finally {
    Object.defineProperty(process, 'platform', { value: platform })
  }
  expect(payload()).toMatchObject({ host: 'wsl' })
})

it('does not ask when the spawn only attaches to a running program', async () => {
  hook.alive = true
  const restored = { ...args, sessionId: 'pty-1', spawnIntent: 'automatic-restore' }
  await expect(applyAgentLaunchPluginHook(restored, undefined)).resolves.toBe(restored)
  const viewed = { ...args, attachOnlyView: true }
  await expect(applyAgentLaunchPluginHook(viewed, undefined)).resolves.toBe(viewed)
})
