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
  checkpointErrorCode,
  dispatchCheckpointDatabase,
  liveCheckpointSession
} from '../../../orchestration/callers/dispatch-checkpoint-caller'
import { defineOrchestrationMethod } from '../access/orchestration-method-access'

export const ORCHESTRATION_DISPATCH_CHECKPOINT_METHOD = defineOrchestrationMethod({
  name: 'orchestration.dispatchCheckpoint',
  permission: 'workspace',
  share: 'not-shared',
  callers: { phone: 'refused', teammate: 'refused' },
  params: DispatchCheckpointParams,
  access: {
    kind: 'localOnly',
    targets: { run: 'run', task: 'task', dispatch: 'dispatch' }
  },
  handler: (params, ctx) => {
    try {
      const db = dispatchCheckpointDatabase(ctx.runtime, ctx)
      const caller = sessionCallerOf(ctx.orchestrationCaller)
      if (!caller || !isOrcaSessionId(caller.sessionId)) {
        throw new OrchestrationError('forbidden', CHECKPOINT_UNAVAILABLE)
      }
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
      const result = DispatchCheckpointResult.safeParse({
        ...params,
        present: progress.present,
        updatedAt: progress.updatedAt
      })
      if (!result.success) {
        throw new OrchestrationError('forbidden', CHECKPOINT_UNAVAILABLE)
      }
      return result.data
    } catch (error) {
      throw new OrchestrationError(checkpointErrorCode(error), CHECKPOINT_UNAVAILABLE)
    }
  }
})
