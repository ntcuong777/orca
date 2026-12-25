import { PLUGIN_STATUS_BAR_API } from './plugin-host-api-status-bar'
import { PLUGIN_WORKSPACE_ACTIONS_API } from './plugin-host-api-workspace-methods'
import { PLUGIN_APPEARANCE_API } from './plugin-host-api-appearance'
import { PLUGIN_TERMINAL_ACTIONS_API } from './plugin-host-api-terminal-methods'
import { PLUGIN_WORKSPACE_CREATE_API } from './plugin-host-api-workspace-create'
import { PLUGIN_AUTOMATION_API } from './plugin-host-api-automation-methods'
import { PLUGIN_AGENT_HISTORY_API } from './plugin-host-api-agent-history'
import { PLUGIN_PROJECT_VISIBILITY_API } from './plugin-host-api-project-visibility'
// FORK(desk-hooks) begin: chat.reveal, chat.send and context.readLookingAt
import { PLUGIN_LOOKING_AT_API } from './plugin-host-api-looking-at'
// FORK(desk-hooks) end

// FORK(plugin-transient-panel) begin: workers can present their own panel
import { PLUGIN_TRANSIENT_PANEL_API } from './plugin-host-api-transient-panel'
// FORK(plugin-transient-panel) end

/** Worker-only methods that act on Orca: its status bar, projects, workspaces, terminals, agents,
 *  agent session history and automations. Spread into PLUGIN_HOST_API. */
export const PLUGIN_WORKER_ACTIONS_API = {
  ...PLUGIN_STATUS_BAR_API,
  ...PLUGIN_APPEARANCE_API,
  ...PLUGIN_WORKSPACE_ACTIONS_API,
  ...PLUGIN_PROJECT_VISIBILITY_API,
  ...PLUGIN_TERMINAL_ACTIONS_API,
  ...PLUGIN_WORKSPACE_CREATE_API,
  ...PLUGIN_AUTOMATION_API,
  // FORK(desk-hooks) begin: chat.reveal, chat.send and context.readLookingAt
  ...PLUGIN_LOOKING_AT_API,
  // FORK(desk-hooks) end
  // FORK(plugin-transient-panel) begin
  ...PLUGIN_TRANSIENT_PANEL_API,
  // FORK(plugin-transient-panel) end
  ...PLUGIN_AGENT_HISTORY_API
}
