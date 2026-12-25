import { expect, it } from 'vitest'
import { createCodexJournalTranslator } from './codex-structured-journal-translation'

/** The approval Codex asks for after announcing `item`; the request itself names only the item. */
function asked(method: string, item: Record<string, unknown> | null, params: object = {}) {
  const bodies: unknown[] = []
  const translator = createCodexJournalTranslator({
    primaryThreadId: () => 't',
    sink: {
      appendItem: (_identity, body) => bodies.push(body),
      appendTombstone: () => {},
      publish: () => {}
    }
  })
  const event = { sessionId: 's', threadId: 't' }
  const send = (name: string, sent: object) =>
    translator.handle({
      ...event,
      type: 'notification',
      method: name,
      params: { threadId: 't', turnId: 'turn-1', ...sent }
    })
  send('turn/started', { turn: { id: 'turn-1' } })
  if (item) {
    send('item/started', { item: { id: 'i', status: 'inProgress', ...item } })
  }
  translator.handle({
    ...event,
    type: 'prompt',
    method,
    params: { threadId: 't', turnId: 'turn-1', itemId: 'i', ...params },
    codexItemId: 'i',
    promptKey: 'p'
  })
  const body = bodies.at(-1) as {
    detail: string | null
    toolCall?: { id?: string; inputJson: string | null }
    cuts?: unknown[]
  }
  return body
}

const command = (text: string | null, params?: object) =>
  asked(
    'item/commandExecution/requestApproval',
    text === null ? null : { type: 'commandExecution', command: text },
    params
  )
const fileChange = (diff: string | null, params?: object) =>
  asked(
    'item/fileChange/requestApproval',
    diff === null
      ? null
      : { type: 'fileChange', changes: [{ path: '/w/a', kind: { type: 'add' }, diff }] },
    params
  )

it('puts the announced command or changes in the input when the request has none', () => {
  expect(command('ls -l').toolCall).toEqual({ id: 'i', inputJson: '{"command":"ls -l"}' })
  const changed = fileChange('+new line')
  expect(changed.toolCall?.inputJson).toContain('+new line')
  expect(changed.toolCall?.inputJson).toContain('/w/a')
  expect(changed).not.toHaveProperty('cuts')
})

it('says how much of a long announced command it cut, and never splits a character', () => {
  // Three bytes each, so the 64 KiB limit falls inside a character.
  const body = command(`${'€'.repeat(30_000)}; echo END`)
  expect(body.toolCall?.inputJson).not.toContain('END')
  expect(body.toolCall?.inputJson).not.toContain('\uFFFD')
  const cut = { unit: 'bytes', kept: 65_535, total: 90_010 }
  expect(body.cuts).toEqual(
    expect.arrayContaining([
      { field: 'toolCall.inputJson', ...cut },
      { field: 'detail', ...cut }
    ])
  )
})

it('says that long announced changes were cut from the input too', () => {
  expect(fileChange('+'.repeat(70_000)).cuts).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ field: 'toolCall.inputJson', unit: 'bytes', kept: 65_536 }),
      expect.objectContaining({ field: 'detail', unit: 'bytes', kept: 65_536 })
    ])
  )
})

it('says that a change without a path is left out of the announced changes', () => {
  const changes = [
    { path: '/w/a', kind: { type: 'add' }, diff: '+a' },
    { kind: { type: 'add' }, diff: '+unnamed' }
  ]
  const body = asked('item/fileChange/requestApproval', { type: 'fileChange', changes })
  expect(body.toolCall?.inputJson).not.toContain('+unnamed')
  expect(body.cuts).toEqual([{ field: 'toolCall.inputJson', unit: 'entries', kept: 1, total: 2 }])
  expect(body.detail).toContain('1 of 2 changes')
})

it('gives no input for a file change whose changes are unknown, and still shows the root', () => {
  const body = fileChange(null, { grantRoot: '/srv/data' })
  expect(body.toolCall).toEqual({ id: 'i', inputJson: null })
  expect(body.detail).toContain('/srv/data')
})

it('keeps a network approval without a command as its input', () => {
  const networkApprovalContext = { host: 'example.test', protocol: 'https' }
  expect(command(null, { networkApprovalContext }).toolCall?.inputJson).toBe(
    JSON.stringify({ networkApprovalContext })
  )
})
