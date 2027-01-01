import type {
  AgentJournalApprovalItem,
  AgentJournalPromptIntent,
  AgentJournalPromptOption,
  AgentJournalQuestionItem
} from '#shared/agent-session/journal/agent-session-journal-types'
import type { AgentJournalItemIdentity } from '#shared/agent-session/journal/agent-session-journal-identity'
import { boundInlineText } from '../../../native-chat/agent-session-journal/item-lifecycle/journal-payload-bounds'
// FORK(prompt-whole-command) begin: what the added prompt fields need
// was: import { boundJournalPromptText } from '.../journal-prompt-body-bounds'
import {
  boundJournalPromptBody,
  boundJournalPromptText,
  recordJournalPromptMarks
} from '../../../native-chat/agent-session-journal/item-lifecycle/journal-prompt-body-bounds'
import { codexPromptCall, codexQuestionCuts } from './codex-prompt-facts'
// FORK(prompt-whole-command) end
import {
  CODEX_APPROVAL_DECISIONS,
  type CodexApprovalDecision
} from './codex-structured-prompt-replies'
import {
  CODEX_COMMAND_APPROVAL_METHOD,
  CODEX_FILE_CHANGE_APPROVAL_METHOD,
  CODEX_MCP_ELICITATION_METHOD,
  CODEX_USER_INPUT_METHOD,
  type CodexPendingPrompt
} from './codex-prompt-registry'
import { agentJournalItemKey } from '#shared/agent-session/journal/agent-session-journal-item-key'
import {
  codexJournalPromptIdPart,
  encodeCodexJournalQuestionOptionId
} from './codex-prompt-registry-bounds'
import { codexMcpToolApprovalDecisions } from './codex-mcp-tool-approval'
import { codexFileChangeApprovalDetail } from './codex-file-change-approval-detail'

const APPROVAL_DECISION_LABELS: Record<CodexApprovalDecision, string> = {
  accept: 'Allow',
  acceptForSession: 'Allow for this session',
  decline: 'Deny',
  cancel: 'Stop'
}

// Cancel stops the turn, so it neither grants nor refuses just this call.
const APPROVAL_DECISION_INTENTS: Partial<Record<CodexApprovalDecision, AgentJournalPromptIntent>> =
  {
    accept: 'allow_once',
    acceptForSession: 'allow_always',
    decline: 'reject_once'
  }

function codexApprovalOption(
  decision: CodexApprovalDecision,
  explicitlyOffered: boolean
): AgentJournalPromptOption {
  const intent = APPROVAL_DECISION_INTENTS[decision]
  return {
    id: decision,
    label: APPROVAL_DECISION_LABELS[decision],
    ...(intent ? { intent } : {}),
    ...(explicitlyOffered && decision === 'acceptForSession' ? { sessionOnly: true as const } : {})
  }
}

/** Codex names no tool, so this is what tells that the detail is a command. */
export const CODEX_COMMAND_TITLE = 'Run a command?'

const PENDING = {
  state: 'pending',
  selectedOptionId: null,
  resolvedBy: null,
  resolvedAt: null
} as const

const MAX_CODEX_PROMPT_QUESTIONS = 64
const MAX_CODEX_PROMPT_OPTIONS = 64
const PROMPT_OPTION_LIMITS = { inlineHeadBytes: 1024 }

function readParams(params: unknown): Record<string, unknown> {
  return typeof params === 'object' && params !== null ? (params as Record<string, unknown>) : {}
}

function readString(source: Record<string, unknown>, key: string): string | null {
  const value = source[key]
  return typeof value === 'string' && value.length > 0 ? value : null
}

// FORK(prompt-whole-command) begin: no caller left
// was: function boundNullablePromptText(value) { return value === null ? null : boundJournalPromptText(value) }
// FORK(prompt-whole-command) end

function boundPromptOptionText(value: string): string {
  return boundInlineText(value, PROMPT_OPTION_LIMITS).text
}

/** Older providers omit availableDecisions; fall back to all supported decisions. */
function codexApprovalOptions(
  params: unknown,
  allowSessionRelay = true
): AgentJournalPromptOption[] {
  const available = readParams(params).availableDecisions
  const offered = Array.isArray(available)
    ? available.filter((decision): decision is CodexApprovalDecision =>
        (CODEX_APPROVAL_DECISIONS as readonly unknown[]).includes(decision)
      )
    : []
  const decisions = offered.length > 0 ? offered : CODEX_APPROVAL_DECISIONS
  return decisions.map((decision) =>
    codexApprovalOption(decision, allowSessionRelay && offered.length > 0)
  )
}

