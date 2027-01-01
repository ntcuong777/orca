import { afterEach, expect, it } from 'vitest'

// FORK(desk-hermes-model) begin: Use the real planner in the inert plugin launch fixture
import { getDefaultSettings } from '../../../shared/orca-profiles/constants'
import { tokenizeStartupCommand } from '../../../shared/agent-launch/startup/tui-agent-startup-shell'
import type { RuntimeStore } from '../../runtime/construction/runtime-store-contract'
import { resolveAgentTerminalCreateOptions } from '../../runtime/terminal/launch/runtime-agent-terminal-startup'
// FORK(desk-hermes-model) end
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { AGENT_LAUNCH_METHODS } from '../../runtime/rpc/methods/agent-launch/agent-launch'
import { pluginHostCallRevoked } from '../workers/host-api/plugin-host-call-scope'
import { clearPluginOpenedTerminals } from '../workers/host-api/plugin-opened-terminals'
import { bindPluginHostServices } from '../workers/host-api/plugin-host-service-bindings'
import { pluginRuntimeRpc } from './plugin-runtime-rpc'
import { createPluginServiceHostCall } from './plugin-service-host-call'
import { noClientBrowserPages } from '../../runtime/rpc/testing/no-client-browser-pages.test-fixtures'

const plugin = 'test.launcher'
const workspaceId = 'fixture-worktree'
const terminalId = 'term_fixture'
const prompt = 'Summarize this workspace'

afterEach(() => clearPluginOpenedTerminals(plugin))

