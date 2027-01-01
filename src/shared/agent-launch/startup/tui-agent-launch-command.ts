// FORK(desk-hermes-model) begin: Validate model IDs at command construction
import { isHermesLaunchModelId } from '../../agent-session/options/catalog-providers/agent-session-option-catalog-hermes'
// FORK(desk-hermes-model) end
import { uniqueSourceArgValue } from '../choices/agent-choice-args'
import { getAgentResumeLaunchModelArgs } from './agent-resume-argv'
import {
  removeOverriddenAgentSessionArgs,
  resolveAgentSessionOptionLaunch,
  type AgentLaunchOptionInputs
} from '../../agent-session/options/launch/agent-session-option-launch'
// FORK(desk-hermes-model) begin: Session input preparation owns the Antigravity effort cleanup
// was: import { isAntigravityDashLeveledModel, removeAntigravityEffortArgs } from '../../agent-session/options/catalog-providers/agent-session-option-catalog-antigravity'
import { isAntigravityDashLeveledModel } from '../../agent-session/options/catalog-providers/agent-session-option-catalog-antigravity'
// FORK(desk-hermes-model) end
import type { SessionOptionValue } from '../../native-chat/input/native-chat-session-options'
import { insertBeforeAgentArgTerminator } from '../../agent-session/options/launch/agent-session-option-agent-args'
import { getTuiAgentLaunchCommand, TUI_AGENT_CONFIG } from '../catalog/tui-agent-config'
import {
  quoteStartupArg,
  tokenizeStartupCommand,
  typedStartupArgQuoter,
  type AgentStartupShell
} from './tui-agent-startup-shell'
import type { TuiAgent } from '../catalog/tui-agent'
import { OPENCODE_STARTUP_EFFORT_ENV } from './opencode-startup-prompt'
import {
  STARTUP_UPDATE_PROMPT_SUPPRESSION_ARGS,
  STARTUP_UPDATE_PROMPT_SUPPRESSION_ENV
} from './agent-startup-update-prompt'
import { applyAntigravityAgentViewSuppression } from './antigravity-agent-view-args'

// Why not win32: Codex there reads console input records and needs its burst for pastes (windowsInputRecordPasteNewline).
// Elsewhere Orca's terminals bracket every paste, so the burst can only misread relayed typing (#34496).
function agentTerminalInputArgs(
  agent: TuiAgent,
  platform: NodeJS.Platform | null
): readonly string[] {
  return agent === 'codex' && platform !== null && platform !== 'win32'
    ? ['-c', 'disable_paste_burst=true']
    : []
}

function isCodexExecutable(token: string | undefined): boolean {
  const basename = token?.split(/[\\/]/).pop()?.toLowerCase()
  return basename !== undefined && /^codex(?:\.(?:exe|cmd|bat|ps1))?$/.test(basename)
}