// FORK(prompt-whole-command) begin: add the call, and bound once so every cut is recorded
export function codexApprovalItem(
  input: Parameters<typeof codexUnboundedApprovalItem>[0]
): AgentJournalApprovalItem {
  return boundJournalPromptBody({
    ...codexUnboundedApprovalItem(input),
    ...codexPromptCall(input)
  })
}

// was: export function codexApprovalItem(input: {
function codexUnboundedApprovalItem(input: {
  method: string
  params: unknown
  /** Fallback from the announced item when the approval request omits its detail. */
  detail: string | null
}): AgentJournalApprovalItem {
  // FORK(prompt-whole-command) end
  const params = readParams(input.params)
  if (input.method === CODEX_MCP_ELICITATION_METHOD) {
    return codexMcpToolApprovalItem(params)
  }
  if (input.method === CODEX_FILE_CHANGE_APPROVAL_METHOD) {
    const reason = readString(params, 'reason')
    const grantRoot = readString(params, 'grantRoot')
    return {
      kind: 'approval',
      title: 'Apply file changes?',
      // FORK(prompt-whole-command) begin: bounded by the caller
      // was: each of these three values was bounded here, with `boundJournalPromptText`
      ...(reason ? { decisionReason: reason } : {}),
      ...(grantRoot ? { description: `Write access: ${grantRoot}` } : {}),
      // With the changes unknown, the write root is all the card can show.
      detail:
        codexFileChangeApprovalDetail(params.changes) ??
        input.detail ??
        (grantRoot ? `Write access: ${grantRoot}` : null),
      // FORK(prompt-whole-command) end
      // Relayed worker approval cards do not carry description, so do not relay session-wide grantRoot writes.
      options: codexApprovalOptions(input.params, !grantRoot),
      resolution: { ...PENDING }
    }
  }
  const command = commandText(params)
  // FORK(prompt-whole-command) begin: the reason has its own field
  const reason = readString(params, 'reason')
  // FORK(prompt-whole-command) end
  return {
    kind: 'approval',
    title:
      input.method === CODEX_COMMAND_APPROVAL_METHOD ? CODEX_COMMAND_TITLE : 'Approve this action?',
    // FORK(prompt-whole-command) begin: the reason has its own field; bounded by the caller
    // was: detail: boundNullablePromptText(command ?? otherDetail(params) ?? input.detail),
    ...(reason ? { decisionReason: reason } : {}),
    ...(command === null && reason ? { withoutCommand: true } : {}),
    detail: command ?? otherDetail(params) ?? input.detail,
    // FORK(prompt-whole-command) end
    options: codexApprovalOptions(input.params),
    resolution: { ...PENDING }
  }
}

function codexMcpToolApprovalItem(params: Record<string, unknown>): AgentJournalApprovalItem {
  const toolParams = readParams(params._meta).tool_params
  return {
    kind: 'approval',
    // FORK(prompt-whole-command) begin: bounded by the caller
    // was: both values were bounded here, with `boundJournalPromptText`
    title: readString(params, 'message') ?? 'Allow this tool call?',
    detail: toolParams === undefined ? null : JSON.stringify(toolParams),
    // FORK(prompt-whole-command) end
    options: codexMcpToolApprovalDecisions(params).map((decision) => ({
      id: decision,
      // MCP cancel skips only this call and the turn continues, so it reads as Deny, not Stop.
      label: APPROVAL_DECISION_LABELS[decision === 'cancel' ? 'decline' : decision],
      // MCP cancel refuses this one call; the turn continues.
      intent: decision === 'cancel' ? 'reject_once' : APPROVAL_DECISION_INTENTS[decision],
      ...(decision === 'acceptForSession' ? { sessionOnly: true as const } : {})
    })),
    resolution: { ...PENDING }
  }
}

function commandText({ command }: Record<string, unknown>): string | null {
  if (typeof command === 'string' && command.length > 0) {
    return command
  }
  return Array.isArray(command) && command.every((part) => typeof part === 'string')
    ? command.join(' ')
    : null
}

