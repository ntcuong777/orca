import { lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import type { ProjectGroup } from '../../../shared/project/groups/project-group-types'
import { BotController } from '../../bots/core/bot-controller'
import { localBotHomeFilesystem } from '../../bots/workspaces/bot-home'
import type { RootOwnedPathHost } from '../../filesystem/root-owned-path'
import type { RuntimeStore } from '../../runtime/construction/runtime-store-contract'
import { makeComputerListedBots } from './computer-listed-bots'

let root: string
let botsRoot: string
let list: string
let madeFile: string
let owners: Map<string, { uid: number; mode: number }>
let saved: Bot[]
let botsEnabled: boolean
let refusedName: string | null
let folderMadeWith: { name: string; folder: string } | null
let controller: BotController

// Why faked ownership: a test can create nothing that root owns. Links and files are real.
const host = (): RootOwnedPathHost => ({
  storeDir: join(root, 'store'),
  lstat: async (entry) => {
    const real = await lstat(entry)
    return Object.assign(real, owners.get(entry) ?? { uid: 0, mode: real.mode & ~0o022 })
  }
})

/** A real Bots service over a store in memory: a start reads the same saved Bots as the last one. */
function botsService(): BotController {
  const groups: ProjectGroup[] = []
  const store = {
    getSettings: () => ({ botsEnabled }),
    getBots: () => saved,
    getBotsIncludingPending: () => saved,
    flushPendingOrThrowAsync: async () => {},
    saveBot: (bot: Bot) => {
      saved = [...saved.filter((entry) => entry.id !== bot.id), bot]
    },
    removeBot: () => true,
    getProjectGroups: () => groups,
    createProjectGroup: (input: Partial<ProjectGroup>) => {
      const group = { id: 'bots-group', ...input } as ProjectGroup
      groups.push(group)
      return group
    },
    getFolderWorkspaces: () => [],
    updateFolderWorkspace: () => null
  }
  return new BotController({
    getStore: () => store as unknown as RuntimeStore,
    notifyBotsWritten: () => {},
    createFolderWorkspace: async (input) => {
      if (input.name === refusedName) {
        throw new Error('no workspace')
      }
      if (input.name === folderMadeWith?.name) {
        await mkdir(folderMadeWith.folder)
      }
      return { id: `fw-${input.name}` } as never
    },
    deleteFolderWorkspace: async () => {},
    deleteBotAutomations: async () => {},
    botsRoot: () => botsRoot,
    slackIconsRoot: () => join(root, 'icons'),
    shareRolesFile: () => join(root, 'bot-share-roles.json'),
    filesystem: localBotHomeFilesystem
  })
}

const listed = (name: string, extra: Record<string, unknown> = {}) => ({
  name,
  agent: 'hermes',
  permissionMode: 'ask',
  purpose: `${name} does one thing.`,
  ...extra
})
const file = (...bots: unknown[]) => ({ version: 1, bots })
const write = (content: unknown): Promise<void> =>
  writeFile(list, typeof content === 'string' ? content : JSON.stringify(content))
const start = (bots: BotController = controller): Promise<void> =>
  makeComputerListedBots(bots, { list, madeFile, botsRoot }, host())
const names = (): string[] => saved.map((bot) => bot.name)
const warnings = (): string[] => vi.mocked(console.warn).mock.calls.map((call) => String(call[0]))

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'listed-bots-')))
  botsRoot = join(root, 'bots')
  list = join(root, 'bots.json')
  madeFile = join(root, 'listed-bots-made.json')
  owners = new Map()
  saved = []
  botsEnabled = true
  refusedName = null
  folderMadeWith = null
  controller = botsService()
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

afterEach(async () => {
  vi.restoreAllMocks()
  await rm(root, { recursive: true, force: true })
})

