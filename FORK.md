# Changes this fork makes to Orca

Every line this fork adds to an upstream file stands between two comments:

```
// FORK(<name>) begin: <what it does, in one line>
// was: <the upstream line, when one was changed>
...
// FORK(<name>) end
```

List them all with `git grep -n 'FORK('`. New code lives in files of its own, which upstream does not have, so
only the marked places can conflict.

## When a merge from upstream conflicts

1. Take the upstream side of the file.
2. Put back each `FORK(...)` block of that file from the old version (`git show ORIG_HEAD:<file>`), or skip the
   change when upstream now does the same.
3. Compare each `was:` line with the new upstream line, and bring both up to date.
4. Run `pnpm check:changed` and `pnpm tc:web`.

`git config rerere.enabled true` makes git repeat a solution you gave once.

After the merge, record which upstream release the branch now holds. In the Nix configuration's checkout:
`pkgs/by-name/or/orca-ide/stamp_release.py --fork <this checkout>`. It writes `orca-upstream-release` and commits
that one file. The Nix package reads its version from there.

## plugin-panel-fill

A plugin panel can cover the workspace: a button in the right sidebar's top chrome, remembered per panel. With custom desktop titlebar controls, the button sits
next to the panel's tabs.

| File                                                                                        | Marked places                                                              |
| ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `src/renderer/src/components/right-sidebar/RightSidebar.tsx`                                | import, hook call, activity bar action, panel card, resize handle and seam |
| `src/renderer/src/components/right-sidebar/activity-bar/right-sidebar-top-activity-bar.tsx` | panel action in either top layout                                          |
| `src/renderer/src/components/right-sidebar/layout/right-sidebar-titlebar-drag-regions.ts`   | measured tab strip excludes the panel action                               |
| `src/renderer/src/components/right-sidebar/layout/right-sidebar-panel-card.tsx`             | the `fill` prop: argument, type, style                                     |

Own files: `plugin-panels/PluginPanelFillButton.tsx` and `plugin-panels/use-plugin-panel-fill.tsx` beside
`RightSidebar.tsx`, and `src/renderer/src/store/plugins/navigation/plugin-panel-fill.ts` with its test.

To drop it: remove the marked blocks, put back the `was:` lines, delete the own files.

## desk-hooks

### Chat lines and what is looked at

What the Desk plugin needs: plugin entries on a chat message (a command whose id starts with `chat-line-`),
and the proposed host methods `chat.reveal`, `chat.send` and `context.readLookingAt`. Stock Orca refuses the
three methods, and the plugin does without them. `chat.send` sends one message to an idle chat through
`agentSession.send`; a working chat, or one that waits for an answer, is refused. A chat with no turn yet has
no status row and reads as no such chat.

| File                                                                        | Marked places                                   |
| --------------------------------------------------------------------------- | ----------------------------------------------- |
| `src/shared/plugins/workers/plugin-host-api-worker-actions.ts`              | import, spread of the three methods             |
| `src/main/plugins/workers/host-api/plugin-host-method-bindings.ts`          | import, spread of the three handlers            |
| `src/main/plugins/view/plugin-host-renderer-actions.ts`                     | `ask` exported and returning the reply, callers |
| `src/main/plugins/view/plugin-view-reply-schema.ts`                         | import, `lookingAt`                             |
| `src/shared/plugins/view/plugin-view-protocol.ts`                           | import, two request kinds, `lookingAt`          |
| `src/renderer/src/components/plugins/view/plugin-view-request-handler.ts`   | import, two cases                               |
| `src/renderer/src/components/plugins/view/plugin-view-host-actions.ts`      | `resolveWorkspace` exported                     |
| `.../native-chat/pane/actions/use-native-chat-context-menu.tsx`             | import, `lineChat` prop (2 places), menu items  |
| `.../native-chat/pane/actions/use-structured-native-chat-pane-commands.tsx` | `lineChat`                                      |

Own files: `plugin-host-api-looking-at.ts`, `plugin-host-looking-at-bindings.ts`, `plugin-host-api-chat-send.ts`,
`plugin-host-chat-send-binding.ts` with its test, `plugin-view-looking-at.ts`,
`NativeChatPluginLineMenuItems.tsx`, and the two `*looking-at.test.ts`.

### Chat forks, usage limits and going on

