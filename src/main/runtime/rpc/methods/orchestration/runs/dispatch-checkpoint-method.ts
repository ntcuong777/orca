import { isDeepStrictEqual } from 'node:util'
import { isOrcaSessionId } from '#shared/agent-session/identity/orca-session-address'
import {
  DispatchCheckpointParams,
  DispatchCheckpointResult
} from '#shared/rpc-contract/orchestration/orchestration-params'
import { sessionCallerOf } from '../../../../orchestration/addressing/orchestration-caller-identity'
import { readDispatchCheckpoint } from '../../../../orchestration/db/dispatch-context/dispatch-checkpoint'
import { OrchestrationError } from '../../../../orchestration/orchestration-error'
import {
  CHECKPOINT_UNAVAILABLE,
  dispatchCheckpointDatabase,
  liveCheckpointSession
} from '../../../orchestration/callers/dispatch-checkpoint-caller'
import { defineOrchestrationMethod } from '../access/orchestration-method-access'

export const ORCHESTRATION_DISPATCH_CHECKPOINT_METHOD = defineOrchestrationMethod({
  name: 'orchestration.dispatchCheckpoint',
  permission: 'workspace',
  share: 'not-shared',
  params: DispatchCheckpointParams,
  access: {
    kind: 'localOnly',
    targets: { run: 'run', task: 'task', dispatch: 'dispatch' }
  },
  handler: (params, ctx) => {
    const db = dispatchCheckpointDatabase(ctx.runtime, ctx)
    const caller = sessionCallerOf(ctx.orchestrationCaller)
    if (!caller || !isOrcaSessionId(caller.sessionId)) {
      throw new OrchestrationError('forbidden', CHECKPOINT_UNAVAILABLE)
    }
    try {
      // Startup readiness can yield between admission and this synchronous read.
      if (!isDeepStrictEqual(caller, liveCheckpointSession(db, caller.sessionId))) {
        throw new OrchestrationError('forbidden', CHECKPOINT_UNAVAILABLE)
      }
      const progress = readDispatchCheckpoint(db, params, caller)
      if (!progress) {
        throw new OrchestrationError('forbidden', CHECKPOINT_UNAVAILABLE)
      }
      if (progress.session) {
        const assignee = liveCheckpointSession(db, progress.session)
        if (
          assignee.terminalHandle !== null ||
          assignee.orcaSessionId !== progress.session ||
          assignee.workspaceId !== caller.workspaceId
        ) {
          throw new OrchestrationError('forbidden', CHECKPOINT_UNAVAILABLE)
        }
      }
      return DispatchCheckpointResult.parse({
        ...params,
        present: progress.present,
        updatedAt: progress.updatedAt
      })
    } catch {
      // Never echo a row, schema details or storage errors across the boundary.
      throw new OrchestrationError('forbidden', CHECKPOINT_UNAVAILABLE)
    }
  }
})