/** Appends the per-launch terminal input flags to a recorded agent command. */
export function withAgentTerminalInputArgs(
  command: string,
  agent: TuiAgent,
  /** OS that runs the agent; null when the host has not reported it. */
  platform: NodeJS.Platform | null,
  shell: AgentStartupShell
): string {
  const inputArgs = agentTerminalInputArgs(agent, platform)
  const tokens = tokenizeStartupCommand(command, shell)
  // Why: only a lone Codex invocation is safe; a wrapper may not forward -c, a compound line would
  // hand it to another command, and the command may already set it or end its options with `--`.
  return inputArgs.length &&
    !/[;&|<>`$()\n]/.test(command) &&
    tokens.ok &&
    isCodexExecutable(tokens.tokens[0]) &&
    !command.includes('disable_paste_burst') &&
    !tokens.tokens.includes('--')
    ? `${command} ${inputArgs.map((arg) => quoteStartupArg(arg, shell)).join(' ')}`
    : command
}

export const AGENT_COMMAND_OVERRIDE_CONFLICT =
  'Agent command override conflicts with the requested launch preferences. Remove model, effort or permission flags from the command override.'

export type ResolvedAgentLaunchCommand =
  | {
      ok: true
      command: string
      resumeLaunch: { agentCommand: string; agentArgs?: string }
      appliedSessionOptions: Record<string, SessionOptionValue>
      startupEnv?: Readonly<Record<string, string>>
    }
  | { ok: false; error: string }

export function resolveAgentLaunchCommand(
  args: AgentLaunchOptionInputs & {
    agent: TuiAgent
    cmdOverrides: Partial<Record<TuiAgent, string>>
    platform: NodeJS.Platform
    shell: AgentStartupShell
    agentArgs?: string | null
    isRemote?: boolean
    /** Launch-only, like session options: a resumed session must not inherit it. */
    suppressStartupUpdatePrompt?: boolean
    /** Launch-only: disable agy's Agent View on Start so post-start prompts land in the composer. */
    suppressAntigravityAgentView?: boolean
    /** OS that runs the agent when `platform` only picks quoting; null when unreported. */
    agentHostPlatform?: NodeJS.Platform | null
  }
): ResolvedAgentLaunchCommand {
  const override = args.cmdOverrides[args.agent]
  // FORK(desk-hermes-model) begin: Require a safe model ID and the built-in launcher
  const hermesModel = args.agent === 'hermes' ? args.sessionOptions?.model : undefined
  if (hermesModel !== undefined && !isHermesLaunchModelId(hermesModel)) {
    return { ok: false, error: 'Invalid Hermes model ID.' }
  }
  if (hermesModel !== undefined && override) {
    return { ok: false, error: 'A Hermes model requires the built-in launch command.' }
  }
  // FORK(desk-hermes-model) end
  const command =
    override ||
    getTuiAgentLaunchCommand(TUI_AGENT_CONFIG[args.agent], args.platform, {
      isRemote: args.isRemote
    })
  const suppressionArgs = args.suppressStartupUpdatePrompt
    ? (STARTUP_UPDATE_PROMPT_SUPPRESSION_ARGS[args.agent] ?? [])
    : []
  const prefixSuppressionArgs = args.agent === 'aider' ? [] : suppressionArgs
  const launchHead = withAgentTerminalInputArgs(
    prefixSuppressionArgs.length
      ? `${command} ${prefixSuppressionArgs.map((arg) => quoteStartupArg(arg, args.shell)).join(' ')}`
      : command,
    args.agent,
    args.agentHostPlatform === undefined ? args.platform : args.agentHostPlatform,
    args.shell
  )
  const trailingTokens = args.agentArgs?.trim()
    ? tokenizeStartupCommand(args.agentArgs.trim(), args.shell)
    : { ok: true as const, tokens: [], spans: [] }
  if (!trailingTokens.ok) {
    return { ok: false, error: `CLI arguments are invalid: ${trailingTokens.error}` }
  }
  const modelContext =
    args.sessionOptions && !args.sessionOptions.model && args.agentArgs
      ? uniqueSourceArgValue(args.agent, args.agentArgs, 'model')
      : undefined
  const effortContext =
    args.agentArgs && isAntigravityDashLeveledModel(args.agent, args.sessionOptions?.model)
      ? uniqueSourceArgValue(args.agent, args.agentArgs, 'effort')
      : undefined
  const resolvedOptions = resolveAgentSessionOptionLaunch(
    args.agent,
    args.sessionOptions,
    args.sessionOptionsOverrideAgentArgs ? [] : trailingTokens.tokens,
    !args.sessionOptionsOverrideAgentArgs,
    trailingTokens.tokens,
    modelContext,
    effortContext,
    args.listedEfforts
  )
  // FORK(desk-hermes-model) begin: Refuse a model choice that cannot reach Hermes
  if (hermesModel !== undefined && resolvedOptions.appliedValues.model !== hermesModel) {
    return { ok: false, error: 'Could not apply the requested Hermes model.' }
  }
  // FORK(desk-hermes-model) end
  if (override && args.sessionOptionsOverrideAgentArgs) {
    const overrideTokens = tokenizeStartupCommand(override, args.shell)
    if (!overrideTokens.ok) {
      return { ok: false, error: `Agent command override is invalid: ${overrideTokens.error}` }
    }
    const commandOverrideOptions = resolveAgentSessionOptionLaunch(
      args.agent,
      args.sessionOptions,
      overrideTokens.tokens,
      false,
      overrideTokens.tokens,
      modelContext,
      effortContext,
      args.listedEfforts
    )
    if (
      Object.entries(resolvedOptions.appliedValues).some(
        ([key, value]) => commandOverrideOptions.appliedValues[key] !== value
      )
    ) {
      return { ok: false, error: AGENT_COMMAND_OVERRIDE_CONFLICT }
    }
  }
  const rawTokens = trailingTokens.tokens
  const keptTokens = args.sessionOptionsOverrideAgentArgs
    ? removeOverriddenAgentSessionArgs(args.agent, resolvedOptions.appliedValues, rawTokens)
    : rawTokens
  const quoteArg = typedStartupArgQuoter(args.agentArgs ?? '', args.shell)
  const render = (tokens: readonly string[]): string => tokens.map(quoteArg).join(' ')
  const withArgs = (suffix: string, head = command): string => (suffix ? `${head} ${suffix}` : head)
  const initialTokens = args.sessionOptionsOverrideAgentArgs
    ? insertBeforeAgentArgTerminator(args.agent, keptTokens, resolvedOptions.args)
    : [...resolvedOptions.args, ...keptTokens]
  // Aider's last boolean flag wins, even over configured --check-update.
  const baseLaunchTokens =
    args.agent === 'aider'
      ? insertBeforeAgentArgTerminator(args.agent, initialTokens, suppressionArgs)
      : initialTokens
  const launchTokens = applyAntigravityAgentViewSuppression(
    args.agent,
    baseLaunchTokens,
    override,
    args.shell,
    args.suppressAntigravityAgentView
  )
  // Claude resumes keep the launch model; agy also keeps its composed --effort so restart preserves effort.
  const resumeOptionArgs = [
    ...getAgentResumeLaunchModelArgs(args.agent, resolvedOptions.args),
    ...(resolvedOptions.permissionArgs ?? [])
  ]
  const resumeArgs = render(
    insertBeforeAgentArgTerminator(args.agent, keptTokens, resumeOptionArgs)
  )
  const effort = args.sessionOptions?.effort
  const startupEnv = {
    ...(args.suppressStartupUpdatePrompt ? STARTUP_UPDATE_PROMPT_SUPPRESSION_ENV[args.agent] : {}),
    ...(args.agent === 'opencode' &&
    typeof effort === 'string' &&
    resolvedOptions.appliedValues.model !== undefined
      ? { [OPENCODE_STARTUP_EFFORT_ENV]: effort }
      : {})
  }
  return {
    ok: true,
    command: withArgs(render(launchTokens), launchHead),
    resumeLaunch: {
      agentCommand: withArgs(resumeArgs),
      ...(keptTokens.length !== rawTokens.length ||
      keptTokens.some((token, index) => token !== rawTokens[index]) ||
      resolvedOptions.permissionArgs ||
      resumeOptionArgs.length > 0
        ? { agentArgs: resumeArgs }
        : {})
    },
    appliedSessionOptions: resolvedOptions.appliedValues,
    ...(Object.keys(startupEnv).length > 0 ? { startupEnv } : {})
  }
}

// FORK(desk-hermes-model) begin: Move terminalSessionOptionInputs and its imports to keep the planner within budget
export { terminalSessionOptionInputs } from './terminal-session-option-inputs'
// FORK(desk-hermes-model) end
