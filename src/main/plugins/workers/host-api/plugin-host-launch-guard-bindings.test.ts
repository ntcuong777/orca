import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { getPluginsDataDir } from '../../discovery/plugin-discovery'
import { pluginLaunchHookRefusesOnError } from '../../hooks/plugin-hook-on-error'
import { PluginKvStore } from '../../storage/plugin-storage-store'
import { PLUGIN_LAUNCH_GUARD_HANDLERS } from './plugin-host-launch-guard-bindings'
import type { PluginHostMethodContext } from './plugin-host-method-bind'
import type { AutomationPauseSettingsStore } from '../../../automations/automation-pause'
import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'

const KEY = 'local.desk-cards'

const run = async (
  method: keyof typeof PLUGIN_LAUNCH_GUARD_HANDLERS,
  params: unknown,
  ctx: PluginHostMethodContext
): Promise<unknown> => {
  const prepared = PLUGIN_LAUNCH_GUARD_HANDLERS[method].prepare(params)
  return prepared.ok ? (await prepared.execute(ctx))?.value : prepared.issue
}

it('lets only the pausing plugin lift its pause and keeps a launch hook refusing', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'orca-launch-guard-'))
  const dataDir = getPluginsDataDir(userData)
  let settings: Pick<GlobalSettings, 'automationsPausedBy'> = {}
  const store: AutomationPauseSettingsStore = {
    getSettings: () => settings,
    updateSettings: (updates) => {
      settings = { ...settings, ...updates }
    }
  }
  const contextOf = (pluginId: string, pluginName: string) =>
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: these methods read only the id, the name, storage and the pause settings.
    ({
      pluginId,
      surface: 'worker',
      scope: { pluginName },
      services: {
        pauseSettings: () => store,
        storage: {
          set: (key: string, item: string, value: string) =>
            new PluginKvStore(dataDir, key, 'storage.json').set(item, value)
        }
      }
    }) as unknown as PluginHostMethodContext
  const ctx = contextOf(KEY, 'Desk')
  const other = contextOf('local.other', 'Other')

  await expect(run('automation.setAllPaused', { paused: true }, ctx)).resolves.toEqual({
    paused: true
  })
  expect(settings.automationsPausedBy).toEqual({ pluginId: KEY, name: 'Desk' })
  await expect(run('automation.setAllPaused', { paused: false }, other)).rejects.toThrow(
    'Desk paused automations'
  )
  await expect(run('automation.setAllPaused', { paused: true }, other)).rejects.toThrow(
    'Desk paused automations'
  )
  await expect(run('automation.readAllPaused', {}, other)).resolves.toEqual({ paused: true })
  await expect(run('automation.setAllPaused', { paused: false }, ctx)).resolves.toEqual({
    paused: false
  })
  // A plugin without a name is still shown, and still holds the pause.
  await run('automation.setAllPaused', { paused: true }, contextOf(KEY, ''))
  expect(settings.automationsPausedBy?.name).toBe(KEY)

  const refuses = () => pluginLaunchHookRefusesOnError(dataDir, KEY, 'agent.launch.before')
  expect(refuses()).toBe(false)
  await run('agent.setLaunchHookOnError', { onError: 'deny' }, ctx)
  expect(refuses()).toBe(true)
  expect(pluginLaunchHookRefusesOnError(dataDir, KEY, 'worktree.create.before')).toBe(false)
  await run('agent.setLaunchHookOnError', { onError: 'pass' }, ctx)
  expect(refuses()).toBe(false)
})
