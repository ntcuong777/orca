import { expect, it } from 'vitest'
import { pluginManifestSchema } from '../manifest/plugin-manifest'
import { fingerprintPluginConsent } from '../approval/plugin-consent-fingerprint'
import {
  pluginUpdateAccessGrowth,
  pluginUpdateGrowsAccess
} from '../approval/plugin-update-access-growth'
import { PLUGIN_HOST_API } from '../workers/plugin-host-api'
import { pluginHostMethodRelease } from '../workers/plugin-host-api-releases'
import { PLUGIN_CAPABILITY_KINDS, PLUGIN_CAPABILITY_SINCE } from './plugin-capabilities'
import { reachablePluginCapabilities } from './plugin-capability-reach'

const manifest = (kinds: string[], engine = '>=1.4.259') => ({
  manifestVersion: 2,
  id: 'desk-cards',
  name: 'Desk',
  version: '0.1.0',
  engines: { orca: engine },
  execution: 'trusted-worker',
  pluginApi: 1,
  main: 'worker.js',
  capabilities: kinds.map((kind) => ({ kind }))
})

const issues = (value: unknown) =>
  pluginManifestSchema.safeParse(value).error?.issues.map((issue) => issue.message) ?? []

it('is the last kind, from the release of the method that needs it', () => {
  expect(PLUGIN_CAPABILITY_KINDS.at(-1)).toBe('prompt:read')
  expect(PLUGIN_CAPABILITY_SINCE['prompt:read']).toBe(
    pluginHostMethodRelease(PLUGIN_HOST_API['chat.readPrompts'], 'worker')
  )
})

it('is not named in the consent of a plugin without a worker', () => {
  const asked = [{ kind: 'prompt:read' }]
  expect(reachablePluginCapabilities(asked, 'sandboxed-ui')).toEqual([])
  expect(reachablePluginCapabilities(asked, 'trusted-worker')).toEqual(asked)
})

it('makes Orca ask again when a new version adds it', () => {
  const approved = pluginManifestSchema.parse(manifest(['terminal:read']))
  const update = pluginManifestSchema.parse(manifest(['terminal:read', 'prompt:read']))
  const growth = pluginUpdateAccessGrowth(approved, update)
  expect(growth.capabilities).toEqual(['prompt:read'])
  expect(pluginUpdateGrowsAccess(growth)).toBe(true)
  expect(fingerprintPluginConsent(update, 'same')).not.toBe(
    fingerprintPluginConsent(approved, 'same')
  )
})

it('refuses an engine floor below its release, as for the other rights', () => {
  const refused = issues(manifest(['prompt:read'], '>=1.4.258'))
  expect(refused).toEqual([
    'must be at least >=1.4.259, because capabilities[0].kind needs Orca 1.4.259'
  ])
  expect(refused).toEqual(issues(manifest(['automation:read'], '>=1.4.258')))
  expect(issues(manifest(['prompt:read']))).toEqual([])
})
