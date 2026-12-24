// The scheduler's due passes, one queue per scheduler, with what a pause needs kept between them.
import { createCoalescingKeyedRunner } from '../../shared/concurrency/coalescing-keyed-runner'
import { runDueAutomations } from './automation-due-runs'
import { holdPausedDuePass } from './automation-pause'

export function createPausableDuePasses() {
  let lastHeld = false
  return Object.assign(createCoalescingKeyedRunner<void>(), {
    /** Runs what is due, unless a plugin paused automations. */
    runDue: async (pass: Parameters<typeof runDueAutomations>[0]): Promise<void> => {
      lastHeld = await holdPausedDuePass(pass.ctx, pass.now, lastHeld)
      if (!lastHeld) {
        await runDueAutomations(pass)
      }
    }
  })
}
