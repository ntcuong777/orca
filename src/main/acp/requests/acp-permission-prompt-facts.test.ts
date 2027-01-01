import { describe, expect, it } from 'vitest'
import { boundJournalPromptText } from '../../native-chat/agent-session-journal/item-lifecycle/journal-prompt-body-bounds'
import { ANTIGRAVITY_ACP_DIALECT } from '../acp-dialects/antigravity-dialect'
import { CLINE_ACP_DIALECT } from '../acp-dialects/cline-dialect'
import { CODEBUDDY_ACP_DIALECT } from '../acp-dialects/codebuddy-dialect'
import { HERMES_ACP_DIALECT } from '../acp-dialects/hermes-dialect'
import type { AcpDialect } from '../acp-dialects/acp-dialect'
import { AcpItemOwnership } from '../timeline/acp-item-ownership'
import { AcpToolTimeline } from '../timeline/acp-tool-timeline'
import { translateAcpRequest } from './acp-timeline-requests'

/** What the card of one request holds; `announced` are the updates of its call, sent before. */
function card(
  toolCall: object,
  announced: object[] = [],
  dialect: AcpDialect = HERMES_ACP_DIALECT
) {
  const tools = new AcpToolTimeline(new AcpItemOwnership())
  for (const [index, update] of announced.entries()) {
    const sessionUpdate = index === 0 ? 'tool_call' : 'tool_call_update'
    const call = { sessionUpdate, toolCallId: 'c', title: 'Run it', ...update }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the two tool updates.
    tools.translate(call as Parameters<AcpToolTimeline['translate']>[0], dialect, {})
  }
  return translateAcpRequest(
    'session/request_permission',
    { sessionId: 's', toolCall, options: [{ optionId: 'no', kind: 'reject_once', name: 'Deny' }] },
    1,
    { sessionId: 's', dialect, tools }
  ).presentation?.body
}

const request = { toolCallId: 'c', title: 'Run it' }
const inputOf = (body: ReturnType<typeof card>) =>
  body?.kind === 'approval' ? body.toolCall?.inputJson : undefined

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
    expect(card(request, [{ rawInput: { command: 'ls' } }])).toMatchObject({
      toolCall: { id: 'c', inputJson: '{"command":"ls"}' }
    })
  })

  it.each([null, undefined])(
    'keeps the announced input when a later update sends %s',
    (rawInput) => {
      const announced = [{ rawInput: { command: 'ls' } }, { rawInput, status: 'pending' }]
      expect(inputOf(card(request, announced))).toBe('{"command":"ls"}')
    }
  )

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
      [],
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

  it('takes a long announced input whole, not the preview its row keeps', () => {
    const rawInput = { command: `echo ${'x'.repeat(40_000)}; echo END` }
    const body = card(request, [{ rawInput }])
    expect(inputOf(body)).toBe(JSON.stringify(rawInput))
    expect(body).not.toHaveProperty('cuts')
  })

  it.each([
    [
      'Antigravity keeps only the command of a command call for its rows',
      ANTIGRAVITY_ACP_DIALECT,
      { CommandLine: 'ls', Cwd: '/w', RunPersistent: true }
    ],
    [
      'Antigravity gives two spellings of a path one key',
      ANTIGRAVITY_ACP_DIALECT,
      { Path: '/w/a', AbsolutePath: '/w/b' }
    ],
    [
      'Cline joins the commands for its rows',
      CLINE_ACP_DIALECT,
      { commands: ['ls', 'pwd'], timeout: 9 }
    ]
  ])('takes the announced input as sent: %s', (_why, dialect, rawInput) => {
    const later = { status: 'in_progress' }
    expect(inputOf(card(request, [{ rawInput }, later], dialect))).toBe(JSON.stringify(rawInput))
  })

  it.each([
    { kind: 'execute', content: [{ type: 'content', content: { type: 'text', text: '$ ls' } }] },
    { kind: 'read', locations: [{ path: '/w/a' }] },
    { title: 'terminal: ls' }
  ])('gives no input when Hermes sent none and Orca rebuilt one from %j', (update) => {
    expect(card(request, [update])).toMatchObject({ toolCall: { inputJson: null } })
  })

  const planned = (rawInput: unknown, plan: string) =>
    card({ ...request, rawInput, _meta: { 'codebuddy.ai/plan': plan } }, [], CODEBUDDY_ACP_DIALECT)

  it.each([undefined, {}, { allowedPrompts: ['ls'] }])(
    'puts the plan CodeBuddy attaches into the input %j',
    (rawInput) => {
      const body = planned(rawInput, 'step one')
      expect(JSON.parse(inputOf(body) ?? '')).toEqual({ ...rawInput, plan: 'step one' })
      expect(body).not.toHaveProperty('cuts')
    }
  )

  it.each(['run it', { plan: 'another plan' }])(
    'says the plan is missing from an input it cannot join: %j',
    (rawInput) => {
      const body = planned(rawInput, 'step one')
      expect(inputOf(body)).toBe(JSON.stringify(rawInput))
      expect(body).toMatchObject({
        cuts: [{ field: 'toolCall.inputJson', unit: 'entries', kept: 0, total: 1 }]
      })
    }
  )

  it('says the input holds only part of a long plan', () => {
    expect(planned({}, 'p'.repeat(200_000))).toMatchObject({
      cuts: expect.arrayContaining([
        expect.objectContaining({ field: 'toolCall.inputJson', unit: 'bytes' })
      ])
    })
  })

  it('says how much of a long plan it cut', () => {
    const plan = {
      planApproval: () => ({
        kind: 'plan' as const,
        text: boundJournalPromptText('p'.repeat(200_000))
      })
    }
    expect(card({ toolCallId: 'c', title: 'Plan' }, [], plan)).toMatchObject({
      cuts: expect.arrayContaining([
        { field: 'subject.text', unit: 'bytes', kept: 131_072, total: 200_000 }
      ])
    })
  })
})
