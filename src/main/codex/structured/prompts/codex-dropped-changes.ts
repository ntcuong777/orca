// FORK(prompt-whole-command): a file change entry the approval text cannot name is counted.
import type { AgentJournalPromptCut } from '../../../../shared/agent-session/journal/agent-session-journal-prompt-facts'

const DROPPED_CHANGES_NOTE =
  /^\[Orca: (\d+) of (\d+) changes have no path and are left out\](?:\n|$)/u

/** The first line of a file change approval text that leaves entries out; null when it has all. */
export function codexDroppedChangesNote(entries: { listed: number; total: number }): string | null {
  const { listed, total } = entries
  return listed < total
    ? `[Orca: ${total - listed} of ${total} changes have no path and are left out]`
    : null
}

/** The cut of an input made from `text`, read from the note that opens it. */
export function codexDroppedChangesCut(text: string): AgentJournalPromptCut | null {
  const note = DROPPED_CHANGES_NOTE.exec(text)
  return note
    ? {
        field: 'toolCall.inputJson',
        unit: 'entries',
        kept: Number(note[2]) - Number(note[1]),
        total: Number(note[2])
      }
    : null
}
