import { expect, it } from 'vitest'
import { AgentJournalItemBodySchema } from '../../../../shared/agent-session/journal/agent-session-journal-schemas'
import { codexApprovalItem } from '../../../codex/structured/prompts/codex-structured-prompt-items'
import { CODEX_COMMAND_APPROVAL_METHOD } from '../../../codex/structured/prompts/codex-prompt-registry'
import { boundJournalPromptBody, cancelledJournalPromptBody } from './journal-prompt-body-bounds'

const pending = {
  state: 'pending',
  selectedOptionId: null,
  resolvedBy: null,
  resolvedAt: null
} as const

it('records every text and option it cuts, once, with the real size', () => {
  const body = boundJournalPromptBody({
    kind: 'approval',
    title: 't',
    detail: 'd'.repeat(200_000),
    options: Array.from({ length: 70 }, (_, index) => ({ id: `${index}`, label: 'ok' })),
    resolution: pending
  })
  const cuts = [
    { field: 'detail', unit: 'bytes', kept: 131_072, total: 200_000 },
    { field: 'options', unit: 'entries', kept: 64, total: 70 }
  ]
  expect(body.cuts).toEqual(cuts)
  expect(cancelledJournalPromptBody(body, 'aborted')).toMatchObject({ cuts })
  // The journal and every client read the new fields back.
  expect(AgentJournalItemBodySchema.parse({ ...body, titleByAgent: true })).toMatchObject({
    cuts,
    titleByAgent: true
  })
})

it('keeps a Codex reason and command apart, and never shows the reason as the command', () => {
  const ask = (params: object) =>
    codexApprovalItem({ method: CODEX_COMMAND_APPROVAL_METHOD, params, detail: null })
  expect(ask({ itemId: 'i', command: 'curl x', cwd: '/w', reason: 'needs network' })).toMatchObject(
    {
      detail: 'curl x',
      decisionReason: 'needs network',
      toolCall: { id: 'i', inputJson: '{"command":"curl x","cwd":"/w"}' }
    }
  )
  expect(ask({ itemId: 'i', reason: 'needs network' })).toMatchObject({
    detail: null,
    decisionReason: 'needs network',
    toolCall: { id: 'i', inputJson: null }
  })
})
