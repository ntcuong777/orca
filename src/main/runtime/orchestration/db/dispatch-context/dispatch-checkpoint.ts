import { parseOrcaSessionAddress } from '#shared/agent-session/identity/orca-session-address'
import { parseWorkerTerminalHostScope } from '#shared/orchestration/workers/worker-terminal-host-scope'
import { isRecord } from '#shared/validation/record'
import type { OrchestrationSessionCaller } from '../../addressing/orchestration-caller-identity'
import type { OrchestrationDbConnection } from '../orchestration-db'
import { currentRunCoordinatorOrcaSessionIdSql } from '../runs/run-coordinator-orca-session'

// A single SQLite snapshot fences takeovers and retries without opening a transaction or reading the task spec.
const LOCAL_DISPATCH_PROGRESS = `
  SELECT d.host_scope, d.assignee_handle, d.assignee_orca_session_id, d.assignee_pane_key,
         d.process_incarnation, d.progress_note, d.progress_updated_at
  FROM dispatch_contexts d
  JOIN tasks t ON t.id = d.task_id AND t.run_id = d.run_id
  JOIN runs r ON r.id = d.run_id
  WHERE r.id = ? AND t.id = ? AND d.id = ?
    AND r.legacy = 0 AND r.home_database = 'this_database'
    AND ${currentRunCoordinatorOrcaSessionIdSql('r')} = ?
    AND t.status = 'dispatched' AND t.completed_at IS NULL
    AND d.status = 'dispatched' AND d.completed_at IS NULL AND d.capability_revoked_at IS NULL
    AND d.acts_for IS NULL AND length(trim(d.assignee_handle)) > 0
    AND d.dispatched_at IS NOT NULL AND d.termination_reason IS NULL
    AND NOT EXISTS (SELECT 1 FROM peer_runs WHERE run_id = r.id)
    AND NOT EXISTS (SELECT 1 FROM remote_placements WHERE task_id = t.id)
    AND NOT EXISTS (SELECT 1 FROM remote_dispatches WHERE dispatch_id = d.id)
    AND NOT EXISTS (SELECT 1 FROM remote_dispatch_attachments WHERE dispatch_id = d.id)
    AND NOT EXISTS (SELECT 1 FROM federated_dispatches WHERE dispatch_id = d.id)
    AND NOT EXISTS (SELECT 1 FROM worker_dispatches WHERE dispatch_id = d.id AND state <> 'ready')
    AND d.rowid = (SELECT MAX(rowid) FROM dispatch_contexts WHERE task_id = t.id)
    AND NOT EXISTS (
      SELECT 1 FROM dispatch_contexts other WHERE other.task_id = t.id AND other.id <> d.id
        AND other.status IN ('pending', 'dispatched')
    )`

export function readDispatchCheckpoint(
  { db }: OrchestrationDbConnection,
  { run, task, dispatch }: { run: string; task: string; dispatch: string },
  caller: OrchestrationSessionCaller
) {
  const row = db.prepare(LOCAL_DISPATCH_PROGRESS).get(run, task, dispatch, caller.orcaSessionId)
  if (!isRecord(row)) {
    return null
  }
  const { host_scope: scope, progress_note: note, progress_updated_at: updatedAt } = row
  if (
    scope !== null &&
    (typeof scope !== 'string' || parseWorkerTerminalHostScope(scope)?.kind !== 'local')
  ) {
    return null
  }
  // Session-only assignment has no terminal scope. An unstamped terminal proves no host.
  const session =
    scope === null && typeof row.assignee_handle === 'string'
      ? parseOrcaSessionAddress(row.assignee_handle)
      : null
  if (
    scope === null &&
    (!session ||
      row.assignee_orca_session_id !== session ||
      row.assignee_pane_key !== null ||
      row.process_incarnation !== null)
  ) {
    return null
  }
  if (note === null && updatedAt === null) {
    return { session, present: false, updatedAt: null }
  }
  return typeof note === 'string' && note.trim().length > 0
    ? { session, present: true, updatedAt }
    : null
}
