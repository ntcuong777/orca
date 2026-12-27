import { agentChoiceCliApply } from '../../../agent-launch/choices/agent-choice-cli-apply'
import type { AgentSessionOptionCatalog } from './agent-session-option-catalog-types'

export function isHermesLaunchModelId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._+:@/[\]-]{0,159}$/.test(value)
}

export const HERMES_LAUNCH_OPTION_CATALOG: AgentSessionOptionCatalog = {
  supportsWorkerLaunchPreferences: true,
  models: [],
  modelApply: {
    ...agentChoiceCliApply(
      'hermes',
      [{ kind: 'value', names: ['-m', '--model'], lift: 'separate-and-long-equals' }],
      '--model'
    ),
    // Keep a model named "chat" or "hermes" out of startup-query command detection.
    launchArgs: (value) => [`--model=${String(value)}`]
  }
}
