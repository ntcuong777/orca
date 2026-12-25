// FORK(prompt-whole-command): a waiting approval carries the agent's last words of its turn.
import type Database from '../../../sqlite/sync-database'
import type {
  AgentJournalApprovalItem,
  AgentJournalItemBody,
  AgentJournalRenderItem
} from '../../../../shared/agent-session/journal/agent-session-journal-types'
import {
  promptCharacterCut,
  withPromptCuts
} from '../../../../shared/agent-session/journal/agent-session-journal-prompt-facts'
import { isRootAgentJournalItem } from '../../../../shared/agent-session/journal/agent-session-journal-producer'
import { rootAssistantProse } from '../../../../shared/agent-session/requests/structured-agent-session-assistant-prose'
import { sliceTailAtCodeUnitLimit } from '../../../../shared/text/surrogate-safe-text-slice'
import { readJournalStoredRow } from './journal-stored-output-rows'

const MAX_AGENT_WORDS = 2000
// A marked assistant row can hold no prose to show, so a few earlier ones are tried.
const PROSE_ROWS_TRIED = 8

type Target = { sessionId: string; epoch: string }

/** Whose rows of which turn a prompt may quote: its own producer's, in its own turn. */
function promptRows(target: Target, item: AgentJournalRenderItem) {
  const producer = isRootAgentJournalItem(item)
    ? { where: 'root=1', values: [] }
    : item.agentId
      ? { where: 'producer_agent_id=?', values: [item.agentId] }
      : null
  return item.turnScope?.kind === 'turn' && producer
    ? {
        where: `session_id=? AND epoch=? AND turn_item_id=? AND ${producer.where}`,
        values: [target.sessionId, target.epoch, item.turnScope.turnItemId, ...producer.values]
      }
    : null
}

/** `body` with the producer's last words in the item's turn, or as it was when there are none. Reads
 *  every earlier row as said before the prompt, so call it when the prompt starts to wait. */
function lastWords(
  db: Database.Database,
  target: Target,
  item: AgentJournalRenderItem,
  body: AgentJournalApprovalItem
): AgentJournalApprovalItem {
  const rows = promptRows(target, item)
  if (!rows) {
    return body
  }
  const said = db
    .prepare(`SELECT payload_json,item_owner_json,sequence,sequence_index,ordinal
      FROM journal_items WHERE ${rows.where} AND assistant_prose=1
      ORDER BY sequence DESC,sequence_index DESC,ordinal DESC LIMIT ${PROSE_ROWS_TRIED}`)
    .all(...rows.values)
    .map((row) => ({
      row,
      // The producer is already matched by the query, so the reader's main-chat rule is set aside.
      text: rootAssistantProse({
        ...readJournalStoredRow(db, [target.sessionId, target.epoch], row),
        agentId: undefined,
        producerKind: undefined
      }).trim()
    }))
    .find((candidate) => candidate.text !== '')
  if (!said) {
    return body
  }
  const stepSince = db
    .prepare(`SELECT 1 AS found FROM journal_items
      WHERE ${rows.where} AND (sequence,sequence_index,ordinal)>(?,?,?)
      AND ((kind='tool-call' AND lifecycle_state IS NOT 'running')
        OR (kind='diff' AND codex_thread_id IS NOT NULL)) LIMIT 1`)
    .get(...rows.values, said.row.sequence, said.row.sequence_index, said.row.ordinal)
  return withPromptCuts(
    {
      ...body,
      agentWords: {
        text: sliceTailAtCodeUnitLimit(said.text, MAX_AGENT_WORDS),
        stepSince: stepSince !== undefined
      }
    },
    [promptCharacterCut('agentWords', said.text, MAX_AGENT_WORDS)]
  )
}

/** The words are read once, when the prompt starts to wait, and stay through later revisions. */
export function withPromptAgentWords(
  db: Database.Database,
  target: Target,
  item: AgentJournalRenderItem,
  previous: AgentJournalRenderItem | undefined,
  body: AgentJournalItemBody
): AgentJournalItemBody {
  if (body.kind !== 'approval') {
    return body
  }
  const held = previous?.body.kind === 'approval' ? previous.body : undefined
  const asksAgain = held?.resolution.state !== 'pending' && body.resolution.state === 'pending'
  if (!held || asksAgain) {
    return body.resolution.state === 'pending' ? lastWords(db, target, item, body) : body
  }
  return body.agentWords || !held.agentWords
    ? body
    : withPromptCuts(
        { ...body, agentWords: held.agentWords },
        (held.cuts ?? []).filter((cut) => cut.field === 'agentWords')
      )
}
