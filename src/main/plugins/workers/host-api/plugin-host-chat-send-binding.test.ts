import { expect, it } from 'vitest'
import { executePluginHostCall } from './plugin-host-methods'
import type { PluginHostServices } from './plugin-host-method-bindings'
import { chatPaneKey } from '../../../../shared/agent-session/view/chat-pane-address'
import { SendParams } from '../../../../shared/rpc-contract/structured-agent-session/structured-agent-session-params'

const CHAT = '11111111-2222-4333-8444-555555555555'
const row = {
  paneKey: chatPaneKey(CHAT),
  structuredHost: 'held',
  worktreeId: 'w',
  state: 'done',
  agentType: 'claude',
  stateStartedAt: 0
}

/** What the plugin gets back, and what the chat received. */
async function send(chat: object | null, accepted = true) {
  const received: unknown[] = []
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: `chat.send` reads only the status rows and the runtime.
  const services = {
    listAgentStatuses: () => (chat ? [{ ...row, ...chat }] : []),
    runtimeRpc: async (method: string, params: unknown) => {
      if (method === 'worktree.show') {
        return { worktree: { id: 'w' } }
      }
      if (method === 'agentSession.history') {
        return { page: { fence: 3 } }
      }
      received.push(SendParams.parse(params).body.blocks)
      return accepted
        ? { ok: true }
        : { ok: false, refusal: { code: 'agent_session_fenced', message: 'internal' } }
    }
  } as unknown as PluginHostServices
  const answer = await executePluginHostCall({
    pluginId: 'local.desk-cards',
    method: 'chat.send',
    params: { workspaceId: 'w', chatSessionId: CHAT, text: 'Go on.' },
    surface: 'worker',
    grantedCapabilities: ['terminal:send'],
    allowProposed: true,
    services,
    audit: { record: async () => {} }
  })
  return { answer, received }
}

it('sends only to an idle chat of that workspace', async () => {
  await expect(send({})).resolves.toEqual({
    answer: { ok: true, value: { sent: true } },
    received: [[{ type: 'text', text: 'Go on.' }]]
  })
  const refused: [object | null, string][] = [
    [{ state: 'working' }, 'That chat is working.'],
    [{ state: 'blocked' }, 'That chat waits for an answer.'],
    [{ state: 'working', mainAgent: { state: 'waiting' } }, 'That chat waits for an answer.'],
    [{ worktreeId: 'elsewhere' }, 'Orca has no such chat.'],
    [null, 'Orca has no such chat.']
  ]
  for (const [chat, message] of refused) {
    await expect(send(chat)).resolves.toMatchObject({
      answer: { ok: false, code: 'action_failed', error: message },
      received: []
    })
  }
})

it('passes on a refusal of the chat and does not try again', async () => {
  const { answer, received } = await send({}, false)
  expect(answer).toMatchObject({
    ok: false,
    code: 'action_failed',
    error: 'Orca did not send the message: agent_session_fenced'
  })
  expect(received).toHaveLength(1)
})
