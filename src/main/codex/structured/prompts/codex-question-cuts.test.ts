import { expect, it } from 'vitest'
import { codexQuestionItems } from './codex-structured-prompt-items'

it('lists a long question and a long option among the cuts', () => {
  const [item] = codexQuestionItems({
    threadId: 't',
    promptKey: 'p',
    params: {
      questions: [
        { id: 'q', question: 'q'.repeat(200_000), options: [{ label: 'l'.repeat(2000) }] }
      ]
    }
  })
  expect(item!.body.cuts).toEqual([
    { field: 'question', unit: 'bytes', kept: 131_072, total: 200_000 },
    { field: 'options[0].label', unit: 'bytes', kept: 1024, total: 2000 }
  ])
})
