import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { spec, WORKER_ONLY } from './plugin-host-method-spec'

/** Proposed methods for a plugin that guards agent launches: stop Orca's own automation starts, and
 *  say whether a failed launch hook refuses the launch. Both only make Orca start less, so they
 *  need the launch capability and no more. */

const empty = lazyZodSchema(() => z.strictObject({}).optional())
const paused = lazyZodSchema(() => z.strictObject({ paused: z.boolean() }))
const pausedState = lazyZodSchema(() => z.object({ paused: z.boolean() }))
const onError = lazyZodSchema(() => z.strictObject({ onError: z.enum(['pass', 'deny']) }))
const onErrorState = lazyZodSchema(() => z.object({ onError: z.enum(['pass', 'deny']) }))

const guard = { since: 9, proposed: true, scope: 'any-workspace', surfaces: WORKER_ONLY } as const

export const PLUGIN_LAUNCH_GUARD_API = {
  'automation.setAllPaused': spec({
    ...guard,
    summary:
      'Stops Orca from starting any automation by itself, or lets it go on; the Automations page says who paused them. While one plugin holds the pause, only it or the person can change it. A run the person starts by hand still runs.',
    capability: 'agent:launch',
    mutation: true,
    params: paused,
    result: pausedState
  }),
  'automation.readAllPaused': spec({
    ...guard,
    summary: 'Whether Orca’s own automation starts are paused.',
    capability: 'agent:launch',
    mutation: false,
    params: empty,
    result: pausedState
  }),
  'agent.setLaunchHookOnError': spec({
    ...guard,
    summary:
      'With `deny`, a launch is refused when this plugin’s `agent.launch.before` hook does not answer, until the plugin sets `pass`. Kept across restarts.',
    capability: 'agent:launch',
    mutation: true,
    params: onError,
    result: onErrorState
  })
}
