// A bot automation run's turn: started before its prompt is sent, it ends when the run's own turn does.
import { waitForPromiseWithSignal } from '#shared/concurrency/abort-signal-reason'
import { randomUUID } from 'node:crypto'
import type { AgentJournalTurnOutcome } from '#shared/agent-status/lifecycle/agent-turn-outcome'
import type { AgentJournalSubmission } from '#shared/agent-session/journal/agent-session-journal-types'
import { readAgentJournalTurn } from '#shared/agent-session/lifecycle/records/agent-session-turn-record'
import type { AgentSessionSubscribeEvent } from '#shared/agent-session/agent-session-wire'
import type { StructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { createKeyedTrailingEdgeCoalescer } from '../../runtime/client/events/keyed-trailing-edge-coalescer'
import type { BackgroundRunPower } from '../automations/bot-background-run'
import { createBackgroundWait } from './bot-run-background-work'
import {
  createLimitFollower,
  type LimitContinuationHost
} from '../../automations/observation/limit-continuation'
import { followCarriedSend } from './bot-run-send-follow'
import { readRunTurn, selectQuestionReply, unavailableBotTurn } from './bot-run-turn-read'
import { watchChatClosingOnItsOwnTurn } from './bot-run-chat-own-close'

/** Why a run has no result of its own (result_unavailable). */
export type BotRunUnavailable =
  /** Its queued message left the queue before it went. */
  | 'removed'
  /** Group Stop returned its unsent message to the queue. */
  | 'stopped'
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

export type BotTurnEnd = { followedLimit?: true } & (
  | {
      outcome: AgentJournalTurnOutcome
      turnItemId?: string
      shared?: boolean
      message: string
      /** The answer with its visual directives, for a place that draws the run's pages. */
      messageWithPages?: string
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
)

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
  followsLimit?: LimitContinuationHost
  power?: Pick<BackgroundRunPower, 'awakeNow'>
  backgroundWaitLimitMs?: number
}

/** Started before the prompt is sent, so a turn that ends before its session id is known still
 *  counts. The run re-reads its turn at each turn end and journal change in its session: in a busy
 *  Chat other turns end first, and a turn end is announced only once no queued send is owed. */
export function watchBotTurnEnds(host: BotTurnHost, options?: WatchOptions): BotTurnWatch {
  return followCarriedSend(host, () => watchSession(host, options))
}

export function watchBotAutomationTurnEnds(
  host: BotTurnHost & LimitContinuationHost
): BotTurnWatch {
  const questionReply =
    process.env.ORCA_BOT_ANSWER_RECOVERY === '1' ? selectQuestionReply : undefined
  return followCarriedSend(host, () =>
    watchSession(host, { waitForBackgroundWork: true, followsLimit: host }, questionReply)
  )
}

function watchSession(
  host: BotTurnHost,
  options?: WatchOptions,
  questionReply?: typeof selectQuestionReply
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
      let undecidedIn: string | undefined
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
        stopLimit?.()
        unsubscribe()
      }
      const followed = options?.followsLimit
      const limit = followed && createLimitFollower(followed, send.sessionId)
      let shared = false
      const stopLimit = followed?.usageLimitContinue.onDispositionChange((id) => {
        if (!id || id === send.sessionId) {
          changes += 1
          wake()
        }
      })
      const seen = () => (turnEnds.get(send.sessionId) ?? 0) + changes
      try {
        while (!ended) {
          const before = seen()
          // A journal that can't be read can't tell which turn was the run's.
          const end = await readRunTurn(host, send, abort.signal, {
            waitForBackground,
            capExpired: bgWait.expired(),
            undecidedIn,
            selectQuestionReply: questionReply
          }).catch(() => unavailableBotTurn('unread'))
          if (end && 'waitingSince' in end) {
            bgWait.arm(end)
            undecidedIn = end.undecidedIn
          } else if (end && !ended) {
            const next =
              limit && 'outcome' in end && end.outcome === 'failure'
                ? await waitForPromiseWithSignal(
                    limit.after(end.turnItemId, send.clientMessageId),
                    abort.signal
                  )
                : null
            if (limit && (ended || before !== seen())) {
              continue
            }
            if (next && next !== 'waiting') {
              shared ||= 'shared' in end && end.shared === true
              const { clientMessageId, payloadFingerprint: fingerprint } = next
              send = { ...send, clientMessageId, fingerprint }
              bgWait.restart()
              continue
            }
            if (next !== 'waiting') {
              const result =
                shared && 'outcome' in end
                  ? end.outcome === 'success'
                    ? unavailableBotTurn('shared')
                    : { ...end, shared, message: '' }
                  : end
              return limit?.followed ? { ...result, followedLimit: true } : result
            }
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
