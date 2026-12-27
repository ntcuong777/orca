import type { AgentJournalCursor } from '#shared/agent-session/journal/agent-session-journal-identity'
import { compareAgentJournalItems } from '#shared/agent-session/journal/agent-session-journal-position'
import { isRootAgentJournalItem } from '#shared/agent-session/journal/agent-session-journal-producer'
import type {
  AgentJournalRenderItem,
  AgentJournalTurnLifecycle
} from '#shared/agent-session/journal/agent-session-journal-types'
import { structuredAgentSessionTurnReply } from '#shared/agent-session/requests/structured-agent-session-turn-reply'
import {
  structuredAgentSessionTurnFailureDetail,
  structuredAgentSessionTurnFailureLine
} from '#shared/agent-session/requests/structured-agent-session-turn-failure'
import { structuredAgentSessionSendTurn } from '#shared/structured-agent-session-send-turn'
import { readAgentJournalTurnOutcome } from '#shared/agent-session/lifecycle/records/agent-session-turn-record'
import { newestOpenStructuredAgentSessionAsyncQuestion } from '#shared/agent-session/view/structured-agent-session-async-questions'
import type { AgentJournalTurnOutcome } from '#shared/agent-status/lifecycle/agent-turn-outcome'
import type { StructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-host'
import {
  observeStructuredSend,
  type StructuredSendObservationHost
} from '../native-chat/agent-session-wire/delivery/structured-agent-session-send-observation'
import { resolveRunBackgroundWork } from './bot-run-background-work'
import { chatClosedOnItsOwnTurn } from './bot-run-chat-own-close'
import type { BotRunSend, BotRunUnavailable, BotTurnEnd } from './bot-run-turn-watch'

export const unavailableBotTurn = (reason: BotRunUnavailable): BotTurnEnd => ({
  unavailable: reason
})

type RunTurn = { itemId: string; turn: AgentJournalTurnLifecycle }

function runTurnRows(items: readonly AgentJournalRenderItem[], turnItemId: string) {
  return items.filter(
    (item) =>
      isRootAgentJournalItem(item) &&
      item.turnScope?.kind === 'turn' &&
      item.turnScope.turnItemId === turnItemId
  )
}

function isAsyncQuestion(item: AgentJournalRenderItem): boolean {
  return (
    item.body.kind === 'message' &&
    item.body.role === 'assistant' &&
    item.body.blocks.some((block) => block.type === 'tool-call') &&
    newestOpenStructuredAgentSessionAsyncQuestion([item], []) !== undefined
  )
}

function blockingQuestions(items: readonly AgentJournalRenderItem[]) {
  return items.flatMap((item) => {
    if (item.body.kind !== 'question') {
      return []
    }
    const { resolution } = item.body
    const dismissed = resolution.state === 'cancelled' && resolution.cancelCause === 'dismissed'
    return dismissed ? [] : [{ item, resolution }]
  })
}

type ConfirmedAnswer = { item: AgentJournalRenderItem; resolvedAt: number }

type QuestionAnswers =
  | { kind: 'ordinary' }
  | { kind: 'unverified' }
  | { kind: 'after-answer'; answers: readonly ConfirmedAnswer[] }

function readQuestionAnswers(
  scoped: readonly AgentJournalRenderItem[],
  completedAt: number | undefined
): QuestionAnswers {
  // An async answer is an ordinary send. The journal has no link back to its question.
  if (scoped.some(isAsyncQuestion)) {
    return { kind: 'unverified' }
  }
  const questions = blockingQuestions(scoped)
  if (questions.length === 0) {
    return { kind: 'ordinary' }
  }
  const answers = questions.flatMap(({ item, resolution }) => {
    const { state, delivered, resolvedAt } = resolution
    return state === 'resolved' &&
      delivered === true &&
      resolvedAt !== null &&
      resolvedAt >= item.observedAt &&
      completedAt !== undefined &&
      completedAt > resolvedAt
      ? [{ item, resolvedAt }]
      : []
  })
  return answers.length === questions.length
    ? { kind: 'after-answer', answers }
    : { kind: 'unverified' }
}

function followsAnswers(row: AgentJournalRenderItem, answers: readonly ConfirmedAnswer[]): boolean {
  return answers.every(
    ({ item, resolvedAt }) => compareAgentJournalItems(row, item) > 0 && row.observedAt > resolvedAt
  )
}

function postAnswerProse(
  rows: readonly AgentJournalRenderItem[],
  candidateId: string,
  answers: readonly ConfirmedAnswer[]
): string {
  const eligible = rows.filter((row) => followsAnswers(row, answers))
  return structuredAgentSessionTurnReply(eligible, candidateId).botProse
}

type QuestionReply =
  | Extract<QuestionAnswers, { kind: 'ordinary' | 'unverified' }>
  | { kind: 'after-answer'; selectReply: (candidate: RunTurn) => string | null }

export function selectQuestionReply(
  items: readonly AgentJournalRenderItem[],
  sent: RunTurn
): QuestionReply {
  const ownRows = runTurnRows(items, sent.itemId)
  const root = readQuestionAnswers(ownRows, sent.turn.completedAt)
  if (root.kind !== 'after-answer') {
    return root
  }
  return {
    kind: 'after-answer',
    selectReply: (candidate) => {
      if (
        candidate.turn.state !== 'completed' ||
        candidate.turn.completedAt === undefined ||
        readAgentJournalTurnOutcome(candidate.turn) !== 'success'
      ) {
        return ''
      }
      if (candidate.itemId === sent.itemId) {
        return postAnswerProse(ownRows, candidate.itemId, root.answers)
      }
      const opened = items.find((item) => item.itemId === candidate.itemId)
      const { startedAt } = candidate.turn
      if (
        candidate.turn.originTurnItemId !== sent.itemId ||
        startedAt === undefined ||
        !root.answers.every(({ resolvedAt }) => startedAt > resolvedAt) ||
        !opened ||
        !followsAnswers(opened, root.answers)
      ) {
        return ''
      }
      const scoped = runTurnRows(items, candidate.itemId)
      const wake = readQuestionAnswers(scoped, candidate.turn.completedAt)
      switch (wake.kind) {
        case 'ordinary':
          return postAnswerProse(scoped, candidate.itemId, root.answers)
        case 'unverified':
          return null
        case 'after-answer':
          if (!wake.answers.every(({ item }) => followsAnswers(item, root.answers))) {
            return null
          }
          return (
            postAnswerProse(scoped, candidate.itemId, [...root.answers, ...wake.answers]) || null
          )
      }
    }
  }
}

type SelectQuestionReply = typeof selectQuestionReply

function selectWakeReply(
  items: readonly AgentJournalRenderItem[],
  originalId: string,
  wake: RunTurn
) {
  if (wake.itemId === originalId) {
    return undefined
  }
  const question = selectQuestionReply(items, wake)
  switch (question.kind) {
    case 'ordinary':
      return undefined
    case 'unverified':
      return null
    case 'after-answer':
      return question.selectReply(wake) || null
  }
}

/** How the turn this send started ended. Null while it hasn't. */
export async function readRunTurn(
  host: StructuredSendObservationHost & {
    reads?: Partial<Pick<StructuredAgentSessionHost['reads'], 'readBackgroundWork'>>
  },
  send: BotRunSend,
  signal: AbortSignal,
  options: {
    waitForBackground: boolean
    capExpired: boolean
    selectQuestionReply?: SelectQuestionReply
  }
): Promise<BotTurnEnd | { waitingSince: AgentJournalCursor | undefined } | null> {
  const { waitForBackground, capExpired } = options
  const liveWork = () => host.reads?.readBackgroundWork?.(send.sessionId)
  // Work that ends during the journal read may open a follow-up turn that read missed.
  const liveBefore = waitForBackground ? liveWork() : undefined
  // Omit tool output so long chats do not decode tool payloads while keeping unsettled sends for soleInput.
  const observed = await observeStructuredSend(host, send, { withoutToolOutput: true }, { signal })
  const queued = observed.card !== null
  const { items } = observed.journal
  const placed = structuredAgentSessionSendTurn(observed.journal, send)
  let sent: RunTurn
  switch (placed.kind) {
    case 'unsent':
      return queued ? null : unavailableBotTurn('removed')
    case 'edited':
      return unavailableBotTurn('edited')
    case 'shared':
      // Its prompt is handled in that turn, so the run ends as it does; never with its answer.
      if (!placed.turn) {
        return unavailableBotTurn('shared')
      }
      sent = placed.turn
      break
    case 'pending':
      return null
    case 'refused':
      return {
        outcome: 'failure',
        message: '',
        refused: true,
        ...(placed.rejection ? { refusal: placed.rejection } : {})
      }
    case 'none':
      return unavailableBotTurn('unattributed')
    case 'turn':
      sent = placed
      break
  }
  const shared = placed.kind === 'shared'
  if (sent.turn.state === 'running') {
    return null
  }
  // Cut by its chat's close that it asked for: no verdict, and nothing of the chat left to wait on.
  const verdict = readAgentJournalTurnOutcome(sent.turn)
  const cut = !verdict && chatClosedOnItsOwnTurn(send)
  const outcome = cut ? 'success' : verdict
  // A turn that stops on a question for the user has not finished yet; a failure still ends it.
  if (!cut && outcome === 'success' && (await observed.asking(sent.itemId)) !== null) {
    return null
  }
  if (shared && outcome === 'success') {
    return unavailableBotTurn('shared')
  }
  if (!outcome) {
    return sent.turn.state === 'interrupted'
      ? { outcome: 'failure', message: '', interrupted: true }
      : unavailableBotTurn('unread')
  }
  const ownSuccess = !cut && !shared && outcome === 'success'
  const questionReply = ownSuccess ? options.selectQuestionReply?.(items, sent) : undefined
  if (questionReply?.kind === 'unverified') {
    return unavailableBotTurn('question-result-unverified')
  }
  if (waitForBackground && ownSuccess) {
    const selectReply =
      questionReply?.kind === 'after-answer'
        ? questionReply.selectReply
        : questionReply?.kind === 'ordinary'
          ? (candidate: RunTurn) => selectWakeReply(items, sent.itemId, candidate)
          : undefined
    const resolved = resolveRunBackgroundWork(observed.journal, sent, [liveBefore, liveWork()], {
      capExpired,
      selectReply
    })
    return questionReply?.kind === 'after-answer' &&
      'outcome' in resolved &&
      resolved.outcome === 'success' &&
      resolved.message.trim().length === 0
      ? unavailableBotTurn('question-result-unverified')
      : resolved
  }
  return settledTurnReply(items, sent, { outcome, shared, questionReply })
}

function settledTurnReply(
  items: readonly AgentJournalRenderItem[],
  sent: RunTurn,
  result: { outcome: AgentJournalTurnOutcome; shared: boolean; questionReply?: QuestionReply }
): BotTurnEnd {
  const { outcome, shared, questionReply } = result
  if (questionReply?.kind === 'after-answer') {
    const message = questionReply.selectReply(sent)
    return message ? { outcome, message } : unavailableBotTurn('question-result-unverified')
  }
  const reply = shared ? undefined : structuredAgentSessionTurnReply(items, sent.itemId)
  return {
    outcome,
    message: (outcome === 'success' ? reply?.botProse : undefined) || reply?.prose || '',
    ...(outcome === 'failure'
      ? {
          error: structuredAgentSessionTurnFailureLine(items, sent.itemId),
          providerDetail: structuredAgentSessionTurnFailureDetail(items, sent.itemId)
        }
      : {})
  }
}