function otherDetail(params: Record<string, unknown>): string | null {
  // FORK(prompt-whole-command) begin: the reason is shown separately
  // was: const reason = readString(params, 'reason')
  // was: if (reason) {
  // was:   return reason
  // was: }
  // FORK(prompt-whole-command) end
  const detail = params.grantRoot ?? params.changes
  return detail === undefined ? null : JSON.stringify(detail)
}

type CodexQuestionItem = {
  questionId: string
  identity: AgentJournalItemIdentity
  body: AgentJournalQuestionItem
}

/** Each question needs independent answer arbitration; Codex receives one combined reply. */
export function codexQuestionItems(input: {
  threadId: string
  promptKey: string
  params: unknown
}): CodexQuestionItem[] {
  const questions = readParams(input.params).questions
  if (!Array.isArray(questions)) {
    return []
  }
  const items: CodexQuestionItem[] = []
  for (const entry of questions.slice(0, MAX_CODEX_PROMPT_QUESTIONS)) {
    const question = readParams(entry)
    const questionId = readString(question, 'id')
    const prompt = readString(question, 'question') ?? readString(question, 'header')
    if (!questionId || !prompt) {
      continue
    }
    items.push({
      questionId,
      identity: codexPromptIdentity({ ...input, questionId }),
      body: {
        kind: 'question',
        question: boundJournalPromptText(prompt),
        options: questionOptions(question, questionId),
        ...(questionAllowsFreeText(question)
          ? { freeTextQuestionId: codexJournalPromptIdPart(questionId) }
          : {}),
        // FORK(prompt-whole-command) begin: say what the two limits dropped
        ...codexQuestionCuts(questions, question, {
          questions: MAX_CODEX_PROMPT_QUESTIONS,
          options: MAX_CODEX_PROMPT_OPTIONS
        }),
        // FORK(prompt-whole-command) end
        resolution: { ...PENDING }
      }
    })
  }
  // FORK(prompt-whole-command) begin: list the texts bounded above with a mark only
  // was: return items
  return items.map((item) => ({ ...item, body: recordJournalPromptMarks(item.body) }))
  // FORK(prompt-whole-command) end
}

/** Codex flags "Other" on the question; its options carry only a label and description. */
function questionAllowsFreeText(question: Record<string, unknown>): boolean {
  const options = question.options
  return question.isOther === true || !Array.isArray(options) || options.length === 0
}

function questionOptions(
  question: Record<string, unknown>,
  questionId: string
): AgentJournalPromptOption[] {
  const options = question.options
  if (!Array.isArray(options)) {
    return []
  }
  const mapped: AgentJournalPromptOption[] = []
  for (const entry of options) {
    if (mapped.length >= MAX_CODEX_PROMPT_OPTIONS) {
      break
    }
    const option = readParams(entry)
    const label = readString(option, 'label')
    if (label !== null) {
      const description = readString(option, 'description')
      // Clients return option IDs; encode the question needed by Codex's answer map.
      mapped.push({
        id: encodeCodexJournalQuestionOptionId(questionId, label),
        label: boundPromptOptionText(label),
        ...(description ? { description: boundPromptOptionText(description) } : {})
      })
    }
  }
  return mapped
}

/** The journal items one reply answers: each question of a request, else the answered row. */
export function codexRepliedItemIds(
  prompt: Pick<
    CodexPendingPrompt,
    'method' | 'formReply' | 'questionIds' | 'threadId' | 'promptKey'
  >,
  itemId: string
): string[] {
  return prompt.method === CODEX_USER_INPUT_METHOD && !prompt.formReply
    ? prompt.questionIds.map((questionId) =>
        agentJournalItemKey(
          codexPromptIdentity({
            threadId: prompt.threadId,
            promptKey: prompt.promptKey,
            questionId
          })
        )
      )
    : [itemId]
}

/** Use Orca keys for nonpersisted prompts; one tool item can issue several distinct asks. */
export function codexPromptIdentity(input: {
  threadId: string
  promptKey: string
  questionId?: string
}): AgentJournalItemIdentity {
  const suffix = input.questionId ? `:${codexJournalPromptIdPart(input.questionId)}` : ''
  const threadId = codexJournalPromptIdPart(input.threadId)
  const promptKey = codexJournalPromptIdPart(input.promptKey)
  return {
    provider: 'orca',
    clientMessageId: `codex-prompt:${threadId}:${promptKey}${suffix}`
  }
}
