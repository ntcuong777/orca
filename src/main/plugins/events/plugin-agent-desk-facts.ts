import type { AgentStatusIpcPayload } from '../../../shared/agent-status/contracts/agent-status-ipc-payload'
import type { PluginAgentStatusChangedPayload } from '../../../shared/plugins/events/plugin-events'
import type {
  PluginChatFacts,
  PluginUsageLimit
} from '../../../shared/plugins/events/plugin-chat-facts'
import { PLUGIN_WORKSPACE_LABEL_MAX_LENGTH } from '../../../shared/plugins/workers/plugin-host-api'
import type { EnrichedAgentHookEventPayload } from '../../agent-hooks/server/rows/status-row-types'
import { detectTerminalUsageLimit } from '../../runtime/terminal/recovery/terminal-usage-limit-detect'

type StatusRow = EnrichedAgentHookEventPayload & { pluginChat?: PluginChatFacts }

/** A terminal agent's usage limit, by Orca's own detectors. None while Orca may switch the account:
 *  it does that only with automatic switching on, and never for an agent on an SSH host. The row does
 *  not tell whether a spare account exists, so with switching on a limit that stays is not reported. */
function terminalUsageLimit(
  row: StatusRow,
  settings: { automaticAccountSwitching?: boolean } | undefined,
  now: number
): PluginUsageLimit | undefined {
  if (settings?.automaticAccountSwitching === true && !row.connectionId) {
    return undefined
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the detectors read only these row fields.
  const detected = detectTerminalUsageLimit(
    {
      ...row.payload,
      stateStartedAt: row.stateStartedAt,
      turnEndDisposition: row.turnEndDisposition
    } as AgentStatusIpcPayload,
    now
  )
  if (!detected || detected.limit.cause) {
    return undefined
  }
  const { resetsAt } = detected.limit
  return resetsAt === undefined ? {} : { resetsAt }
}

/** Adds the chat ids and the usage limit to `agent.status.changed`; all are optional fields. */
export function withDeskAgentFacts(
  payload: PluginAgentStatusChangedPayload | null,
  row: StatusRow,
  settings: { automaticAccountSwitching?: boolean } | undefined,
  now: number = Date.now()
): PluginAgentStatusChangedPayload | null {
  if (!payload) {
    return null
  }
  const chat = row.pluginChat
  const stopped = payload.mainAgent?.state === 'done' ? payload.mainAgent : undefined
  const usageLimit = !stopped
    ? undefined
    : chat
      ? chat.usageLimit
      : terminalUsageLimit(row, settings, now)
  return {
    ...payload,
    ...(chat
      ? {
          chatSessionId: chat.chatSessionId,
          ...(chat.forkedFromChatSessionId
            ? { forkedFromChatSessionId: chat.forkedFromChatSessionId }
            : {}),
          // A chat view has no terminal to take a title from, so it shows the chat's name.
          ...(chat.conversationName
            ? { title: chat.conversationName.slice(0, PLUGIN_WORKSPACE_LABEL_MAX_LENGTH) }
            : {})
        }
      : {}),
    ...(stopped && usageLimit ? { mainAgent: { ...stopped, usageLimit } } : {})
  }
}
