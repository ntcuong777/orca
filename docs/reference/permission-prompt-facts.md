# What a permission prompt says (fork)

A permission prompt of a chat carries, beside the fields Orca draws itself, what would run and why.
All new keys are optional, so an older client reads the prompt as before. This covers chats in Orca's
chat view. An agent that runs in a terminal has no prompt item.

## Who can read it

| Reader        | How                                                                                                 | Guard                                                                                                                                                            |
| ------------- | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Paired client | the prompt item in `agentSession.subscribe`, `agentSession.history`, `agentSession.currentRequests` | pairing and the `workspace` permission of those calls, shared by session; `currentRequests` also needs the client capability `agent-session.current-requests.v1` |
| Plugin worker | `chat.readPrompts` (proposed: development and trusted plugins only)                                 | plugin capability `terminal:read`                                                                                                                                |

Both see the same chats as before. Neither new path answers a prompt.

## One prompt

The answer of `chat.readPrompts({ workspaceId })`. A paired client gets `body`, `itemId`,
`revision` and `agentId` in its journal item.

```json
{
  "unread": [],
  "prompts": [
    {
      "chatSessionId": "0b7c9c1e-5a0e-4f55-9a1d-3f2a6d9b8c11",
      "agent": "hermes",
      "itemId": "<opaque item id>",
      "revision": 1,
      "body": {
        "kind": "approval",
        "title": "recursive delete: rm -r build",
        "titleByAgent": true,
        "detail": null,
        "toolCall": {
          "id": "perm-check-1",
          "inputJson": "{\"command\":\"rm -r build\",\"description\":\"recursive delete\"}"
        },
        "agentWords": {
          "text": "The old build output is stale, so I will delete it and build again.",
          "stepSince": false
        },
        "options": [
          { "id": "allow_once", "label": "Allow once", "intent": "allow_once" },
          { "id": "deny", "label": "Deny", "intent": "reject_once" }
        ],
        "resolution": {
          "state": "pending",
          "selectedOptionId": null,
          "resolvedBy": null,
          "resolvedAt": null
        }
      }
    }
  ]
}
```

A cut prompt also has, in `body`:

```json
"cuts": [{ "field": "toolCall.inputJson", "unit": "bytes", "kept": 131072, "total": 200002 }]
```

| Key                             | Meaning                                                                                                                                                                                                                                                                                                                   |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `toolCall.inputJson`            | The call's raw input as JSON text. `null`: Orca has no whole command to give (no input, `{}`, only blanks, or a Codex file change whose changes Orca does not know; `detail` then names the folder Codex wants to write). No `toolCall` at all: Orca does not know (an older host, a form of an MCP server, a Pi dialog). |
| `toolCall.id`                   | The provider's id of the call, when it gives one.                                                                                                                                                                                                                                                                         |
| `titleByAgent`                  | The title is the agent's own words. Do not show it as the command.                                                                                                                                                                                                                                                        |
| `description`, `decisionReason` | Why, as the provider says it. Codex's reason is in `decisionReason`, never in place of the command.                                                                                                                                                                                                                       |
| `agentWords.text`               | The last text this agent wrote in this turn before the prompt, at most 2000 characters, cut from the front. A sub-agent's prompt has its own words or none; an ACP sub-agent's has none. It is the agent's claim, not a fact.                                                                                             |
| `agentWords.stepSince`          | Another step finished between those words and the prompt.                                                                                                                                                                                                                                                                 |
| `cuts[]`                        | What Orca cut from the prompt: `field`, `unit` (`bytes`, `characters` or `entries`), `kept`, `total`. Any cut that names `toolCall.inputJson` means part of what would run is missing. A cut `toolCall.inputJson` may not be whole JSON: show it as text.                                                                 |
| `shortened` (on the item)       | A page copy was made smaller to fit. `agentSession.item` gives the whole item.                                                                                                                                                                                                                                            |

When `toolCall.inputJson` did not come whole from the request:

- Codex may leave the command or the changes to the item it announced. Orca keeps 64 KiB of that
  text. When it was longer, `cuts` names `toolCall.inputJson` and `detail`, counted in bytes of the
  announced text, and the text ends with Orca's `output truncated` mark.
- A Codex change without a path is left out of that text. The text then opens with a line that says
  how many, and `cuts` names `toolCall.inputJson`, counted in `entries`.
- The announced changes are the current ones: Codex sends `item/fileChange/patchUpdated` only while
  the patch text still streams, before it announces the change and asks. This is read from the source
  of `codex` `rust-v0.179.0` (`core/src/tools/handlers/apply_patch.rs`, `core/src/session/turn.rs`),
  not from a protocol promise.
- An ACP request may leave the input to the call it names. `inputJson` is then the arguments as the
  agent sent them with that call, not Orca's rewrite of them for its rows. `detail` can still show
  that rewrite, which may hold less.
- When the agent sent no arguments, `inputJson` is `null`. Hermes sends none with its calls: the
  command or path on an Orca row is read from the call's text.
- CodeBuddy attaches a plan beside the arguments. Orca adds it to `inputJson` as `plan` and
  `planFilePath`, the keys Claude's plan has. When the plan was cut, or cannot be added (the input is
  not an object, or holds another `plan`), `cuts` names `toolCall.inputJson`.

`unread` in the plugin answer names the waiting chats that could not be read. They still wait.

A reader shows Allow only when it can show the whole of what would run: `toolCall.inputJson` is
there, not `null`, no cut names it, and the item is not `shortened`.

**Keys and tokens are not removed.** `toolCall.inputJson`, `detail`, `description` and
`agentWords.text` can hold them. A reader must hide them before it shows, stores or sends the text.

## What each agent gives

| Agent    | Raw input                                                                                                            | Call id                           | Checked by                                        |
| -------- | -------------------------------------------------------------------------------------------------------------------- | --------------------------------- | ------------------------------------------------- |
| Claude   | the tool's input                                                                                                     | tool use id                       | Orca's code                                       |
| Codex    | the request's command, folder and other fields; the announced command or changes (as text) when the request has none | item id                           | Orca's code and the schema of `codex-cli` 0.179.0 |
| Pi       | none: a confirm dialog has a title and a message                                                                     | none                              | Orca's code                                       |
| OpenCode | `rawInput`, such as `{"command":…}`                                                                                  | ACP `toolCallId`                  | recorded samples in `src/main/acp/fixtures/`      |
| Hermes   | `{"command":…,"description":…}`, or `{"tool":…,"arguments":…}` for an edit                                           | `perm-check-N`, made up by Hermes | Hermes 1.0.6 `acp_adapter` source                 |
| Cursor   | not known                                                                                                            | ACP `toolCallId`                  | not run                                           |
| Copilot  | not known                                                                                                            | ACP `toolCallId`                  | not run                                           |
| goose    | not known                                                                                                            | ACP `toolCallId`                  | not run                                           |
| Kimi     | not known; the command is also in `description`, from its text                                                       | ACP `toolCallId`                  | Orca's code                                       |
| Gemini   | not known                                                                                                            | ACP `toolCallId`                  | not run                                           |

For an ACP agent, Orca takes the request's `rawInput`, else the input of the call the request names.
When neither holds anything, `inputJson` is `null`. Before this change a request with a title showed
the title only. `agentWords` comes from the chat's journal for every agent; no live agent was run to
see what each writes before it asks.
