import { describe, expect, it } from 'vitest'
import type { PluginAgentStatusChangedPayload } from '../../../shared/plugins/events/plugin-events'
import { PLUGIN_EVENT_PAYLOAD_SCHEMAS } from '../../../shared/plugins/events/plugin-events'
import type { AgentSessionStatusSummary } from '../../../shared/agent-session/agent-session-wire'
import {
  structuredPluginChatFacts,
  withPluginUsageLimit
} from '../../../shared/plugins/events/plugin-chat-facts'
import type { EnrichedAgentHookEventPayload } from '../../agent-hooks/server/rows/status-row-types'
import { withDeskAgentFacts } from './plugin-agent-desk-facts'

const NOW = Date.parse('2026-12-24T10:00:00Z')
const EVENT: PluginAgentStatusChangedPayload = {
  workspaceId: 'wt-1',
  paneKey: 'p',
  state: 'done',
  receivedAt: NOW,
  mainAgent: { state: 'done', outcome: 'failure', stateStartedAt: NOW }
}

const terminalRow = (message: string, extra: object = {}) =>
  ({
    paneKey: 'p',
    connectionId: null,
    receivedAt: NOW,
    stateStartedAt: NOW,
    payload: {
      state: 'done',
      agentType: 'claude',
      mainAgent: {
        state: 'done',
        outcome: 'failure',
        stateStartedAt: NOW,
        failure: { error: 'rate_limit', message }
      }
    },
    ...extra
  }) as unknown as EnrichedAgentHookEventPayload

const LIMIT = "You've hit your limit · resets 5pm (UTC)"

describe('usage limit on agent.status.changed', () => {
  it('names a real limit with its reset time', () => {
    const event = withDeskAgentFacts(EVENT, terminalRow(LIMIT), {}, NOW)
    expect(event?.mainAgent?.usageLimit).toEqual({ resetsAt: Date.parse('2026-12-24T17:00:00Z') })
    expect(PLUGIN_EVENT_PAYLOAD_SCHEMAS['agent.status.changed'].parse(event)).toEqual(event)
  })

  it('says nothing for a rate limit that is no usage limit', () => {
    const event = withDeskAgentFacts(EVENT, terminalRow('Too many requests'), {}, NOW)
    expect(event?.mainAgent).toEqual(EVENT.mainAgent)
  })

  it('leaves a local limit to Orca while it switches accounts, but not one on an SSH host', () => {
    const settings = { automaticAccountSwitching: true }
    const local = withDeskAgentFacts(EVENT, terminalRow(LIMIT), settings, NOW)
    const remote = withDeskAgentFacts(
      EVENT,
      terminalRow(LIMIT, { connectionId: 'ssh' }),
      settings,
      NOW
    )
    expect(local?.mainAgent?.usageLimit).toBeUndefined()
    expect(remote?.mainAgent?.usageLimit).toBeDefined()
  })

  it('carries a chat view fork, its name and its limit', () => {
    const summary = {
      sessionId: 'sess-child',
      forkedFrom: { sessionId: 'sess-parent' },
      conversationName: 'Login page'
    } as AgentSessionStatusSummary
    const row = terminalRow(LIMIT, {
      ...structuredPluginChatFacts(withPluginUsageLimit(summary, { resetsAt: undefined }, false))
    })
    const event = withDeskAgentFacts(EVENT, row, {}, NOW)
    expect(event).toMatchObject({
      chatSessionId: 'sess-child',
      forkedFromChatSessionId: 'sess-parent',
      title: 'Login page',
      mainAgent: { usageLimit: {} }
    })
  })

  it('marks a chat view limit only when Orca has no continue planned', () => {
    const cut = { resetsAt: 5 }
    const summary = (state?: string) =>
      ({
        sessionId: 's',
        ...(state ? { usageLimitContinue: { turnItemId: 't', resetsAt: 5, state } } : {})
      }) as AgentSessionStatusSummary
    const marked = (state: string | undefined, hold: boolean | string = false) =>
      withPluginUsageLimit(summary(state), cut, hold).pluginUsageLimit
    expect(marked('off')).toEqual({ resetsAt: 5 })
    expect(marked('cancelled')).toEqual({ resetsAt: 5 })
    expect(marked('scheduled')).toBeUndefined()
    expect(marked(undefined)).toBeUndefined()
    expect(marked('off', 'moved')).toBeUndefined()
  })
})
