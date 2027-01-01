// What the launch hook is told about an agent terminal beyond its command, and which starts it is
// not asked about because they start no process.
import { getConnectionExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { isRestoreSpawnIntent } from '../../../../shared/terminal/pty/admission/spawn-admission-contract'
import { attachOnlyViewOf } from '../../../pty/delivery/attach-only-view'
import { getProvider } from '../../../providers/pty/registry'

export type AgentLaunchHookStart = {
  sessionId?: string
  connectionId?: string | null
  spawnIntent?: unknown
  resumeOrigin?: unknown
  resumeProviderSession?: unknown
  attachOnlyView?: unknown
}

/** Whether a saved terminal's process is still running, so this spawn only attaches to it. */
async function stillRunning(start: AgentLaunchHookStart): Promise<boolean> {
  if (!start.sessionId) {
    return false
  }
  try {
    const provider = getProvider(getConnectionExecutionHostId(start.connectionId))
    return (
      ((await provider.probePtyLiveness?.(start.sessionId)) ??
        provider.hasPty?.(start.sessionId)) === true
    )
  } catch {
    // Unknown is asked: a reattach refused by mistake can be retried, a new program let past cannot.
    return false
  }
}

/** `restore` for a saved terminal or a resumed conversation that starts again; null when nothing
 *  starts. */
export async function agentLaunchHookKind(
  start: AgentLaunchHookStart
): Promise<'launch' | 'restore' | null> {
  if (attachOnlyViewOf(start)) {
    return null
  }
  const restore =
    isRestoreSpawnIntent(start.spawnIntent) ||
    start.resumeOrigin !== undefined ||
    start.resumeProviderSession !== undefined
  if (!restore) {
    return 'launch'
  }
  return (await stillRunning(start)) ? null : 'restore'
}
