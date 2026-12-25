import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import Database from '../../../sqlite/sync-database'
import { agentJournalItemKey } from '../../../../shared/agent-session/journal/agent-session-journal-item-key'
import type {
  AgentJournalApprovalItem,
  AgentJournalItemBody,
  AgentJournalRowAttribution
} from '../../../../shared/agent-session/journal/agent-session-journal-types'
import { runJournalTransaction } from '../database/journal-database'
import { migrateJournalDomainSchema } from '../database/journal-domain-schema'
import { journalDomainTimelineReads } from '../chat-reads/journal-domain-timeline-reads'
import { applyJournalDomainItem } from './journal-domain-item'

const target = { sessionId: 'chat', epoch: 'epoch' }
const turn = (turnItemId: string): AgentJournalRowAttribution => ({
  turnScope: { kind: 'turn', turnItemId }
})
const child = { agentId: 'helper', producerKind: 'agent' } as const

const says = (text: string): AgentJournalItemBody => ({
  kind: 'message',
  role: 'assistant',
  blocks: [{ type: 'text', text }]
})
const ran: AgentJournalItemBody = { kind: 'tool-call', name: 'Bash', input: {}, state: 'completed' }
const ask: AgentJournalApprovalItem = {
  kind: 'approval',
  title: 'Allow Bash?',
  detail: null,
  toolCall: { id: 'call', inputJson: '{"command":"ls"}' },
  options: [],
  resolution: { state: 'pending', selectedOptionId: null, resolvedBy: null, resolvedAt: null }
}

let directory = ''
let db: Database

function write(uuid: string, body: AgentJournalItemBody, row: AgentJournalRowAttribution) {
  const identity = { provider: 'claude', sessionId: 'chat', uuid } as const
  runJournalTransaction(db, () =>
    applyJournalDomainItem(
      db,
      target,
      { kind: 'item', identity, body, options: { ...row, fence: 1 } },
      1
    )
  )
  return journalDomainTimelineReads(db, target).item(agentJournalItemKey(identity))?.body
}

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'orca-prompt-words-'))
  db = new Database(join(directory, 'journal.sqlite'))
  migrateJournalDomainSchema(db)
  db.prepare(`INSERT INTO journal_chat_state(session_id,workspace_id,epoch,last_sequence,highest_fence)
    VALUES('chat','workspace','epoch',0,1)`).run()
})

afterEach(() => {
  db.close()
  rmSync(directory, { recursive: true, force: true })
})

it('gives a prompt the last words of its own turn, and keeps them when it is answered', () => {
  write('a', says('First.'), turn('t1'))
  write('b', says('I list the folder.'), turn('t1'))
  expect(write('ask', ask, turn('t1'))).toMatchObject({
    agentWords: { text: 'I list the folder.', stepSince: false }
  })
  write('c', says('Later words.'), turn('t1'))
  const answered = { ...ask, resolution: { ...ask.resolution, state: 'resolved' as const } }
  expect(write('ask', answered, turn('t1'))).toMatchObject({
    agentWords: { text: 'I list the folder.', stepSince: false }
  })
})

it('says that another step ran since the words', () => {
  write('a', says('I look first.'), turn('t1'))
  write('b', ran, turn('t1'))
  expect(write('ask', ask, turn('t1'))).toMatchObject({
    agentWords: { text: 'I look first.', stepSince: true }
  })
})

it('never takes words of an earlier turn', () => {
  write('a', says('Old turn.'), turn('t1'))
  expect(write('ask', ask, turn('t2'))).not.toHaveProperty('agentWords')
})

it('gives a sub-agent its own words or none, never the main chat’s', () => {
  write('a', says('Main chat.'), turn('t1'))
  expect(write('ask1', ask, { ...turn('t1'), ...child })).not.toHaveProperty('agentWords')
  write('b', says('Helper here.'), { ...turn('t1'), ...child })
  expect(write('ask2', ask, { ...turn('t1'), ...child })).toMatchObject({
    agentWords: { text: 'Helper here.' }
  })
  expect(write('ask3', ask, turn('t1'))).toMatchObject({ agentWords: { text: 'Main chat.' } })
})

it('cuts long words from the front and says so', () => {
  write('a', says(`${'a'.repeat(500)}${'z'.repeat(2000)}`), turn('t1'))
  expect(write('ask', ask, turn('t1'))).toMatchObject({
    agentWords: { text: 'z'.repeat(2000) },
    cuts: [{ field: 'agentWords', unit: 'characters', kept: 2000, total: 2500 }]
  })
})
