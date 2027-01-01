import {
  isOrcaSessionId,
  type OrcaSessionId
} from '#shared/agent-session/identity/orca-session-address'
import { agentSessionLeaseAdmitsWriter } from '#shared/agent-session/lifecycle/leases/agent-session-lease-adjudication'
import { getStructuredAgentSessionHost } from '../../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { isHostShuttingDown } from '../../../../host/host-shutdown-state'
import type { OrcaRuntimeService } from '../../../orca-runtime'
import {
  type OrchestrationSessionParty,
  sessionPartyFromWorkerIdentity
} from '../../../orchestration/addressing/orchestration-party'
import { canonicalOrcaSessionId } from '../../../orchestration/addressing/session-lineage/canonical-orca-session-id'
import type { OrchestrationDb } from '../../../orchestration/db/orchestration-db'
import { isRecordedStructuredWorkerSession } from '../../../orchestration/terminal-authority/structured-sessions/structured-worker-authority'
import { OrchestrationError } from '../../../orchestration/orchestration-error'
import {
  structuredWorkerHostScope,
  structuredWorkerIdentities,
  structuredWorkerProcessIncarnation
} from '../../../orchestration/terminal-authority/structured-sessions/structured-worker-identity'
import type { RpcRequest } from '../../core'
import type { RpcDispatchStreamingOptions } from '../../dispatch/dispatcher-stream-options'
import type { ResolvedOrchestrationRequest } from './orchestration-session-caller'

export const CHECKPOINT_UNAVAILABLE = 'Local dispatch checkpoint unavailable.'

/** Only explicit refusals are permission failures. Never forward storage messages or data. */
export function checkpointErrorCode(error: unknown): 'forbidden' | 'runtime_error' {
  return error instanceof OrchestrationError && error.code === 'forbidden'
    ? 'forbidden'
    : 'runtime_error'
}

export function admitDispatchCheckpoint(
  runtime: OrcaRuntimeService,
  request: RpcRequest,
  options: RpcDispatchStreamingOptions
): ResolvedOrchestrationRequest {
  const db = dispatchCheckpointDatabase(runtime, options)
  const evidence = request.orchestrationCompatibilityEvidence
  const sessionId = evidence?.agentSessionId
  if (
    request.orchestrationPeerRun !== undefined ||
    request.executionHost !== undefined ||
    request.orchestrationRequestId !== undefined ||
    evidence?.host !== undefined ||
    typeof sessionId !== 'string' ||
    !isOrcaSessionId(sessionId)
  ) {
    throw new OrchestrationError('forbidden', CHECKPOINT_UNAVAILABLE)
  }
  return {
    request: { ...request, orchestrationCompatibilityEvidence: { agentSessionId: sessionId } },
    caller: liveCheckpointSession(db, sessionId)
  }
}

/** Verify the live local owner and lease fence without starting a host or rehydrating workers. */
export function liveCheckpointSession(
  db: OrchestrationDb,
  sessionId: OrcaSessionId
): OrchestrationSessionParty & {
  sessionId: OrcaSessionId
  workspaceId: string
  runtimeFence: number
} {
  const selected = getStructuredAgentSessionHost()?.deps.store.selectWritableRecord(sessionId)
  if (selected?.kind === 'unreadable') {
    throw new OrchestrationError('runtime_error', CHECKPOINT_UNAVAILABLE)
  }
  const record = selected?.kind === 'writable' ? selected.record : null
  if (
    !record ||
    record.sessionId !== sessionId ||
    record.lease.sessionId !== sessionId ||
    !record.location.workspaceId.trim() ||
    !structuredWorkerHostScope(record.location) ||
    !agentSessionLeaseAdmitsWriter(record.lease)
  ) {
    throw new OrchestrationError('forbidden', CHECKPOINT_UNAVAILABLE)
  }
  const root = canonicalOrcaSessionId(sessionId)
  // Rehydrating a missing worker identity would notify crew watchers even on a refusal.
  const worker = structuredWorkerIdentities.getBySessionId(root)
  const coldWorker =
    !worker &&
    (isRecordedStructuredWorkerSession(root, db) ||
      db.workerTerminals.getWorkerTerminalResourceByProcessIncarnation(
        structuredWorkerProcessIncarnation(root)
      ) !== undefined)
  const party = sessionPartyFromWorkerIdentity(root, worker, coldWorker)
  if (!party || (worker && worker.hostScope.kind !== 'local')) {
    throw new OrchestrationError('forbidden', CHECKPOINT_UNAVAILABLE)
  }
  return {
    ...party,
    sessionId,
    workspaceId: record.location.workspaceId,
    runtimeFence: record.lease.runtimeFence
  }
}

export function dispatchCheckpointDatabase(
  runtime: OrcaRuntimeService,
  transport: RpcDispatchStreamingOptions
) {
  const { orchestration } = runtime.parts
  const { orchestrationDatabase } = orchestration
  if (
    process.env.ORCA_LOCAL_CHECKPOINT_READ !== '1' ||
    transport.caller?.kind !== 'local-cli' ||
    (transport.callerScope !== undefined && transport.callerScope.kind !== 'owner') ||
    transport.plugin !== undefined ||
    transport.clientKind !== undefined ||
    transport.pairedDeviceId !== undefined ||
    transport.pairedDeviceParentId !== undefined ||
    transport.authenticatedCallerFingerprint !== undefined ||
    !orchestrationDatabase.servicesStarted ||
    orchestrationDatabase.closedForQuit ||
    isHostShuttingDown()
  ) {
    throw new OrchestrationError('forbidden', CHECKPOINT_UNAVAILABLE)
  }
  const db = orchestration.openedDb
  if (!db || db.isClosed) {
    throw new OrchestrationError('forbidden', CHECKPOINT_UNAVAILABLE)
  }
  return db
}
