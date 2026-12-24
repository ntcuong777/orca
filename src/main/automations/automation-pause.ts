// A plugin's stop of Orca's own automation starts. While `automationsPausedBy` names one, nothing
// starts by schedule, event, retry or catch-up; a run the person starts by hand still runs.
import type { Automation } from '../../shared/automations/automation-definition'
import type { GlobalSettings } from '../../shared/settings/global-settings-types'

export type AutomationPauseStore = {
  /** `object` because some store contracts type their settings without this key. */
  getSettings: () => object
}

/** What a plugin's own pause methods need of the store. */
export type AutomationPauseSettingsStore = AutomationPauseStore & {
  updateSettings?: (
    updates: Partial<GlobalSettings>,
    options?: { notifyListeners?: boolean }
  ) => unknown
}

export function automationPause(store: AutomationPauseStore) {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: every store's settings are the global settings, some typed without this key.
  const settings = store.getSettings() as Pick<GlobalSettings, 'automationsPausedBy'>
  const pause = settings.automationsPausedBy
  return pause?.pluginId ? pause : null
}

/** The shown name of the plugin holding the pause; empty when not paused. */
export function automationsPausedBy(store: AutomationPauseStore): string {
  return automationPause(store)?.name ?? ''
}

/** For the scheduler, before each due pass: true holds the pass. A time that passes while paused
 *  moves on to the next one, also before the first pass after the pause ends (`lastHeld`), so a
 *  missed run is not made up for. A wait is left as it is. */
export async function holdPausedDuePass(
  ctx: {
    store: AutomationPauseStore & { listAutomations: () => Automation[] }
    runs: { advanceNextRun: (automationId: string, now: number) => Promise<unknown> }
  },
  now: number,
  lastHeld: boolean
): Promise<boolean> {
  const paused = automationsPausedBy(ctx.store) !== ''
  if (paused || lastHeld) {
    const missed = ctx.store
      .listAutomations()
      .filter((automation) => automation.enabled && !automation.once && automation.nextRunAt <= now)
    await Promise.all(missed.map((automation) => ctx.runs.advanceNextRun(automation.id, now)))
  }
  return paused
}
