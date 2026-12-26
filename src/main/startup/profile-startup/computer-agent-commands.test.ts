import { lstat, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import type { SetupTrustHost } from '../../plugins/bootstrap/plugin-setup-trusted-list'
import { applyComputerAgentCommands } from './computer-agent-commands'

let root: string
let launcher: string
let path: string
let owners: Map<string, { uid: number; mode: number }>

// Why faked ownership: a test can create nothing that root owns. Links and files are real.
const host = (): SetupTrustHost => ({
  storeDir: join(root, 'store'),
  lstat: async (entry) => {
    const real = await lstat(entry)
    return Object.assign(real, owners.get(entry) ?? { uid: 0, mode: real.mode & ~0o022 })
  }
})

type AgentCommands = Pick<GlobalSettings, 'agentCmdOverrides'>

function storeWith(agentCmdOverrides: AgentCommands['agentCmdOverrides']) {
  const settings: AgentCommands = { agentCmdOverrides }
  const updateSettings = vi.fn((updates: AgentCommands) => Object.assign(settings, updates))
  return { getSettings: () => settings, updateSettings }
}

const write = (content: unknown): Promise<void> =>
  writeFile(path, typeof content === 'string' ? content : JSON.stringify(content))
const file = (commands: Record<string, unknown>) => ({ version: 1, commands })

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'agent-commands-')))
  path = join(root, 'agent-commands.json')
  owners = new Map()
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  launcher = join(root, 'launcher')
  await writeFile(launcher, '')
})

afterEach(async () => {
  vi.restoreAllMocks()
  await rm(root, { recursive: true, force: true })
})

describe('applyComputerAgentCommands', () => {
  it('changes nothing without a file', async () => {
    const store = storeWith({ hermes: '/opt/hermes' })
    await applyComputerAgentCommands(store, path, host())
    expect(store.updateSettings).not.toHaveBeenCalled()
  })

  it.each([{}, { hermes: '/opt/other' }])('writes the listed command over %j', async (saved) => {
    await write(file({ hermes: launcher }))
    const store = storeWith(saved)
    await applyComputerAgentCommands(store, path, host())
    expect(store.getSettings().agentCmdOverrides).toEqual({ hermes: launcher })
  })

  it('keeps the command of an agent the file does not name', async () => {
    await write(file({ hermes: launcher }))
    const store = storeWith({ claude: 'claude --verbose' })
    await applyComputerAgentCommands(store, path, host())
    expect(store.getSettings().agentCmdOverrides).toEqual({
      claude: 'claude --verbose',
      hermes: launcher
    })
  })

  it('does not write a command that is already set', async () => {
    await write(file({ hermes: launcher }))
    const store = storeWith({ hermes: launcher })
    await applyComputerAgentCommands(store, path, host())
    expect(store.updateSettings).not.toHaveBeenCalled()
  })

  it('reads the file through a link that only root can change', async () => {
    await mkdir(join(root, 'store'))
    await writeFile(join(root, 'store', 'file'), JSON.stringify(file({ hermes: launcher })))
    await symlink(join(root, 'store', 'file'), path)
    const store = storeWith({})
    await applyComputerAgentCommands(store, path, host())
    expect(store.getSettings().agentCmdOverrides).toEqual({ hermes: launcher })
  })

  it.each([
    ['broken JSON', () => '{'],
    ['an unknown field', () => ({ ...file({ hermes: launcher }), extra: 1 })],
    ['another version', () => ({ version: 2, commands: { hermes: launcher } })],
    ['an unknown agent beside a good one', () => file({ hermes: launcher, nobody: launcher })],
    ['a relative path', () => file({ hermes: 'hermes' })],
    ['a command line', () => file({ hermes: `${launcher} --yolo` })],
    ['a shell expression', () => file({ hermes: '/bin/$(id)' })],
    ['a line break', () => file({ hermes: `${launcher}\n` })],
    ['a value that is no text', () => file({ hermes: 1 })],
    [
      'a file over 64 kB',
      () => `${' '.repeat(64 * 1024)}${JSON.stringify(file({ hermes: launcher }))}`
    ]
  ])('ignores the whole file for %s', async (_name, content) => {
    await write(content())
    const store = storeWith({ hermes: '/opt/hermes' })
    await applyComputerAgentCommands(store, path, host())
    expect(store.updateSettings).not.toHaveBeenCalled()
  })

  it.each([
    ['the file', () => path, 0o100666],
    ['its folder', () => root, 0o40777],
    ['the program it names', () => launcher, 0o100775]
  ])('ignores a file when others can change %s', async (_name, entry, mode) => {
    await write(file({ hermes: launcher }))
    owners.set(entry(), { uid: 0, mode })
    const store = storeWith({})
    await applyComputerAgentCommands(store, path, host())
    expect(store.updateSettings).not.toHaveBeenCalled()
  })

  it('ignores the whole file when a program it names is missing', async () => {
    await write(file({ hermes: join(root, 'gone') }))
    const store = storeWith({})
    await applyComputerAgentCommands(store, path, host())
    expect(store.updateSettings).not.toHaveBeenCalled()
  })

  it('ignores a file that belongs to a user, and a link that leads nowhere', async () => {
    await write(file({ hermes: launcher }))
    owners.set(path, { uid: 1000, mode: 0o100644 })
    const store = storeWith({})
    await applyComputerAgentCommands(store, path, host())
    const dangling = join(root, 'dangling.json')
    await symlink(join(root, 'nowhere'), dangling)
    await applyComputerAgentCommands(store, dangling, host())
    expect(store.updateSettings).not.toHaveBeenCalled()
  })
})