Plugin facts the Desk plugin reads; each is optional, so a plugin still loads in an Orca without them.

| File                                                                                              | Marked places                                                              |
| ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `src/shared/plugins/events/plugin-events.ts`                                                      | `mainAgent.usageLimit`, and `chatSessionId` with `forkedFromChatSessionId` |
| `src/shared/plugins/workers/plugin-host-api-workspace-create.ts`                                  | the `prompt` of `agent.resume`, its summary line                           |
| `src/main/plugins/workers/host-api/plugin-host-agent-resume-binding.ts`                           | import, argument, send                                                     |
| `src/main/startup/plugin-startup/register-plugin-image-protocol.ts`                               | import, event projection                                                   |
| `src/main/agent-hooks/server/server-ingest-structured.ts`                                         | import, chat facts on the emitted row                                      |
| `src/main/native-chat/agent-session-wire/observations/structured-agent-session-status-summary.ts` | import, cut type, usage limit on the status row                            |

Own files: `src/shared/plugins/events/plugin-chat-facts.ts`, `src/main/plugins/events/plugin-agent-desk-facts.ts`
with its test, and `src/main/plugins/workers/host-api/plugin-resume-prompt.ts` with its test.

### The wall around agents, and paused automations

For the Desk plugin's wall around agents and its stop of everything. `agent.launch.before` is also
asked when a saved terminal restarts its agent (`kind: "restore"`) and for a chat's agent program
(`kind: "chat"`, only words put in front of the program are taken), and names SSH and WSL starts
(`host`). A plugin can make its own launch hook fail closed while it needs that, and can pause
Orca's own automation starts; the Automations page says so and offers "Go on".

| File (under `src/`)                                                        | Marked places                                              |
| -------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `shared/plugins/events/plugin-hook-payloads.ts`                            | `kind` and `host` fields, the hook's summary               |
| `shared/plugins/workers/plugin-host-api-automation-methods.ts`             | import and spread of the launch guard methods              |
| `shared/settings/global-settings-types.ts`                                 | `automationsPausedBy`                                      |
| `main/ipc/pty/spawn/spawn-agent-launch-plugin-hook.ts`                     | imports, args type, restores asked, `kind` and `host`, WSL |
| `main/runtime/agent-session/launch/structured-agent-launch-composition.ts` | import, the chat hook around the composed launch           |
| `main/plugins/hooks/plugin-hook-participants.ts`                           | imports, context field, `failsClosed`, its wiring          |
| `main/plugins/runtime/plugin-runtime-binding.ts`                           | import, `requireStore` type, `pauseSettings`               |
| `main/plugins/workers/host-api/plugin-host-automation-bindings.ts`         | import and spread of the launch guard handlers             |
| `main/automations/automation-service.ts`                                   | imports, `duePasses`, the due pass                         |
| `main/automations/automation-trigger-runs.ts`                              | import, store type, no event taken while paused            |
| `main/automations/automation-scheduled-run-spread.test.ts`                 | `getSettings` in one store fake                            |
| `main/automations/dispatch/automation-dispatch-request.ts`                 | import, no scheduled or retried run while paused           |
| `main/plugins/workers/host-api/plugin-host-service-bindings.ts`            | import, delegate type, `pauseSettings`                     |
| `main/plugins/workers/host-api/plugin-host-method-bindings.ts`             | import, `pauseSettings` in the services type               |
| `renderer/src/components/automations/AutomationsPageFrame.tsx`             | import, the "Paused by" line above the notice              |

Only the plugin that paused may lift or replace its pause; the page's "Go on" always can. A plugin with
`agent.setLaunchHookOnError: deny` whose worker no longer starts keeps launches refused. No page lifts that
alone: disable the plugin.

Own files: `automations/automation-pause.ts`, `automations/automation-pausable-due-passes.ts`, `ipc/pty/spawn/spawn-agent-launch-hook-facts.ts`,
`plugins/hooks/plugin-hook-on-error.ts`, `plugins/workers/host-api/plugin-host-launch-guard-bindings.ts`,
`runtime/agent-session/launch/structured-chat-launch-hook.ts` (all under `main/`),
`shared/plugins/workers/plugin-host-api-launch-guard-methods.ts`, `AutomationsPausedLine.tsx` beside
`AutomationsPageFrame.tsx`, and their tests.

