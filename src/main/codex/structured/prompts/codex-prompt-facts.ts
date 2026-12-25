// FORK(prompt-whole-command): the call a Codex approval is about, and what its questions drop.
import {
  promptInputJson,
  type AgentJournalPromptCut,
  type AgentJournalPromptToolCall
} from '../../../../shared/agent-session/journal/agent-session-journal-prompt-facts'
import {
  CODEX_FILE_CHANGE_APPROVAL_METHOD,
  CODEX_MCP_ELICITATION_METHOD
} from './codex-prompt-registry'
import { codexDroppedChangesCut } from './codex-dropped-changes'
import { journalMarkedTextCut } from '../../../native-chat/agent-session-journal/item-lifecycle/journal-prompt-body-bounds'

function readParams(params: unknown): Record<string, unknown> {
  return typeof params === 'object' && params !== null ? (params as Record<string, unknown>) : {}
}

function readString(source: Record<string, unknown>, key: string): string | null {
  const value = source[key]
  return typeof value === 'string' && value.length > 0 ? value : null
}

// Ids, the reason and the offered answers are not part of what would run.
const CODEX_REQUEST_ONLY_KEYS = new Set([
  'threadId',
  'turnId',
  'itemId',
  'startedAtMs',
  'approvalId',
  'reason',
  'availableDecisions'
])

/** The id and raw input of the call a Codex approval request asks about, and the cut of an input
 *  that came from the announced item. */
export function codexPromptCall(input: {
  method: string
  params: unknown
  /** The command or changes of the announced item, as text. */
  detail: string | null
}): { toolCall: AgentJournalPromptToolCall; cuts?: AgentJournalPromptCut[] } {
  const params = readParams(input.params)
  const id = readString(params, 'itemId')
  const identified = id ? { id } : {}
  if (input.method === CODEX_MCP_ELICITATION_METHOD) {
    const toolParams = readParams(params._meta).tool_params
    return { toolCall: { ...identified, inputJson: promptInputJson(toolParams) } }
  }
  const request = Object.fromEntries(
    Object.entries(params).filter(([key]) => !CODEX_REQUEST_ONLY_KEYS.has(key))
  )
  // Codex may leave the command or the changes to the item it announced, which `detail` holds.
  const fileChange = input.method === CODEX_FILE_CHANGE_APPROVAL_METHOD
  const announcedKey = fileChange ? 'changes' : 'command'
  const announced =
    promptInputJson(request[announcedKey]) === null && input.detail ? input.detail : null
  const whole = announced === null ? request : { ...request, [announcedKey]: announced }
  // A write root alone does not say what a file change would write.
  const named = fileChange
    ? [whole.changes]
    : [whole.command, whole.changes, whole.grantRoot, whole.networkApprovalContext]
  const known = named.some((value) => promptInputJson(value) !== null)
  const cut =
    announced === null
      ? null
      : (codexDroppedChangesCut(announced) ?? journalMarkedTextCut('toolCall.inputJson', announced))
  return {
    toolCall: { ...identified, inputJson: known ? promptInputJson(whole) : null },
    ...(cut ? { cuts: [cut] } : {})
  }
}

/** What one question's card drops: questions of the whole request, and options of this question. */
export function codexQuestionCuts(
  questions: readonly unknown[],
  question: Record<string, unknown>,
  limits: { questions: number; options: number }
): { cuts?: AgentJournalPromptCut[] } {
  const offered = Array.isArray(question.options)
    ? question.options.filter((entry) => readString(readParams(entry), 'label') !== null).length
    : 0
  const found: (AgentJournalPromptCut | null)[] = [
    questions.length > limits.questions
      ? {
          field: 'questions',
          unit: 'entries',
          kept: limits.questions,
          total: questions.length
        }
      : null,
    offered > limits.options
      ? { field: 'options', unit: 'entries', kept: limits.options, total: offered }
      : null
  ]
  const cuts = found.filter((cut) => cut !== null)
  return cuts.length > 0 ? { cuts } : {}
}
