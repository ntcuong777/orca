// A bot automation run's turn: started before its prompt is sent, it ends when the run's own turn does.
import { randomUUID } from 'node:crypto'
import type { AgentJournalCursor } from '../../shared/agent-session/journal/agent-session-journal-identity'
import { compareAgentJournalItems } from '../../shared/agent-session/journal/agent-session-journal-position'
import { isRootAgentJournalItem } from '../../shared/agent-session/journal/agent-session-journal-producer'
import type { AgentJournalTurnOutcome } from '../../shared/agent-status/lifecycle/agent-turn-outcome'
import type {
  AgentJournalRenderItem,
  AgentJournalSubmission,
  AgentJournalTurnLifecycle
} from '../../shared/agent-session/journal/agent-session-journal-types'
import { structuredAgentSessionTurnReply } from '../../shared/agent-session/requests/structured-agent-session-turn-reply'
import {
  structuredAgentSessionTurnFailureDetail,
  structuredAgentSessionTurnFailureLine
} from '../../shared/agent-session/requests/structured-agent-session-turn-failure'
import { structuredAgentSessionSendTurn } from '../../shared/structured-agent-session-send-turn'
import {
  readAgentJournalTurn,
  readAgentJournalTurnOutcome
} from '../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import type { AgentSessionSubscribeEvent } from '../../shared/agent-session/agent-session-wire'
import { newestOpenStructuredAgentSessionAsyncQuestion } from '../../shared/agent-session/view/structured-agent-session-async-questions'
import type { StructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-host'
import { createKeyedTrailingEdgeCoalescer } from '../runtime/client/events/keyed-trailing-edge-coalescer'
import { observeStructuredSend } from '../native-chat/agent-session-wire/delivery/structured-agent-session-send-observation'
import type { BackgroundRunPower } from './automations/bot-background-run'
import { createBackgroundWait, resolveRunBackgroundWork } from './bot-run-background-work'
import { followCarriedSend } from './bot-run-send-follow'
import { chatClosedOnItsOwnTurn, watchChatClosingOnItsOwnTurn } from './bot-run-chat-own-close'

/** Why a run has no result of its own (result_unavailable). */
export type BotRunUnavailable =
  /** Its queued message left the queue before it went. */
  | 'removed'
  /** Its queued message was edited before it went, so the answer is to another prompt. */
  | 'edited'
  /** Another message went, or may have gone, into the turn that answered it. */
  | 'shared'
  /** No turn can be told as its own. */
  | 'unattributed'
  /** Its turn's end could not be read. */
  | 'unread'
  /** Its question has no verified result for the run. */
  | 'question-result-unverified'

export type BotTurnEnd =
  | {
      outcome: AgentJournalTurnOutcome
      message: string
      error?: string
      /** The provider's redacted words behind a failed turn. */
      providerDetail?: string
      /** Why the agent refused the prompt before any turn, such as a failed start. */
      refusal?: AgentJournalSubmission['rejection']
      /** True when the send was rejected before opening any turn. */
      refused?: true
      /** Run-owned background work outlasted the awake-time wait cap; settled with latest prose. */
      backgroundTimedOut?: true
      /** Its turn was cut before recording an outcome, as when its agent exits with Orca. */
      interrupted?: true
    }
  | { unavailable: BotRunUnavailable }

/** The message a run sent, which names the turn it started, and its body's fingerprint, which a
 *  queued card keeps until it is edited. */
export type BotRunSend = {
  sessionId: string
  clientMessageId: string
  fingerprint: string
}

export type BotTurnWatch = {
  /** Follows the prompt to its turn's end, updating send in place if the queue moves to a new Home. */
  next(send: BotRunSend): Promise<BotTurnEnd>
  dispose(): void
}

type BotTurnHost = Pick<
  StructuredAgentSessionHost,
  'subscribeTurnCompletions' | 'subscribe' | 'journalReads' | 'currentWork'
> & {
  reads?: Partial<
    Pick<StructuredAgentSessionHost['reads'], 'readBackgroundWork' | 'subscribeBackgroundWork'>
  >
}

/** Streaming changes the journal many times a second; the run re-reads it once it settles. */
const JOURNAL_WAKE = { flushMs: 300, maxWaitMs: 2_000 }

const unavailable = (reason: BotRunUnavailable): BotTurnEnd => ({ unavailable: reason })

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

function selectQuestionReply(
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
async function readRunTurn(
  host: BotTurnHost,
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
      return queued ? null : unavailable('removed')
    case 'edited':
      return unavailable('edited')
    case 'shared':
      // Its prompt is handled in that turn, so the run ends as it does; never with its answer.
      if (!placed.turn) {
        return unavailable('shared')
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
      return unavailable('unattributed')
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
    return unavailable('shared')
  }
  if (!outcome) {
    return sent.turn.state === 'interrupted'
      ? { outcome: 'failure', message: '', interrupted: true }
      : unavailable('unread')
  }
  const questionReply =
    !cut && !shared && outcome === 'success'
      ? options.selectQuestionReply?.(items, sent)
      : undefined
  if (questionReply?.kind === 'unverified') {
    return unavailable('question-result-unverified')
  }
  if (waitForBackground && !shared && !cut && outcome === 'success') {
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
      ? unavailable('question-result-unverified')
      : resolved
  }
  if (questionReply?.kind === 'after-answer') {
    const message = questionReply.selectReply(sent)
    return message ? { outcome, message } : unavailable('question-result-unverified')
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

function batchWorkSignature(
  fields: Pick<
    Extract<AgentSessionSubscribeEvent, { type: 'batch' }>,
    'latestTurn' | 'actionablePromptIds' | 'working'
  >
): string | undefined {
  if (
    fields.latestTurn === undefined &&
    fields.actionablePromptIds === undefined &&
    fields.working === undefined
  ) {
    return undefined
  }
  return JSON.stringify([
    fields.latestTurn ?? null,
    fields.actionablePromptIds ?? null,
    fields.working ?? null
  ])
}

/** Output-only batches with unchanged turn/prompt state cannot change a send's placement or end. */
function batchChangesTurnEvidence(
  event: Extract<AgentSessionSubscribeEvent, { type: 'batch' }>,
  workChanged: boolean
): boolean {
  if (!event.batch || event.queuedMessages !== undefined || workChanged) {
    return true
  }
  const { items, submissions, removedItemIds } = event.batch
  return (
    Boolean(submissions?.length) ||
    Boolean(removedItemIds?.length) ||
    items.some(({ body }) =>
      body.kind === 'message'
        ? body.role === 'user'
        : body.kind === 'approval' ||
          body.kind === 'question' ||
          readAgentJournalTurn(body) !== null
    )
  )
}

type WatchOptions = {
  waitForBackgroundWork?: boolean
  power?: Pick<BackgroundRunPower, 'awakeNow'>
  backgroundWaitLimitMs?: number
}

/** Started before the prompt is sent, so a turn that ends before its session id is known still
 *  counts. The run re-reads its turn at each turn end and journal change in its session: in a busy
 *  Chat other turns end first, and a turn end is announced only once no queued send is owed. */
export function watchBotTurnEnds(host: BotTurnHost, options?: WatchOptions): BotTurnWatch {
  return followCarriedSend(host, () => watchSession(host, options))
}

export function watchBotAutomationTurnEnds(host: BotTurnHost): BotTurnWatch {
  const questionReply =
    process.env.ORCA_BOT_ANSWER_RECOVERY === '1' ? selectQuestionReply : undefined
  return followCarriedSend(host, () =>
    watchSession(host, { waitForBackgroundWork: true }, questionReply)
  )
}

function watchSession(
  host: BotTurnHost,
  options?: WatchOptions,
  questionReply?: SelectQuestionReply
): BotTurnWatch {
  const waitForBackground = options?.waitForBackgroundWork === true
  const bgLimitMs = options?.backgroundWaitLimitMs ?? 30 * 60 * 1000
  const turnEnds = new Map<string, number>()
  const abort = new AbortController()
  let ended = false
  let wake = (): void => {}
  let disposeJournal = (): void => {}
  const stopped = () => new Error('Orca stopped watching this run before it reported completion.')
  const unsubscribeCompletions = host.subscribeTurnCompletions({
    id: `bot-run:${randomUUID()}`,
    emit: (event) => {
      if (event.type === 'end') {
        ended = true
        abort.abort(stopped())
        disposeJournal()
      } else if (event.type === 'completion') {
        const { sessionId } = event.completion
        turnEnds.set(sessionId, (turnEnds.get(sessionId) ?? 0) + 1)
      } else {
        return
      }
      wake()
    }
  })
  const dispose = (): void => {
    ended = true
    abort.abort(stopped())
    turnEnds.clear()
    disposeJournal()
    wake()
    unsubscribeCompletions()
  }
  return {
    dispose,
    next: async (send) => {
      if (ended) {
        throw stopped()
      }
      watchChatClosingOnItsOwnTurn(send, abort.signal)
      let changes = 0
      let lastWorkSignature: string | undefined
      const journalChanged = createKeyedTrailingEdgeCoalescer(() => {
        changes += 1
        wake()
      }, JOURNAL_WAKE)
      const bgWait = createBackgroundWait(host.reads?.subscribeBackgroundWork, send.sessionId, {
        enabled: waitForBackground,
        limitMs: bgLimitMs,
        power: options?.power,
        onClear: (waiting) => !ended && ((changes += 1), waiting && wake()),
        onExpire: () => !ended && ((changes += 1), wake())
      })
      disposeJournal = () => (journalChanged.dispose(), bgWait.stop())
      // Without it the run still wakes at turn ends.
      const unsubscribe = await host
        .subscribe({
          id: `bot-run:${randomUUID()}`,
          sessionId: send.sessionId,
          emit: (event) => {
            if (ended) {
              return
            }
            if (event.type === 'snapshot' || event.type === 'reset') {
              lastWorkSignature = event.page ? batchWorkSignature(event.page) : undefined
              journalChanged.schedule(send.sessionId)
              return
            }
            if (event.type === 'batch') {
              const signature = batchWorkSignature(event)
              const workChanged = signature !== undefined && signature !== lastWorkSignature
              if (signature !== undefined) {
                lastWorkSignature = signature
              }
              if (batchChangesTurnEvidence(event, workChanged)) {
                journalChanged.schedule(send.sessionId)
              }
            }
          }
        })
        .catch(() => () => {})
      disposeJournal = () => {
        disposeJournal = () => {}
        journalChanged.dispose()
        bgWait.stop()
        unsubscribe()
      }
      const seen = () => (turnEnds.get(send.sessionId) ?? 0) + changes
      try {
        while (!ended) {
          const before = seen()
          // A journal that can't be read can't tell which turn was the run's.
          const end = await readRunTurn(host, send, abort.signal, {
            waitForBackground,
            capExpired: bgWait.expired(),
            selectQuestionReply: questionReply
          }).catch(() => unavailable('unread'))
          if (end && 'waitingSince' in end) {
            bgWait.arm(end.waitingSince)
          } else if (end && !ended) {
            return end
          }
          while (!ended && seen() === before) {
            await new Promise<void>((resolve) => (wake = resolve))
          }
        }
        throw stopped()
      } finally {
        dispose()
      }
    }
  }
}
