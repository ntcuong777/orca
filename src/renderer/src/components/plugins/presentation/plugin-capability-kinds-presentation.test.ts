import { expect, it } from 'vitest'
import {
  PLUGIN_CAPABILITY_DESCRIPTIONS,
  PLUGIN_CAPABILITY_KINDS
} from '../../../../../shared/plugins/capabilities/plugin-capabilities'
import { pluginAccessAreaTags, pluginCapabilityIcon } from './plugin-capability-icons'
import {
  pluginCapabilityDescription,
  shownPluginCapabilities
} from './plugin-capability-presentation'

const english = (_key: string, fallback: string) => fallback

it.each(PLUGIN_CAPABILITY_KINDS)('presents %s with its own icon, area and words', (kind) => {
  expect(pluginCapabilityIcon(kind)).not.toBe(pluginCapabilityIcon('unknown:kind'))
  expect(pluginAccessAreaTags([kind], [], english)).toHaveLength(1)
  expect(pluginCapabilityDescription(kind, 'no words', english)).not.toBe('no words')
})

it('says of prompt:read what the host says of it, under Agents', () => {
  expect(pluginCapabilityDescription('prompt:read', 'no words', english)).toBe(
    PLUGIN_CAPABILITY_DESCRIPTIONS['prompt:read']
  )
  expect(pluginAccessAreaTags(['prompt:read'], [], english)).toMatchObject([{ label: 'Agents' }])
})

it('lists prompt:read only for a plugin with a worker', () => {
  const asked = [{ kind: 'prompt:read' }]
  expect(shownPluginCapabilities(asked, { worker: false })).toEqual([])
  expect(shownPluginCapabilities(asked, { worker: true })).toEqual(asked)
})
