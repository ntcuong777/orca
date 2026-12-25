import { describe, expect, it } from 'vitest'
import { boundJournalPromptText } from '../../native-chat/agent-session-journal/item-lifecycle/journal-prompt-body-bounds'
import { HERMES_ACP_DIALECT } from '../acp-dialects/hermes-dialect'
import type { AcpDialect } from '../acp-dialects/acp-dialect'
import type { AcpToolTimeline } from '../timeline/acp-tool-timeline'
import { translateAcpRequest } from './acp-timeline-requests'

/** What the card of one request holds; `announced` is the input of a call the agent announced before. */
function card(toolCall: object, announced?: unknown, dialect: AcpDialect = HERMES_ACP_DIALECT) {
  const body = announced === undefined ? undefined : { kind: 'tool-call', input: announced }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a request reads only these three.
  const tools = {
    callState: () => (body ? { body } : undefined),
    wholeCall: () => body,
    join: () => ({})
  } as unknown as AcpToolTimeline
  return translateAcpRequest(
    'session/request_permission',
    { sessionId: 's', toolCall, options: [{ optionId: 'no', kind: 'reject_once', name: 'Deny' }] },
    1,
    { sessionId: 's', dialect, tools }
  ).presentation?.body
}

describe('what an ACP permission prompt says would run', () => {
  it('keeps the whole input beside a title, and marks the title as the agent’s words', () => {
    const rawInput = { command: 'rm -r build', description: 'recursive delete' }
    expect(
      card({ toolCallId: 'perm-check-1', title: 'recursive delete: rm -r build', rawInput })
    ).toMatchObject({
      title: 'recursive delete: rm -r build',
      titleByAgent: true,
      detail: null,
      toolCall: {
        id: 'perm-check-1',
        inputJson: '{"command":"rm -r build","description":"recursive delete"}'
      }
    })
  })

  it.each([undefined, null, {}, [], '  ', { command: ' \n' }])(
    'says the agent gave no command for the input %j',
    (rawInput) => {
      expect(card({ toolCallId: 'c', title: 'Run it', rawInput })).toMatchObject({
        toolCall: { id: 'c', inputJson: null }
      })
    }
  )

  it('takes the input of the announced call that the request names', () => {
    expect(card({ toolCallId: 'c', title: 'Run it' }, { command: 'ls' })).toMatchObject({
      toolCall: { id: 'c', inputJson: '{"command":"ls"}' }
    })
  })

  it('says how much of a long input and of a long reason it cut', () => {
    const rawInput = 'x'.repeat(200_000)
    const reason = 'r'.repeat(600)
    const body = card(
      {
        toolCallId: 'c',
        title: 'Run it',
        rawInput,
        content: [{ type: 'content', content: { type: 'text', text: reason } }]
      },
      undefined,
      { permissionContentIsReason: true }
    )
    expect(body).toMatchObject({
      cuts: [
        // The input is JSON text, so two quotes are counted with it.
        { field: 'description', unit: 'characters', kept: 512, total: 600 },
        { field: 'toolCall.inputJson', unit: 'bytes', kept: 131_072, total: 200_002 }
      ]
    })
    expect(body?.kind === 'approval' && body.toolCall?.inputJson?.length).toBe(131_072)
  })

  it('marks an announced input that Orca only kept a preview of', () => {
    const preview = { truncated: true, byteLength: 40_000, digest: 'd', head: '{"command":"rm ' }
    expect(card({ toolCallId: 'c', title: 'Run it' }, preview)).toMatchObject({
      toolCall: { id: 'c', inputJson: '{"command":"rm ' },
      cuts: [{ field: 'toolCall.inputJson', unit: 'bytes', kept: 15, total: 40_000 }]
    })
  })

  it('says how much of a long plan it cut', () => {
    const plan = {
      planApproval: () => ({
        kind: 'plan' as const,
        text: boundJournalPromptText('p'.repeat(200_000))
      })
    }
    expect(card({ toolCallId: 'c', title: 'Plan' }, undefined, plan)).toMatchObject({
      cuts: expect.arrayContaining([
        { field: 'subject.text', unit: 'bytes', kept: 131_072, total: 200_000 }
      ])
    })
  })
})
