import { expect, it } from 'vitest'
import { claudeApprovalItem } from './claude-structured-prompt-items'

const asked = (command: string) =>
  claudeApprovalItem(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the fields the approval item reads.
    { toolUseId: 'u1', toolName: 'Bash', input: { command } } as unknown as Parameters<
      typeof claudeApprovalItem
    >[0]
  )

it('carries the tool input whole under its tool use id', () => {
  const command = 'x'.repeat(5000)
  const body = asked(command)
  expect(body.toolCall).toEqual({ id: 'u1', inputJson: JSON.stringify({ command }) })
  expect(body.cuts).toEqual([
    { field: 'detail', unit: 'characters', kept: 4000, total: expect.any(Number) }
  ])
})

it('says when even the input was cut', () => {
  expect(asked('x'.repeat(200_000)).cuts).toContainEqual({
    field: 'toolCall.inputJson',
    unit: 'bytes',
    kept: 131_072,
    total: 200_014
  })
})
