import type { CommandHandler } from '../../dispatch/dispatch'
import { RuntimeClientError } from '../../runtime/connection/types'
import {
  DispatchCheckpointParams,
  DispatchCheckpointResult
} from '#shared/rpc-contract/orchestration/orchestration-params'
import { printOrchestrationReceipt } from '../agent-view'
import { getOptionalStringFlag, getRequiredStringFlag } from '../../arguments/flags'
import { callOrchestrationMutation } from '../recovery/mutation-request'
import { isDevCliInvocation } from '../recovery/runtime-compatibility'
import { resolveCoordinatorTerminalHandle } from '../identity/terminal-identity'
import { resolveRecipientReference } from '../../tab-reference/copied-tab-reference'
import { injectedSessionAddress } from '../../../shared/agent-session/lifecycle/launch/agent-session-caller-env'

export const ORCHESTRATION_DISPATCH_HANDLER: Record<string, CommandHandler> = {
  'orchestration dispatch': async ({ flags, client, cwd, json }) => {
    const from = await resolveCoordinatorTerminalHandle(flags, cwd, client)
    const dryRun = flags.has('dry-run') ? true : undefined
    const returnPreamble = flags.has('return-preamble') ? true : undefined
    const toFlag = dryRun ? getOptionalStringFlag(flags, 'to') : getRequiredStringFlag(flags, 'to')
    const to = toFlag ? await resolveRecipientReference(client, toFlag) : toFlag
    const result = await callOrchestrationMutation<{
      dispatch: { id: string; task_id: string; status: string } | null
      injected?: boolean
      dryRun?: boolean
      preamble?: string
    }>(client, flags, 'orchestration.dispatch', {
      task: getRequiredStringFlag(flags, 'task'),
      run: getOptionalStringFlag(flags, 'run'),
      to,
      from,
      inject: flags.has('inject') ? true : undefined,
      dryRun,
      returnPreamble,
      devMode: isDevCliInvocation()
    })
    printOrchestrationReceipt(result, { flags, json }, (value) => {
      if (value.dryRun) {
        return value.preamble ?? ''
      }
      const base = `Dispatched ${value.dispatch?.task_id} -> ${value.dispatch?.id} [${value.dispatch?.status}]`
      return value.preamble ? `${base}\n\n--- Preamble ---\n${value.preamble}` : base
    })
  }
}

export const ORCHESTRATION_DISPATCH_INSPECTION_HANDLERS: Record<string, CommandHandler> = {
  'orchestration dispatch-checkpoint': async ({ flags, client, json }) => {
    if (
      client.isRemote ||
      flags.get('environment') !== 'local' ||
      flags.has('pairing-code') ||
      !json
    ) {
      throw new RuntimeClientError('invalid_argument', 'Use --environment local --json.')
    }
    const input = DispatchCheckpointParams.safeParse({
      version: 1,
      run: getRequiredStringFlag(flags, 'run'),
      task: getRequiredStringFlag(flags, 'task'),
      dispatch: getRequiredStringFlag(flags, 'dispatch')
    })
    if (!input.success) {
      throw new RuntimeClientError('invalid_argument', 'Local dispatch checkpoint unavailable.')
    }
    const params = input.data
    const response = await client.call<unknown>('orchestration.dispatchCheckpoint', params)
    const result = DispatchCheckpointResult.parse(response.result)
    if (
      result.run !== params.run ||
      result.task !== params.task ||
      result.dispatch !== params.dispatch
    ) {
      throw new RuntimeClientError('runtime_error', 'Local dispatch checkpoint unavailable.')
    }
    printOrchestrationReceipt({ ...response, result }, { flags, json }, () =>
      JSON.stringify(result)
    )
  },

  'orchestration dispatch-show': async ({ flags, client, cwd, json }) => {
    const showPreamble = flags.has('preamble') ? true : undefined
    // --from fills preview text rather than asserting caller identity, so it is intentionally unfenced.
    const from = showPreamble
      ? (getOptionalStringFlag(flags, 'from') ??
        injectedSessionAddress() ??
        (await resolveCoordinatorTerminalHandle(flags, cwd, client)))
      : undefined
    const result = await client.call<{
      dispatch: { id: string; task_id: string; status: string } | null
      preamble?: string
    }>('orchestration.dispatchShow', {
      task: getRequiredStringFlag(flags, 'task'),
      preamble: showPreamble,
      from,
      devMode: isDevCliInvocation()
    })
    printOrchestrationReceipt(result, { flags, json }, (value) => {
      if (value.preamble && showPreamble) {
        return value.preamble
      }
      if (!value.dispatch) {
        return 'No dispatch context found.'
      }
      return `${value.dispatch.id} task=${value.dispatch.task_id} [${value.dispatch.status}]`
    })
  },

  'orchestration brief': async ({ flags, client, json }) => {
    const result = await client.call<{
      dispatchId: string
      taskId: string
      fetchedAt: string | null
      preamble: string
    }>('orchestration.brief', {
      dispatch: getRequiredStringFlag(flags, 'dispatch'),
      devMode: isDevCliInvocation()
    })
    printOrchestrationReceipt(result, { flags, json }, (value) => value.preamble)
  }
}
