import { PLUGIN_HOOK_SPECS } from '../../../../shared/plugins/events/plugin-hook-payloads'
import { physicalWorkspaceOf } from '../../../../shared/workspace/identity/person-workspace-key'
// FORK(desk-hooks) begin: restores are asked about too
// was: import { isRestoreSpawnIntent } from '../../../../shared/terminal/pty/admission/spawn-admission-contract'
import { agentLaunchHookKind, type AgentLaunchHookStart } from './spawn-agent-launch-hook-facts'
// FORK(desk-hooks) end
import type { TuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent'
import { workspaceKindForWorktreeId } from '../../../../shared/agent-launch/contracts/workspace-launch-kind'
import { pluginHookWanted, runPluginHook } from '../../../plugins/hooks/plugin-hook-dispatch'
import { assertLegacyAiVaultResumeCommandAllowed } from '../../../ai-vault/structured-sessions/structured-session-ownership'
import { addWslEnvKeys } from '../../../../shared/shell/wsl/wsl-env'
import { isWslUncPath } from '../../../../shared/file-access/wsl-paths'
import { splitWorktreeIdForFilesystem } from '../../../../shared/worktree/id'
import { isWslShellName } from '../../../../shared/shell/launch/local-windows-terminal-runtime'
import type { ChatHostRuntime } from '../../../runtime/session-tabs/chat/structured-chat-host-contract'
import { getWslContextFromWorktreeId } from '../../../providers/local-pty/local-pty-launch-context'

type AgentSpawnArgs = {
  launchAgent?: TuiAgent
  command?: string
  cwd?: string
  shellOverride?: string
  connectionId?: string | null
  env?: Record<string, string>
  worktreeId?: string
  preAllocatedHandle?: string
  spawnIntent?: unknown
  resumeOrigin?: unknown
  resumeProviderSession?: unknown
  // FORK(desk-hooks) begin: restores are asked about too
} & AgentLaunchHookStart
// FORK(desk-hooks) end

/**
 * `agent.launch.before` at the one place every agent terminal starts (window, runtime, CLI,
 * automation, orchestration), before the spawn goes to its host, so SSH, WSL and daemon terminals
 * are decided on this Orca. Restores and resumes are not launches. Throws PluginHookDeniedError.
 */
export async function applyAgentLaunchPluginHook<Args extends AgentSpawnArgs>(
  args: Args,
  runtime: ChatHostRuntime | undefined
): Promise<Args> {
  const { launchAgent, command } = args
  // FORK(desk-hooks) begin: restores are asked about too, marked with `kind`
  // was: the same `if` also returned on isRestoreSpawnIntent(args.spawnIntent),
  //   args.resumeOrigin !== undefined and args.resumeProviderSession !== undefined
  if (!launchAgent || !command || !pluginHookWanted('agent.launch.before')) {
    return args
  }
  const startKind = await agentLaunchHookKind(args)
  if (!startKind) {
    return args
  }
  const isKnownWsl =
    process.platform === 'win32' &&
    (Boolean(args.worktreeId && getWslContextFromWorktreeId(args.worktreeId)) ||
      isWslShellName(args.shellOverride) ||
      Boolean(args.cwd && isWslUncPath(args.cwd)))
  // FORK(desk-hooks) end
  // A teammate's own workspace is the kind of the Home it runs in; the hook runner names it so.
  const kind = args.worktreeId
    ? workspaceKindForWorktreeId(physicalWorkspaceOf(args.worktreeId))
    : null
  const decided = await runPluginHook(
    'agent.launch.before',
    PLUGIN_HOOK_SPECS['agent.launch.before'].payload,
    {
      agent: launchAgent,
      workspaceId: kind && kind !== 'floating' ? (args.worktreeId ?? null) : null,
      workspaceKind: kind === 'folder' ? 'folder' : kind === 'git-worktree' ? 'worktree' : null,
      ...(args.preAllocatedHandle ? { terminalId: args.preAllocatedHandle } : {}),
      // FORK(desk-hooks) begin: how and where the agent starts
      kind: startKind,
      ...(args.connectionId
        ? { host: 'ssh' as const }
        : isKnownWsl
          ? { host: 'wsl' as const }
          : {}),
      // FORK(desk-hooks) end
      command,
      env: {}
    }
  )
  if (decided.command !== command) {
    // The caller checked its own command; a plugin's must not resume a chat-owned session either.
    // FORK(desk-hooks) begin: `isKnownWsl` is computed above, for the payload too
    // was: const isKnownWsl = process.platform === 'win32' && (...)
    // FORK(desk-hooks) end
    const fallbackCwd = args.worktreeId
      ? splitWorktreeIdForFilesystem(physicalWorkspaceOf(args.worktreeId))?.worktreePath
      : undefined
    const scope = args.connectionId
      ? { remote: true }
      : isKnownWsl || !args.cwd || isWslUncPath(args.cwd)
        ? undefined
        : {
            cwd: args.cwd,
            missingCwdFallback: fallbackCwd && !isWslUncPath(fallbackCwd) ? fallbackCwd : null,
            ...(process.platform !== 'win32' ? { wslDistro: null } : {})
          }
    await assertLegacyAiVaultResumeCommandAllowed(
      decided.command,
      () => runtime?.parts.chatHost.ensureStructuredAgentSessionHost() ?? Promise.resolve(),
      scope
    )
  }
  const addedKeys = Object.keys(decided.env)
  const env = addedKeys.length > 0 ? { ...args.env, ...decided.env } : undefined
  if (env && process.platform === 'win32') {
    // wsl.exe imports only the variables WSLENV names.
    addWslEnvKeys(env, addedKeys)
  }
  return { ...args, command: decided.command, ...(env ? { env } : {}) }
}