function launchFixture({ pauseBeforeSpawn = false, pauseBeforePrompt = false } = {}) {
  const controller = new AbortController()
  const paused = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<void>()
  const settled = Promise.withResolvers<void>()
  const terminals: string[] = []
  const writtenPrompts: string[] = []
  // FORK(desk-hermes-model) begin: Record the startup plan without opening a PTY
  const plannedCommands: string[] = []
  const settings = {
    ...getDefaultSettings('/fixture-home'),
    agentPermissionDefault: 'own' as const,
    agentDefaultArgs: { hermes: '-m configured/model -p project' },
    nativeChatProviders: { codex: true }
  }
  const store = { getSettings: () => settings }
  const workspace = {
    id: workspaceId,
    path: '/fixture-worktree',
    connectionId: 'fixture-ssh',
    repo: null,
    folderWorkspace: null
  }
  // FORK(desk-hermes-model) end
  let approved = true

  const runtime = {
    parts: {
      bots: { records: { list: () => [] } },
      host: {
        getRuntimeId: () => 'fixture-runtime',
        // FORK(desk-hermes-model) begin: Share fixture settings with startup
        // was: requireStore: () => ({ getSettings: () => ({ nativeChatProviders: { codex: true } }) })
        requireStore: () => store
        // FORK(desk-hermes-model) end
      },
      chatHost: { getStructuredAgentSessionCreateSupport: async () => ({ supported: true }) },
      catalog: {
        showTerminalWorkspaceLaunchScope: async () => {
          if (pauseBeforeSpawn) {
            paused.resolve()
            await resume.promise
          }
          return { id: workspaceId, path: '/fixture-worktree', connectionId: null }
        }
      },
      tabs: { callerTabLists: { holderOf: async () => undefined } },
      browser: noClientBrowserPages,
      chats: { teammateChatList: () => undefined },
      layout: {
        answerLayoutWrite: async <T>(run: () => Promise<T>): Promise<T & { frameSeq: number }> => ({
          ...(await run()),
          frameSeq: 1
        })
      },
      launches: {
        // FORK(desk-hermes-model) begin: Render explicit Hermes model launches for an inert SSH host
        // was: createTerminal: async (selector: string) => {
        createTerminal: async (
          selector: string,
          options: Parameters<OrcaRuntimeService['parts']['launches']['createTerminal']>[1]
        ) => {
          if (options?.startupAgent === 'hermes') {
            const plan = await resolveAgentTerminalCreateOptions(
              workspace,
              options,
              {
                // oxlint-disable-next-line typescript/consistent-type-assertions -- The planner only reads settings for this SSH scope.
                store: store as unknown as RuntimeStore,
                hostIdentity: 'fixture-runtime',
                toSessionOptions: () => undefined
              },
              options.sessionOptions
            )
            plannedCommands.push(plan.command ?? '')
          }
          // FORK(desk-hermes-model) end
          terminals.push(selector)
          return { handle: terminalId }
        }
      },
      startupPrompts: {
        deliverStartupFollowup: async (
          _handle: string,
          followup: { prompt: string },
          options: { assertBeforePromptWrite?: () => void }
        ) => {
          if (pauseBeforePrompt) {
            paused.resolve()
            await resume.promise
          }
          options.assertBeforePromptWrite?.()
          writtenPrompts.push(followup.prompt)
          return true
        }
      }
    }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fixture supplies the runtime methods reached by terminal launch.
  const callRuntime = pluginRuntimeRpc(
    runtime as unknown as OrcaRuntimeService,
    AGENT_LAUNCH_METHODS
  )
  const services = bindPluginHostServices({
    pluginsDataDir: '',
    delegate: {
      callRuntime: (...args) => callRuntime(...args).finally(settled.resolve),
      resolveActiveWorktreeContext: async () => null,
      listTerminals: async () => ({ terminals: [] }),
      sendTerminal: async () => ({ accepted: false }),
      dispatchPluginNotification: async () => ({ delivered: false })
    }
  })
  const hostCall = createPluginServiceHostCall(() => ({
    grantedCapabilities: ['agent:launch'],
    services,
    audit: { record: async () => undefined },
    scope: {
      signal: controller.signal,
      assertActive() {
        if (!approved) {
          throw pluginHostCallRevoked()
        }
      }
    }
  }))
  return {
    launch: (firstPrompt?: string) =>
      hostCall(
        plugin,
        'agent.launch',
        { workspaceId, agent: 'codex', ...(firstPrompt ? { prompt: firstPrompt } : {}) },
        'worker'
      ),
    // FORK(desk-hermes-model) begin: Test launch arguments across the plugin service boundary
    launchModel: (agent: string, model: string) =>
      hostCall(plugin, 'agent.launch', { workspaceId, agent, model }, 'worker'),
    plannedCommands,
    // FORK(desk-hermes-model) end
    revoke: () => {
      approved = false
    },
    abort: () => controller.abort(),
    paused: paused.promise,
    resume: resume.resolve,
    settled: settled.promise,
    terminals,
    writtenPrompts
  }
}

it.each(['abort', 'revoke'] as const)(
  'does not spawn after %s during workspace resolution',
  async (cancellation) => {
    const fixture = launchFixture({ pauseBeforeSpawn: true })
    const launch = fixture.launch()
    await fixture.paused
    fixture[cancellation]()
    fixture.resume()
    await expect(launch).resolves.toMatchObject({ ok: false })
    expect(fixture.terminals).toEqual([])
  }
)

it('withholds the prompt when approval is revoked while the composer opens', async () => {
  const fixture = launchFixture({ pauseBeforePrompt: true })
  await expect(fixture.launch(prompt)).resolves.toEqual({ ok: true, value: { terminalId } })
  await fixture.paused
  fixture.revoke()
  fixture.resume()
  await fixture.settled
  expect(fixture.writtenPrompts).toEqual([])
})

// FORK(desk-hermes-model) begin: Verify the model reaches Hermes as one intact argument
it('applies an explicit Hermes model on the resolved host and retains the profile', async () => {
  const fixture = launchFixture()
  await expect(fixture.launchModel('hermes', 'provider/model+fast@2026:free')).resolves.toEqual({
    ok: true,
    value: { terminalId }
  })
  const parsed = tokenizeStartupCommand(fixture.plannedCommands[0], 'posix')
  expect(parsed.ok ? parsed.tokens : parsed).toEqual([
    'hermes',
    '--tui',
    '-p',
    'project',
    '--model=provider/model+fast@2026:free'
  ])
})

it('keeps the brackets of a Hermes model with a wide context window in one argument', async () => {
  const fixture = launchFixture()
  await expect(fixture.launchModel('hermes', 'provider:model@key[1m]')).resolves.toMatchObject({
    ok: true
  })
  const parsed = tokenizeStartupCommand(fixture.plannedCommands[0], 'posix')
  expect(parsed.ok ? parsed.tokens : parsed).toContain('--model=provider:model@key[1m]')
})

it.each([
  ['codex', 'provider/model'],
  ['hermes', '--yolo'],
  ['hermes', 'model\n'],
  ['hermes', 'model; false']
])('refuses %s model %j before starting a terminal', async (agent, model) => {
  const fixture = launchFixture()
  await expect(fixture.launchModel(agent, model)).resolves.toMatchObject({ ok: false })
  expect(fixture.terminals).toEqual([])
})
// FORK(desk-hermes-model) end
