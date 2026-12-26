import { lstat, readFile } from 'node:fs/promises'
import { z } from 'zod'
import { isTuiAgent } from '../../../shared/agent-launch/catalog/tui-agent-config'
import { errorMessage } from '../../../shared/errors/error-message'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import {
  resolveRootOwned,
  type SetupTrustHost
} from '../../plugins/bootstrap/plugin-setup-trusted-list'

// The programs this computer's setup names for agents, such as a launcher that limits one of them.
// Whoever writes this file or one of the programs picks what Orca runs, so only root may be able to.

/** Constant on purpose: no environment variable, setting or argument may move it. */
export const COMPUTER_AGENT_COMMANDS_PATH = '/etc/orca/agent-commands.json'
const MAX_BYTES = 64 * 1024

const fileSchema = lazyZodSchema(() =>
  z
    .object({
      version: z.literal(1),
      commands: z.record(
        z.string().refine(isTuiAgent, 'not an agent of this Orca'),
        // Why so narrow: the setting is a command line. One plain path needs no quoting.
        z.string().regex(/^\/[A-Za-z0-9._+/-]+$/, 'not one absolute path')
      )
    })
    .strict()
)

type AgentCommands = Pick<GlobalSettings, 'agentCmdOverrides'>

/** Writes each listed command that differs into the settings. A missing or refused file changes nothing. */
export async function applyComputerAgentCommands(
  store: {
    getSettings: () => AgentCommands
    updateSettings: (updates: AgentCommands) => unknown
  },
  path: string = COMPUTER_AGENT_COMMANDS_PATH,
  host?: SetupTrustHost
): Promise<void> {
  const commands = await readCommands(path, host)
  const saved = store.getSettings().agentCmdOverrides ?? {}
  const differs = Object.entries(commands).some(
    ([agent, command]) => isTuiAgent(agent) && saved[agent] !== command
  )
  if (differs) {
    store.updateSettings({ agentCmdOverrides: { ...saved, ...commands } })
  }
}

async function readCommands(
  path: string,
  host?: SetupTrustHost
): Promise<AgentCommands['agentCmdOverrides']> {
  try {
    await lstat(path)
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return {}
    }
  }
  try {
    const file = await resolveRootOwned(path, host)
    const metadata = await lstat(file)
    if (!metadata.isFile() || metadata.size > MAX_BYTES) {
      throw new Error(`not a file of at most ${MAX_BYTES} bytes`)
    }
    const { commands } = fileSchema.parse(JSON.parse(await readFile(file, 'utf8')))
    await Promise.all(Object.values(commands).map((command) => resolveRootOwned(command, host)))
    return commands
  } catch (error) {
    const reason =
      error instanceof z.ZodError
        ? error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')
        : errorMessage(error)
    console.warn(`[agents] ignoring ${path}: ${reason.replace(/\s+/g, ' ')}`)
    return {}
  }
}