describe('makeComputerListedBots', () => {
  it('does nothing without a file', async () => {
    await start()
    expect(saved).toEqual([])
    expect(warnings()).toEqual([])
  })

  it.each([
    ['the file belongs to a user', () => list, { uid: 1000, mode: 0o100644 }],
    ['others can write the file', () => list, { uid: 0, mode: 0o100666 }],
    ['others can write its folder', () => root, { uid: 0, mode: 0o40777 }],
    ['its folder belongs to a user', () => root, { uid: 1000, mode: 0o40755 }]
  ])('ignores the file with one warning when %s', async (_name, entry, owner) => {
    await write(file(listed('Reading')))
    owners.set(entry(), owner)
    await start()
    expect(saved).toEqual([])
    expect(warnings()).toEqual([
      `[bots] ignoring ${list}: ${entry()} can be changed by someone other than root`
    ])
  })

  it.each([
    ['broken JSON', () => '{'],
    ['another version', () => ({ version: 2, bots: [] })],
    ['an unknown field', () => ({ ...file(listed('Reading')), extra: 1 })],
    ['an unknown Bot field', () => file(listed('Reading', { paused: true }))],
    ['an unknown agent', () => file(listed('Reading'), listed('Career', { agent: 'nobody' }))],
    ['an unknown mode', () => file(listed('Reading', { permissionMode: 'yolo' }))],
    ['an empty name', () => file(listed(' '))],
    ['over 64 kB', () => `${' '.repeat(64 * 1024)}${JSON.stringify(file(listed('Reading')))}`]
  ])('ignores the whole file with one warning for %s', async (_name, content) => {
    await write(content())
    await start()
    expect(saved).toEqual([])
    expect(warnings()).toHaveLength(1)
  })

  it('makes a missing Bot with its agent, mode, purpose and home, and starts no chat', async () => {
    await write(file(listed('Reading')))
    await start()
    expect(saved).toEqual([
      expect.objectContaining({
        name: 'Reading',
        agent: 'hermes',
        permissionMode: 'ask',
        folder: 'reading',
        chatSessionId: null
      })
    ])
    expect(await readFile(join(botsRoot, 'reading', 'SOUL.md'), 'utf8')).toContain(
      'Reading does one thing.'
    )
    expect(warnings()).toEqual([])
  })

  it.each([
    ['the same name', {}],
    ['another case', { name: 'READING' }],
    ['a paused Bot', { paused: true }]
  ])('leaves a Bot that is there as it is: %s', async (_name, change) => {
    const mine = { id: 'mine', name: 'Reading', agent: 'claude', paused: false, ...change } as Bot
    saved = [mine]
    await write(file(listed('Reading')))
    await start()
    expect(saved).toEqual([mine])
    expect(saved[0]).toBe(mine)
    expect(warnings()).toEqual([])
  })

  it('does not make a Bot again after the person deleted it', async () => {
    await write(file(listed('Reading')))
    await start()
    saved = []
    await rm(join(botsRoot, 'reading'), { recursive: true })
    await start(botsService())
    expect(saved).toEqual([])
    expect(warnings()).toEqual([])
  })

  it('makes nothing when it cannot read which Bots it has made', async () => {
    await write(file(listed('Reading')))
    await writeFile(madeFile, '{')
    await start()
    expect(saved).toEqual([])
    expect(warnings()).toHaveLength(1)
  })

  it('makes each Bot once when two starts run at once', async () => {
    await write(file(listed('Reading'), listed('Career'), listed('reading')))
    await Promise.all([start(), start()])
    expect(names()).toEqual(['Reading', 'Career'])
    expect(JSON.parse(await readFile(madeFile, 'utf8'))).toEqual({
      version: 1,
      names: ['reading', 'career']
    })
    expect(warnings()).toEqual([])
  })

  it('warns for a left-over home folder, keeps it, and makes the others', async () => {
    await mkdir(join(botsRoot, 'reading'), { recursive: true })
    await writeFile(join(botsRoot, 'reading', 'SOUL.md'), 'old\n')
    await write(file(listed('Reading'), listed('Career')))
    await start()
    expect(names()).toEqual(['Career'])
    expect(await readFile(join(botsRoot, 'reading', 'SOUL.md'), 'utf8')).toBe('old\n')
    await expect(lstat(join(botsRoot, 'reading-2'))).rejects.toThrow()
    expect(warnings()).toHaveLength(1)
    expect(warnings()[0]).toContain(join(botsRoot, 'reading'))
  })

  it('makes the others when one Bot fails, and tries that one again next start', async () => {
    refusedName = 'Career'
    await write(file(listed('Reading'), listed('Career'), listed('Review')))
    await start()
    expect(names()).toEqual(['Reading', 'Review'])
    expect(warnings()).toEqual(['[bots] listed Bot Career was not made: no workspace'])
    refusedName = null
    await start()
    expect(names()).toEqual(['Reading', 'Review', 'Career'])
  })

  it('keeps the name of a made Bot whose save failed, and saves it with the next one', async () => {
    const folder = join(root, 'data')
    madeFile = join(folder, 'made.json')
    folderMadeWith = { name: 'Career', folder }
    await write(file(listed('Reading'), listed('Career')))
    await start()
    expect(names()).toEqual(['Reading', 'Career'])
    expect(warnings()).toEqual([expect.stringContaining('made Reading, but could not save that')])
    expect(JSON.parse(await readFile(madeFile, 'utf8')).names).toEqual(['reading', 'career'])
  })

  it('does nothing while Bots are turned off', async () => {
    botsEnabled = false
    await write(file(listed('Reading')))
    await start()
    expect(saved).toEqual([])
    expect(warnings()).toEqual([])
  })
})