Generated files take no marks: `docs/reference/plugin-host-api.md`, `resources/plugins/declarative/orca.d.ts`,
`resources/plugins/types/orca-host.d.ts`, `src/cli/skills/bundled-skill-guides.ts`, the two plugin-authoring
references and `src/renderer/src/i18n/locales/en.json`. On a conflict take upstream's and run `pnpm generate:plugin-author-typings`,
`generate:plugin-schemas`, `generate:plugin-declarative-typings`, `generate:plugin-authoring-skill-references` and
`sync:localization-catalog`.

To drop it: remove the marked blocks, put back the `was:` lines, delete the own files, run the generators.

## desk-keys

An isolated plugin panel can forward a standalone shortcut for a live, approved
global plugin command. Main checks the registered chord and sends it through
Orca's normal shortcut dispatcher. The dispatcher checks the current command
and app state before execution. Primary chords only, with composition,
native editing chords, and possible Ctrl+Alt/AltGr on Linux and Windows
left with the panel. A browser guest can forward a registered primary
function-key chord to a local Orca renderer. Page bindings and the element
grab binding keep their priority. The browser extension adds no route for
printable keys.

| File (under `src/main/`)                                                       | Marked places                           |
| ------------------------------------------------------------------------------ | --------------------------------------- |
| `plugins/panels/guest-isolation/plugin-frame-guest-policies.ts`                | Opt-in for isolated panels              |
| `browser/guest-lifecycle/input/shortcuts/browser-guest-shortcut-forwarding.ts` | Pass the opt-in to dispatch             |
| `browser/guest-lifecycle/input/shortcuts/browser-guest-shortcut-dispatch.ts`   | Standalone chord eligibility            |
| `plugins/commands/plugin-chord-claims.ts`                                      | Claim a chord without a built-in action |

To drop it, remove the marked changes and restore the original required
built-in action in the claim and dispatch checks.

The workspace palette also offers **Maximize or Restore Plugin Panel**. It
uses the existing panel fill preference for the shown panel. The own file is
`src/renderer/src/components/cmd-j/plugin-panel-fill-quick-action.ts`, with
marked blocks in `quick-actions.ts` and `quick-action-context.ts` beside it.

Own file `browser-guest-shortcut-dispatch.test.ts` beside the guest dispatcher holds the guest
scope and input regression checks: upstream removed its own cases, so only the fork's are left.

Own file `browser-guest-page-chord.ts` beside the guest dispatcher holds the existing
page binding precedence. Restore its match table and function inline when dropping this fork.

## Hermes launch model

The plugin launch schema has no per-call model field, and the launch hook has no per-call identifier
to pair a model with a pending launch. The plugin prompt is delivered after launch. The core change
exposes the existing terminal model machinery to `agent.launch` and teaches that machinery the
Hermes `--model` flag supported by the pinned Hermes TUI parser.

`agent.launch({ workspaceId, agent: 'hermes', model, prompt? })` accepts a model ID of 1–160 ASCII
characters, beginning with a letter or digit and continuing with letters, digits, or `._+:@/-`.
Hermes validates model availability for its configured provider. Explicit model launches refuse
custom executable commands. Without a model, the existing launch path applies.

Marked files: plugin host workspace method schema and bindings, launch option catalog, terminal launch command builder,
startup-query planner, and their tests. The Hermes catalog file owns the model ID grammar and CLI flag mapping.

## trusted-plugin

A plugin copy that this computer's setup trusts (the root-owned `/etc/orca/trusted-plugins.json`, Linux only) is
installed and approved without a question, and may call proposed host methods, as a development folder may. That
right comes from what the list said in this run, never from the lockfile alone, which the person's programs can
write. The methods stay behind their capabilities.

