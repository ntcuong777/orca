import { expect, it } from 'vitest'
import { executePluginHostCall } from './plugin-host-methods'
import type { PluginHostServices } from './plugin-host-method-bindings'
import { chatPaneKey } from '../../../../shared/agent-session/view/chat-pane-address'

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

async function read(grantedCapabilities: string[]) {
  const readChats: string[] = []
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the method reads only the status rows and the runtime.
  const services = {
    listAgentStatuses: () => [
      chat('mine', {}),
      chat('busy', { state: 'working' }),
      chat('elsewhere', { worktreeId: 'other' })
    ],
    runtimeRpc: async (method: string, params: { sessionId?: string; version?: string }) => {
      if (method === 'worktree.show') {
        return { worktree: { id: 'w' } }
      }
      readChats.push(String(params.sessionId))
      const marker = { version: VERSION }
      return params.version === VERSION
        ? { marker, json: JSON.stringify([item]), nextCursor: null }
        : { marker, json: '', nextCursor: 0, restart: true }
    }
  } as unknown as PluginHostServices
  const answer = await executePluginHostCall({
    pluginId: 'local.desk-cards',
    method: 'chat.readPrompts',
    params: { workspaceId: 'w' },
    surface: 'worker',
    grantedCapabilities: grantedCapabilities as never,
    allowProposed: true,
    services,
    audit: { record: async () => {} }
  })
  return { answer, readChats: [...new Set(readChats)] }
}

it('reads the prompts of the waiting chats of that workspace only, under terminal:read', async () => {
  const { answer, readChats } = await read(['terminal:read'])
  expect(readChats).toEqual(['mine'])
  expect(answer).toEqual({
    ok: true,
    value: {
      prompts: [
        { chatSessionId: 'mine', agent: 'hermes', itemId: 'ask', revision: 1, body: item.body }
      ]
    }
  })
  expect((await read(['agent:read', 'terminal:send'])).answer).toMatchObject({
    ok: false,
    code: 'capability_denied'
  })
})
