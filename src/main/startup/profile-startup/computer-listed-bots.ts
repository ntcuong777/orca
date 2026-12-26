import { lstat, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { AGENT_CHAT_PERMISSION_MODES } from '../../../shared/agent-launch/permissions/agent-chat-permission-values'
import { BOT_AGENTS } from '../../../shared/bots/bot-agents'
import { botFolderName } from '../../../shared/bots/bot-folder-name'
import { BotProposalSeedSchema } from '../../../shared/bots/bot-proposal'
import { BotNameSchema } from '../../../shared/bots/bot-record-schemas'
import { errorMessage } from '../../../shared/errors/error-message'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import type { BotController } from '../../bots/bot-controller'
import { botHomeFolder, botsRootFolder } from '../../bots/bot-home'
import { durableWriteTempPath, writeFileDurable } from '../../filesystem/durable-file-write'
import type { RootOwnedPathHost } from '../../filesystem/root-owned-path'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import { readComputerSetupFile } from './computer-setup-file'

// The Bots this computer's setup lists. Orca makes each one once, so nobody has to by hand.

/** Constant on purpose: no environment variable, setting or argument may move it. */
export const COMPUTER_BOTS_PATH = '/etc/orca/bots.json'
/** In the profile's data folder: the listed Bots Orca has made, so a deleted one stays deleted. */
const MADE_FILE_NAME = 'listed-bots-made.json'

const fileSchema = lazyZodSchema(() =>
  z
    .object({
      version: z.literal(1),
      bots: z.array(
        z
          .object({
            name: BotNameSchema,
            agent: z.enum(BOT_AGENTS),
            permissionMode: z.enum(AGENT_CHAT_PERMISSION_MODES),
            purpose: BotProposalSeedSchema.shape.purpose
          })
          .strict()
      )
    })
    .strict()
)

const madeSchema = lazyZodSchema(() =>
  z.object({ version: z.literal(1), names: z.array(z.string()) })
)

type ListedBot = z.infer<typeof fileSchema>['bots'][number]
type Bots = Pick<BotController, 'enabled' | 'list' | 'create'>
type Places = { list: string; madeFile: string; botsRoot: string }

// One run at a time: each must see the Bots and the made names the one before it saved.
let last: Promise<unknown> = Promise.resolve()

/** Makes each listed Bot that is neither there nor was made before. It starts no chat. */
export function makeComputerListedBots(
  bots: Bots,
  places: Partial<Places> = {},
  host?: RootOwnedPathHost
): Promise<void> {
  const run = last.then(() => makeListedBots(bots, places, host))
  last = run.catch(() => undefined)
  return run
}

async function makeListedBots(
  bots: Bots,
  places: Partial<Places>,
  host?: RootOwnedPathHost
): Promise<void> {
  if (!bots.enabled()) {
    return
  }
  const listed = await readComputerSetupFile(
    places.list ?? COMPUTER_BOTS_PATH,
    (content) => fileSchema.parse(content).bots,
    '[bots]',
    host
  )
  if (!listed?.length) {
    return
  }
  const madeFile = places.madeFile ?? join(getProfileUserDataPath(), MADE_FILE_NAME)
  const made = await readMadeNames(madeFile)
  if (!made) {
    return
  }
  const botsRoot = places.botsRoot ?? botsRootFolder()
  // One after another, and each name saved at once, so a quit midway forgets no made Bot.
  await listed.reduce(async (before, entry) => {
    const names = await before
    const name = entry.name.toLowerCase()
    if (names.includes(name) || bots.list().some((bot) => bot.name.toLowerCase() === name)) {
      return names
    }
    try {
      await makeListedBot(bots, entry, botsRoot)
    } catch (error) {
      console.warn(`[bots] listed Bot ${entry.name} was not made: ${errorMessage(error)}`)
      return names
    }
    const next = [...names, name]
    try {
      await writeMadeNames(madeFile, next)
    } catch (error) {
      // The next Bot's save holds this name too.
      console.warn(
        `[bots] made ${entry.name}, but could not save that in ${madeFile}. Once deleted, it would be made again: ${errorMessage(error)}`
      )
    }
    return next
  }, Promise.resolve(made))
}

async function makeListedBot(bots: Bots, entry: ListedBot, botsRoot: string): Promise<void> {
  const { purpose, ...input } = entry
  // A create would take `<name>-2` beside a left-over folder, which is never reused: it may be kept
  // on purpose, or belong to another profile's Bot.
  const home = botHomeFolder({ folder: botFolderName(entry.name) }, botsRoot)
  if (await exists(home)) {
    throw new Error(`${home} is already there`)
  }
  await bots.create({ ...input, seed: { purpose } })
}

function exists(path: string): Promise<boolean> {
  return lstat(path).then(
    () => true,
    (error: unknown) => {
      if (isMissing(error)) {
        return false
      }
      throw error
    }
  )
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}

/** Null, with a warning, when the names cannot be read: guessing none would bring back deleted Bots. */
async function readMadeNames(path: string): Promise<readonly string[] | null> {
  try {
    return madeSchema.parse(JSON.parse(await readFile(path, 'utf8'))).names
  } catch (error) {
    if (isMissing(error)) {
      return []
    }
    console.warn(`[bots] making no listed Bot, cannot read ${path}: ${errorMessage(error)}`)
    return null
  }
}

function writeMadeNames(path: string, names: readonly string[]): Promise<void> {
  return writeFileDurable(durableWriteTempPath(path), path, JSON.stringify({ version: 1, names }))
}