| File                                                                     | Marked places                                                   |
| ------------------------------------------------------------------------ | --------------------------------------------------------------- |
| `src/main/plugins/bootstrap/plugin-bundled-bootstrap-coordinator.ts`     | the `afterBootstrap` option and its call                        |
| `src/main/plugins/bootstrap/plugin-bundled-bootstrap.ts`                 | `bundledInstallIsIntact` exported                               |
| `src/main/plugins/cli/plugin-cli-update.ts`                              | import, a setup install is pinned                               |
| `src/main/plugins/discovery/plugin-discovery.ts`                         | import, `setupTrusted`, the installed results                   |
| `src/main/plugins/installation/plugin-install-publication.ts`            | import, the person's install replaces a setup record            |
| `src/main/plugins/installation/plugin-install-staging.ts`                | imports, removal and write rights of copies                     |
| `src/main/plugins/installation/plugin-removal.ts`                        | imports, `retireSetupTrustedPlugin`, `removeLockEntry`, removal |
| `src/main/plugins/installation/plugin-uninstall.ts`                      | imports, a removed setup plugin stays off                       |
| `src/main/plugins/runtime/plugin-service-host-call.ts`                   | import, `allowProposed`                                         |
| `src/main/plugins/workers/worker-admission/plugin-resident-worker.ts`    | the approved revision                                           |
| `src/main/plugins/workers/worker-admission/plugin-worker-spawn-spec.ts`  | import, `allowProposed`, the spec comparison                    |
| `src/main/startup/plugin-startup/lazy-bundled-plugin-bootstrap.ts`       | imports, the setup run and when it runs again                   |
| `src/main/startup/plugin-startup/main-process-plugins.ts`                | the rollback argument                                           |
| `src/renderer/src/components/plugins/page/PluginDetailPage.tsx`          | import, the source label                                        |
| `src/renderer/src/components/plugins/review/PluginConsentProvenance.tsx` | no commit for a folder                                          |

Own files, all under `src/`: `main/plugins/bootstrap/plugin-setup-*`, `main/plugins/discovery/plugin-setup-vouched.ts`,
`main/plugins/installation/plugin-removable-folders.ts`, `shared/plugins/installation/plugin-setup-trusted.ts`,
`main/startup/plugin-startup/setup-trusted-plugin-*` and
`renderer/src/components/plugins/review/plugin-consent-provenance.test.ts`.

The string in `src/renderer/src/i18n/locales/en.json` takes no mark, as a generated file; `pnpm sync:localization-catalog`
brings it back.

## plugin-transient-panel

An approved worker can call `panel.showTransient` or `panel.dismissTransient` with its own
declared `panelId`. The desktop presents one popup per window. It promotes an already mounted
panel in place, or mounts it once at the app root. The result supplies a handle for dismissal in
the window that opened it. Dismissing returns focus to the prior control if it still exists.

The visible panel gets focus when its guest can receive input. Only the selected frame sees
`orca.plugin.on('orca.panel.transient', listener)` with `{ handle, open: true, input? }` on show
or `{ handle, open: false }` on dismissal. Late listeners receive the latest state. Pass the
handle through the panel's existing worker bridge for `panel.dismissTransient`.

