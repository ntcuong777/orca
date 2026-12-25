// `agent.launch.before` for a chat's agent program. A chat has no shell, so a plugin may only put
// words in front of the program (a wrapper) or add variables, or refuse the start.
import { buildShellCommandFromArgv } from '../../../../shared/agent-launch/startup/tui-agent-startup-shell'
import { PLUGIN_HOOK_SPECS } from '../../../../shared/plugins/events/plugin-hook-payloads'
import { isShellProcess } from '../../../../shared/agent-status/process/shell-process-detection'
import { pluginHookWanted, runPluginHook } from '../../../plugins/hooks/plugin-hook-dispatch'

// Passed through so the launch composition imports both on one line.
export { admittedRecord } from './structured-agent-launch-record-admission'

/** The program fields of the agents' launches: Claude's, and everyone else's. */
type ChatProgram = {
  command?: string
  pathToClaudeCodeExecutable?: string
  prefixArgs?: readonly string[]
  args?: readonly string[]
  customCommand?: boolean
}

const PLAIN_WORD = /^[\w@%+=:,./-]+$/
const INTERPRETER = /(?:^|\/)(?:node|nodejs|bun|deno|python[\d.]*|perl|ruby|php)(?:\.exe)?$/i
/** `-c`, `-e`, `-lc`, `/c` and the long spellings: what follows is run as code. */
const CODE_FLAG = /^(?:-[A-Za-z]{0,3}[ce]|\/[ck]|--?(?:command|encodedcommand|eval)|eval)$/i

/** `sh -c <program> …` would read the program's path as script text and drop its arguments. */
function runsWhatFollowsAsCode(words: readonly string[]): boolean {
  const at = words.findIndex((word) => isShellProcess(word) || INTERPRETER.test(word))
  return at !== -1 && words.slice(at + 1).some((word) => CODE_FLAG.test(word))
}

/** The words in front of `line` in `changed`; throws when the change is anything else. */
function wrapperWords(changed: string, line: string): string[] {
  const words = changed.endsWith(` ${line}`)
    ? changed.slice(0, -line.length).trim().split(/\s+/)
    : []
  if (
    words.length === 0 ||
    !words.every((word) => PLAIN_WORD.test(word)) ||
    runsWhatFollowsAsCode(words)
  ) {
    throw new Error(
      'A plugin changed a chat’s command in a way Orca cannot run: only words put in front of it are taken.'
    )
  }
  return words
}

export async function applyChatLaunchPluginHook<Launch extends { env: Record<string, string> }>(
  agent: string,
  workspaceId: string | null,
  launch: Launch
): Promise<Launch> {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: every agent's launch names its program in these fields, each read as optional.
  const program = launch as ChatProgram
  const path = program.pathToClaudeCodeExecutable ?? program.command
  if (!path || !pluginHookWanted('agent.launch.before')) {
    return launch
  }
  const prefixArgs = program.prefixArgs ?? []
  const line = buildShellCommandFromArgv([path, ...prefixArgs], 'posix')
  const decided = await runPluginHook(
    'agent.launch.before',
    PLUGIN_HOOK_SPECS['agent.launch.before'].payload,
    {
      agent,
      workspaceId,
      // A chat's record names no kind of workspace.
      workspaceKind: null,
      kind: 'chat',
      command: line,
      env: {}
    }
  )
  const env = { ...launch.env, ...decided.env }
  if (decided.command === line) {
    return { ...launch, env }
  }
  const [first, ...rest] = wrapperWords(decided.command, line)
  const inserted = [...rest, path]
  return {
    ...launch,
    env,
    ...(program.pathToClaudeCodeExecutable
      ? { pathToClaudeCodeExecutable: first }
      : // A wrapped program is the person's own command: it shares no server with other chats.
        { command: first, customCommand: true }),
    prefixArgs: [...inserted, ...prefixArgs],
    ...(program.args ? { args: [...inserted, ...program.args] } : {})
  }
}
