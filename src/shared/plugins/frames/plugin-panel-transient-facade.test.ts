import { runInNewContext } from 'node:vm'
import { expect, it } from 'vitest'
import { PLUGIN_TRANSIENT_PANEL_EVENT } from '../workers/plugin-host-api-transient-panel'
import { PLUGIN_FRAME_FACADES_SCRIPT } from './plugin-panel-shell-facades'

it('replays the current transient state only in the frame that received it', async () => {
  const opening = { handle: 'example', open: true, input: { chips: ['selected text'] } }
  const closing = { handle: 'example', open: false }
  const received: unknown[] = []
  const untouched: unknown[] = []
  const source = (body: string) => `
    var orca = {}
    ${PLUGIN_FRAME_FACADES_SCRIPT}
    ${body}
  `
  runInNewContext(
    source(`
    receivePush({ kind: 'transient', payload: opening })
    orca.plugin.on(event, (payload) => {
      received.push(payload)
      if (payload.open) receivePush({ kind: 'transient', payload: closing })
    })
  `),
    { opening, closing, received, event: PLUGIN_TRANSIENT_PANEL_EVENT }
  )
  runInNewContext(
    source(`
    orca.plugin.on(event, (payload) => received.push(payload))
    receivePush({ kind: 'message', event, payload: opening })
  `),
    { opening, received: untouched, event: PLUGIN_TRANSIENT_PANEL_EVENT }
  )
  await Promise.resolve()
  expect(received).toEqual([opening, closing])
  expect(untouched).toEqual([])
})