Own files: `plugin-host-api-transient-panel.ts`, `plugin-host-transient-panel-bindings.ts`
and its test, `components/plugins/transient-panel/`, and `RetainedPluginPanels.test.tsx` beside
`RetainedPluginPanels.tsx` (upstream removed its own cases, so only the fork's is left).
Integration points are marked
`FORK(plugin-transient-panel)`.

## prompt-whole-command

A person answers permission prompts outside Orca's window, so a prompt carries what would run and why:
`toolCall` (the whole raw input and its id), `titleByAgent`, `agentWords` and `cuts`. A Codex reason no
longer stands in for the command. Plugin workers read waiting prompts with the proposed method
`chat.readPrompts` under `prompt:read` (see below). The shape and the rules for a reader are in
[docs/reference/permission-prompt-facts.md](docs/reference/permission-prompt-facts.md).

| Marked place                                                            | Change                                        |
| ----------------------------------------------------------------------- | --------------------------------------------- |
| `agent-session-journal-types.ts`, `-schemas.ts`                         | the new fields                                |
| `journal-prompt-body-bounds.ts`                                         | records the cuts; bounds the input at 128 KiB |
| `journal-domain-item-normalization.ts`                                  | a waiting approval gets the agent's words     |
| `acp-timeline-requests.ts`, `acp-form-elicitation.ts`                   | keeps the input; records cuts                 |
| `kimi-dialect.ts`, `antigravity-dialect.ts`                             | the presentation cuts, not the dialect        |
| `claude-structured-prompt-items.ts`, `codex-structured-prompt-items.ts` | the call; Codex reason apart                  |
| `codex-structured-journal-items.ts`                                     | a cut announced command carries its real size |
| `plugin-host-api-looking-at.ts`, `plugin-host-looking-at-bindings.ts`   | adds `chat.readPrompts`                       |
| `acp-tool-timeline.ts`                                                  | keeps a running call's arguments as sent      |
| `codex-file-change-approval-detail.ts`                                  | says how many changes its text leaves out     |

Own files: `agent-session-journal-prompt-facts.ts`, `journal-prompt-agent-words.ts`,
`codex-prompt-facts.ts`, `codex-dropped-changes.ts`, `acp-announced-prompt-input.ts`,
`acp-plan-prompt-input.ts`, `plugin-host-api-chat-prompts.ts`,
`plugin-host-chat-prompts-binding.ts` and their tests (`acp-permission-prompt-facts.test.ts`, `journal-prompt-cuts.test.ts`,
`journal-prompt-agent-words.test.ts`, `plugin-host-chat-prompts-binding.test.ts`,
`claude-prompt-facts.test.ts`, `codex-prompt-announced-input.test.ts`, `codex-question-cuts.test.ts`).
`docs/reference/plugin-host-api.md` is generated: run `pnpm generate:plugin-schemas`.

To drop it: remove the marked blocks, delete the own files, and generate the plugin docs again.

## prompt-read-right

The capability `prompt:read` gives a plugin worker `chat.readPrompts` and nothing else, so reading the waiting
approval questions does not take `terminal:read` and with it every terminal's output. `terminal:read` no longer
gives the method. The capability counts from the same release as the method (host API minor 7).

| File (under `src/`)                                                              | Marked places                        |
| -------------------------------------------------------------------------------- | ------------------------------------ |
| `shared/plugins/capabilities/plugin-capabilities.ts`                             | import, the kind, its release, words |
| `shared/plugins/capabilities/plugin-capability-reach.ts`                         | worker only                          |
| `renderer/src/components/plugins/presentation/plugin-capability-icons.tsx`       | imports, icon, area                  |
| `renderer/src/components/plugins/presentation/plugin-capability-presentation.ts` | the words                            |

The icon and area tables now end in `satisfies Record<PluginCapabilityKind, ...>`: a kind that upstream adds
without an icon or area fails the type check.

The capability is named in `plugin-host-api-chat-prompts.ts` (own file, listed above). Own tests, under `src/`:
`shared/plugins/capabilities/plugin-prompt-read-capability.test.ts`,
`renderer/src/components/plugins/presentation/plugin-capability-kinds-presentation.test.ts` and
`main/startup/plugin-startup/setup-trusted-plugin-prompt-read.test.ts`.

`en.json`, `en-runtime-required.json`, `protected-copy-keys.json`, the schemas under `docs/schemas/plugins/` and the
plugin references under `docs/reference/` take no mark, as generated files. Add the `promptRead` line to `en.json` by
hand (the sync cannot, its fallback is not a literal), then run `pnpm generate:plugin-schemas`,
`sync:localization-catalog`, `sync:localization-protected-copy`, `sync:localization-runtime-catalog` and
`generate:plugin-authoring-skill-references`.

`resources/plugins/declarative/orca-testing.mjs` lists the kinds too: `pnpm generate:plugin-declarative-runtime`
writes it. The other bundles that command writes do not list them.

## listed-bots

At start, desktop and serve, Orca makes each Bot the root-owned `/etc/orca/bots.json` lists and this computer
does not have (not on Windows):

```json
{
  "version": 1,
  "bots": [
    { "name": "Reading", "agent": "hermes", "permissionMode": "ask", "purpose": "one sentence" }
  ]
}
```

All four fields are required, and no others are read: a file with one mistake, over 64 KB, or that someone other
than root can change is left alone as a whole, with a warning. A made Bot gets no first message. A Bot of the same
name in any case is left as it is. The made names are kept in the profile's `listed-bots-made.json`, so a deleted
Bot is not made again. A home folder left at `~/.orca/bots/<name>` is never reused: that Bot is not made, with a
warning.

| Marked place                                              | Change                              |
| --------------------------------------------------------- | ----------------------------------- |
| `src/main/startup/main-process-ready-runtime.ts`          | the call, after the runtime is made |
| `config/build-plugins/main-chunk-classification-rules.ts` | its startup chunk                   |

Own files, under `src/main/startup/profile-startup/`: `computer-listed-bots.ts` and its test, and
`computer-setup-file.ts`, which `computer-agent-commands.ts` reads its file with too.
