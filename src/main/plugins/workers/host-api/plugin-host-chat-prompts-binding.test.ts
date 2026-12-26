import { expect, it } from 'vitest'
import { executePluginHostCall } from './plugin-host-methods'
import type { PluginHostServices } from './plugin-host-method-bindings'
import { chatPaneKey } from '../../../../shared/agent-session/view/chat-pane-address'
import { gatePluginHostCall } from '../../../../shared/plugins/capabilities/plugin-capability-gate'
import {
  getPluginHostMethodSpec,
  PLUGIN_HOST_METHOD_NAMES
} from '../../../../shared/plugins/workers/plugin-host-api'

const chat = (id: string, facts: object) => ({
  paneKey: chatPaneKey(id),
  structuredHost: 'held',
  worktreeId: 'w',
  state: 'waiting',
  agentType: 'hermes',
  stateStartedAt: 0,
  ...facts
})
const VERSION = '11111111-2222-4333-8444-555555555555'
const item = {
  itemId: 'ask',
  revision: 1,
  sequence: 1,
  observedAt: 0,
  body: {
    kind: 'approval',
    title: 'Run it',
    detail: null,
    toolCall: { inputJson: '{"command":"ls"}' },
    options: [],
    resolution: { state: 'pending', selectedOptionId: null, resolvedBy: null, resolvedAt: null }
  }
}

async function read(
  grantedCapabilities: string[],
  params: object = {},
  surface: 'worker' | 'panel' = 'worker'
) {
  const readChats: string[] = []
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the method reads only the status rows and the runtime.
  const services = {
    listAgentStatuses: () => [
      chat('mine', {}),
      chat('broken', {}),
      chat('busy', { state: 'working' }),
      chat('elsewhere', { worktreeId: 'other' }),
      chat('remote', { connectionId: 'ssh-1' })
    ],
    runtimeRpc: async (method: string, params: { sessionId?: string; version?: string }) => {
      if (method === 'worktree.show') {
        return { worktree: { id: 'w' } }
      }
      readChats.push(String(params.sessionId))
      if (params.sessionId === 'broken') {
        throw new Error('this chat is closed')
      }
      const marker = { version: VERSION }
      return params.version === VERSION
        ? { marker, json: JSON.stringify([item]), nextCursor: null }
        : { marker, json: '', nextCursor: 0, restart: true }
    }
  } as unknown as PluginHostServices
  const answer = await executePluginHostCall({
    pluginId: 'local.desk-cards',
    method: 'chat.readPrompts',
    params: { workspaceId: 'w', ...params },
    surface,
    grantedCapabilities: grantedCapabilities as never,
    allowProposed: true,
    services,
    audit: { record: async () => {} }
  })
  return { answer, readChats: [...new Set(readChats)] }
}

const mine = {
  chatSessionId: 'mine',
  agent: 'hermes',
  itemId: 'ask',
  revision: 1,
  body: item.body
}

it('reads the prompts of the waiting chats of that workspace only, under prompt:read', async () => {
  const { answer, readChats } = await read(['prompt:read'])
  // Not the working chat, the other workspace's or the other host's.
  expect(readChats).toEqual(['mine', 'broken'])
  expect(answer).toMatchObject({ ok: true, value: { prompts: [mine] } })
  expect((await read(['agent:read', 'terminal:send'])).answer).toMatchObject({
    ok: false,
    code: 'capability_denied'
  })
})

it('reads the one chat asked for', async () => {
  const { answer, readChats } = await read(['prompt:read'], { chatSessionId: 'mine' })
  expect(readChats).toEqual(['mine'])
  expect(answer).toEqual({ ok: true, value: { prompts: [mine], unread: [] } })
})

it('names a chat it could not read, and still gives the others', async () => {
  expect((await read(['prompt:read'])).answer).toEqual({
    ok: true,
    value: { prompts: [mine], unread: [{ chatSessionId: 'broken' }] }
  })
})

it('refuses a plugin that may only read terminals, and names the right it lacks', async () => {
  const { answer, readChats } = await read(['terminal:read'])
  expect(answer).toMatchObject({
    ok: false,
    code: 'capability_denied',
    error: 'plugin does not have the "prompt:read" capability'
  })
  expect(readChats).toEqual([])
})

it('refuses a panel, which has no worker', async () => {
  const { answer, readChats } = await read(['prompt:read'], {}, 'panel')
  expect(answer).toMatchObject({ ok: false, code: 'not_permitted' })
  expect(readChats).toEqual([])
})

const gateForPromptReader = (method: string) =>
  gatePluginHostCall(
    { grantedCapabilities: ['prompt:read'], surface: 'worker', allowProposed: true },
    method
  )

it('opens no method under prompt:read but the read of prompts', () => {
  expect(
    PLUGIN_HOST_METHOD_NAMES.filter(
      (name) => getPluginHostMethodSpec(name)?.capability === 'prompt:read'
    )
  ).toEqual(['chat.readPrompts'])
})

it.each(['terminal.read', 'terminal.create', 'chat.send', 'agent.listSessions'])(
  'refuses %s to a plugin that may only read prompts',
  (method) => {
    expect(gateForPromptReader(method)).toMatchObject({ granted: false, code: 'capability_denied' })
  }
)
