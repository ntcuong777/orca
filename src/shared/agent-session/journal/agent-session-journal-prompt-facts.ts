// FORK(prompt-whole-command): what a prompt says beside its title, for a reader outside Orca.
import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

export type AgentJournalPromptToolCall = {
  /** The provider's id of the call, when it gives one. */
  id?: string
  /** The call's raw input as JSON; null means the agent gave no command. */
  inputJson: string | null
}

export type AgentJournalPromptAgentWords = {
  /** The agent's own last words of this turn before the prompt. */
  text: string
  /** Another step finished between these words and the prompt. */
  stepSince: boolean
}

export type AgentJournalPromptCut = {
  /** The path of the cut value in the prompt, such as `detail` or `options[2].label`. */
  field: string
  unit: 'bytes' | 'characters' | 'entries'
  kept: number
  total: number
}

/** What an approval carries beside the fields older clients draw. */
export type AgentJournalPromptFacts = {
  toolCall?: AgentJournalPromptToolCall
  /** The title is the agent's own words. */
  titleByAgent?: true
  agentWords?: AgentJournalPromptAgentWords
  cuts?: AgentJournalPromptCut[]
}

const cuts = lazyZodSchema(() =>
  z
    .array(z.object({ field: z.string(), unit: z.string(), kept: z.number(), total: z.number() }))
    .optional()
)

export const agentJournalPromptFactFields = {
  toolCall: lazyZodSchema(() =>
    z.object({ id: z.string().optional(), inputJson: z.string().nullable() }).optional()
  ),
  titleByAgent: lazyZodSchema(() => z.literal(true).optional()),
  agentWords: lazyZodSchema(() =>
    z.object({ text: z.string(), stepSince: z.boolean() }).optional()
  ),
  cuts
}

export const agentJournalPromptCutsField = { cuts }

const INVISIBLE_ONLY = /^[\s\p{Cc}\p{Default_Ignorable_Code_Point}]*$/u

function namesNothing(value: unknown): boolean {
  if (value === null || value === undefined) {
    return true
  }
  if (typeof value === 'string') {
    return INVISIBLE_ONLY.test(value)
  }
  return typeof value === 'object' && Object.values(value).every(namesNothing)
}

/** A call's input as JSON, or null when it names nothing to run. */
export function promptInputJson(input: unknown): string | null {
  return namesNothing(input) ? null : (JSON.stringify(input) ?? null)
}

/** The cut of a text held to `limit` UTF-16 code units, or null when it fits. */
export function promptCharacterCut(
  field: string,
  value: string,
  limit: number
): AgentJournalPromptCut | null {
  return value.length > limit
    ? { field, unit: 'characters', kept: limit, total: value.length }
    : null
}

/** Adds cuts to a prompt. A field's first record stays, because it holds the real size. */
export function withPromptCuts<T extends { cuts?: AgentJournalPromptCut[] }>(
  body: T,
  found: readonly (AgentJournalPromptCut | null)[]
): T {
  const held = body.cuts ?? []
  const added = found.filter(
    (cut): cut is AgentJournalPromptCut =>
      cut !== null && !held.some((earlier) => earlier.field === cut.field)
  )
  return added.length === 0 ? body : { ...body, cuts: [...held, ...added] }
}
