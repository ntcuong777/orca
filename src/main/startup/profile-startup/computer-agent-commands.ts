import { z } from 'zod'
import { isTuiAgent } from '../../../shared/agent-launch/catalog/tui-agent-config'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import { resolveRootOwned, type RootOwnedPathHost } from '../../filesystem/root-owned-path'
import { readComputerSetupFile } from './computer-setup-file'

// The programs this computer's setup names for agents, such as a launcher that limits one of them.
// Whoever writes this file or one of the programs picks what Orca runs, so only root may be able to.

/** Constant on purpose: no environment variable, setting or argument may move it. */
export const COMPUTER_AGENT_COMMANDS_PATH = '/etc/orca/agent-commands.json'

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
  host?: RootOwnedPathHost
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
  host?: RootOwnedPathHost
): Promise<AgentCommands['agentCmdOverrides']> {
  const commands = await readComputerSetupFile(
    path,
    async (content) => {
      const { commands } = fileSchema.parse(content)
      await Promise.all(Object.values(commands).map((command) => resolveRootOwned(command, host)))
      return commands
    },
    '[agents]',
    host
  )
  return commands ?? {}
}
