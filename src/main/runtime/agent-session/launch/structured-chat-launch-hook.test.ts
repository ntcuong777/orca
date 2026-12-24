import { expect, it, vi } from 'vitest'
import { applyChatLaunchPluginHook } from './structured-chat-launch-hook'

const hook = vi.hoisted(() => ({
  change: (command: string) => command,
  payload: undefined as unknown
}))
vi.mock('../../../plugins/hooks/plugin-hook-dispatch', () => ({
  pluginHookWanted: () => true,
  runPluginHook: async (_event: string, _schema: unknown, payload: { command: string }) => {
    hook.payload = payload
    return { ...payload, command: hook.change(payload.command), env: {} }
  }
}))

const apply = <Launch extends object>(launch: Launch) =>
  applyChatLaunchPluginHook('claude', 'w1', { ...launch, env: { A: '1' } })

it('puts a plugin’s words in front of a chat’s program', async () => {
  hook.change = (command) => `desk wall -- ${command}`
  await expect(
    apply({ pathToClaudeCodeExecutable: '/bin dir/claude', prefixArgs: ['x y'] })
  ).resolves.toEqual({
    env: { A: '1' },
    pathToClaudeCodeExecutable: 'desk',
    prefixArgs: ['wall', '--', '/bin dir/claude', 'x y']
  })
  expect(hook.payload).toMatchObject({ kind: 'chat', agent: 'claude', workspaceId: 'w1' })
  await expect(
    apply({ command: 'codex', prefixArgs: [], args: ['app-server'] })
  ).resolves.toMatchObject({
    command: 'desk',
    args: ['wall', '--', 'codex', 'app-server'],
    customCommand: true
  })
})

it('leaves an unchanged chat as it is and refuses any other change', async () => {
  const launch = { command: 'codex', prefixArgs: [] }
  hook.change = (command) => command
  await expect(apply(launch)).resolves.toEqual({ ...launch, env: { A: '1' } })
  hook.change = (command) => `sh -c ${command}`
  await expect(apply(launch)).rejects.toThrow('only words put in front')
  hook.change = (command) => `env /bin/bash -lc ${command}`
  await expect(apply(launch)).rejects.toThrow('only words put in front')
})
