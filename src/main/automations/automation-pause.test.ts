import { closeTestStores, createStore, testState } from '../persistence/persistence-test-harness'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { AutomationService } from './automation-service'
import { takingAutomation } from './automation-trigger-runs'

vi.mock('electron', () => ({
  app: {
    getPath: () => testState.dir
  },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (plaintext: string) => Buffer.from(`encrypted:${plaintext}`, 'utf-8'),
    decryptString: (ciphertext: Buffer) => ciphertext.toString('utf-8').slice('encrypted:'.length)
  }
}))

const TICK_MS = 60_000
const desk = { pluginId: 'local.desk-cards', name: 'Desk' }

describe('automations paused by a plugin', () => {
  beforeEach(() => {
    testState.dir = mkdtempSync(join(tmpdir(), 'orca-automations-pause-test-'))
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval'] })
    vi.setSystemTime(new Date('2026-11-09T08:00:30Z'))
  })

  afterEach(async () => {
    await closeTestStores()
    vi.useRealTimers()
    rmSync(testState.dir, { recursive: true, force: true })
  })

  const everyMinute = (store: Awaited<ReturnType<typeof createStore>>, name: string) =>
    store.createAutomation({
      name,
      prompt: 'Check',
      agentId: 'claude',
      projectId: 'r1',
      workspaceMode: 'existing',
      workspaceId: 'r1::wt1',
      timezone: 'UTC',
      rrule: '* * * * *',
      dtstart: new Date('2026-11-09T00:00:00Z').getTime()
    })

  const serviceFor = (store: Awaited<ReturnType<typeof createStore>>) =>
    new AutomationService(store, {
      terminalLauncher: {
        launch: vi.fn(async () => ({ workspaceId: 'wt-1', terminalSessionId: 'tab-1' })),
        available: () => true
      }
    })

  const minutes = (store: Awaited<ReturnType<typeof createStore>>, automationId: string) =>
    store
      .listAutomationRuns(automationId)
      .map((run) => new Date(run.scheduledFor).toISOString().slice(11, 16))
      .sort()

  it('starts nothing while paused, across a restart, and makes nothing up after', async () => {
    const store = await createStore()
    store.addRepo({ id: 'r1', path: '/repo', displayName: 'test', badgeColor: '#fff', addedAt: 1 })
    const first = everyMinute(store, 'First')
    const second = everyMinute(store, 'Second')
    const byHand = everyMinute(store, 'Paused by the person')
    store.updateAutomation(byHand.id, { enabled: false })
    store.updateSettings({ automationsPausedBy: desk })

    const service = serviceFor(store)
    service.start()
    await vi.advanceTimersByTimeAsync(3 * TICK_MS)
    service.stop()
    expect([minutes(store, first.id), minutes(store, second.id)]).toEqual([[], []])
    await store.flushPendingOrThrowAsync()
    await closeTestStores()

    const restarted = await createStore()
    expect(restarted.getSettings().automationsPausedBy).toEqual(desk)
    const again = serviceFor(restarted)
    again.start()
    await vi.advanceTimersByTimeAsync(2 * TICK_MS)
    restarted.updateSettings({ automationsPausedBy: null })
    const goneOnAt = new Date(Date.now()).toISOString().slice(11, 16)
    await vi.advanceTimersByTimeAsync(2 * TICK_MS)
    again.stop()

    const ran = minutes(restarted, first.id)
    expect(ran.length).toBeGreaterThan(0)
    expect(ran.every((minute) => minute > goneOnAt)).toBe(true)
    expect(minutes(restarted, byHand.id)).toEqual([])
    expect(restarted.listAutomations().find((entry) => entry.id === byHand.id)?.enabled).toBe(false)
  })

  it('takes no event while paused but still runs what the person starts', async () => {
    const store = await createStore()
    store.addRepo({ id: 'r1', path: '/repo', displayName: 'test', badgeColor: '#fff', addedAt: 1 })
    const automation = everyMinute(store, 'By hand')
    store.updateSettings({ automationsPausedBy: desk })
    const service = serviceFor(store)

    const run = await service.runNow(automation.id)
    expect(run.status).not.toBe('skipped_unavailable')

    const event = { key: 'e1', triggerId: 't1', occurredAt: Date.now() + 1000 }
    const listed = [{ ...automation, on: [{ id: 't1' }] }]
    const taking = (automationsPausedBy: typeof desk | null) =>
      takingAutomation(
        {
          listAutomations: () => listed as never,
          listAutomationRuns: () => [],
          getSettings: () => ({ automationsPausedBy })
        },
        automation.id,
        event as never
      )
    expect(taking(desk)).toBeNull()
    expect(taking(null)?.id).toBe(automation.id)
    service.stop()
  })
})
