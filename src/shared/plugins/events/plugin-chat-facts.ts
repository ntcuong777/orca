import type { AgentSessionStatusSummary } from '../../agent-session/agent-session-wire'

/** A usage limit that stopped the main agent and that Orca will not go past by itself. */
export type PluginUsageLimit = { resetsAt?: number }

/** What a chat view knows about its chat and plugins may hear; it rides the status event. */
export type PluginChatFacts = {
  chatSessionId: string
  forkedFromChatSessionId?: string
  conversationName?: string
  usageLimit?: PluginUsageLimit
}

type LimitedSummary = AgentSessionStatusSummary & { pluginUsageLimit?: PluginUsageLimit }

/** Marks a status summary whose limit Orca leaves alone: it has no continue planned and moves no
 *  account. A cut with a reset time but no published plan still waits for Orca, so it is not marked. */
export function withPluginUsageLimit(
  summary: AgentSessionStatusSummary,
  cut: { resetsAt?: number; signedOut?: unknown; switchOnly?: unknown } | null | undefined,
  switchHold: boolean | string
): LimitedSummary {
  const planned = summary.usageLimitContinue
  if (
    !cut ||
    switchHold !== false ||
    cut.signedOut !== undefined ||
    cut.switchOnly ||
    planned?.state === 'scheduled' ||
    (!planned && cut.resetsAt !== undefined)
  ) {
    return summary
  }
  const resetsAt = planned?.resetsAt ?? cut.resetsAt
  return { ...summary, pluginUsageLimit: resetsAt === undefined ? {} : { resetsAt } }
}

/** The chat facts of a status row, spread onto the event the row emits. */
export function structuredPluginChatFacts(summary: LimitedSummary): {
  pluginChat: PluginChatFacts
} {
  return {
    pluginChat: {
      chatSessionId: summary.sessionId,
      ...(summary.forkedFrom ? { forkedFromChatSessionId: summary.forkedFrom.sessionId } : {}),
      ...(summary.conversationName ? { conversationName: summary.conversationName } : {}),
      ...(summary.pluginUsageLimit ? { usageLimit: summary.pluginUsageLimit } : {})
    }
  }
}
