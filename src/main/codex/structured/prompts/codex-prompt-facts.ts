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

/** The id and raw input of the call a Codex approval request asks about. */
export function codexPromptToolCall(input: {
  method: string
  params: unknown
  /** The command or changes of the announced item, as text. */
  detail: string | null
}): AgentJournalPromptToolCall {
  const params = readParams(input.params)
  const id = readString(params, 'itemId')
  const identified = id ? { id } : {}
  if (input.method === CODEX_MCP_ELICITATION_METHOD) {
    return { ...identified, inputJson: promptInputJson(readParams(params._meta).tool_params) }
  }
  const request = Object.fromEntries(
    Object.entries(params).filter(([key]) => !CODEX_REQUEST_ONLY_KEYS.has(key))
  )
  const named = [
    request.command,
    request.changes,
    request.grantRoot,
    request.networkApprovalContext
  ].some((value) => promptInputJson(value) !== null)
  // Codex may leave the command or the changes to the item it announced, which `detail` holds.
  const announcedKey = input.method === CODEX_FILE_CHANGE_APPROVAL_METHOD ? 'changes' : 'command'
  const announced =
    promptInputJson(request[announcedKey]) === null && input.detail
      ? { [announcedKey]: input.detail }
      : {}
  return {
    ...identified,
    inputJson:
      named || Object.keys(announced).length > 0
        ? promptInputJson({ ...request, ...announced })
        : null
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
