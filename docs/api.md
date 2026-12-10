# Local API and hubctl

The engine listens on `127.0.0.1:<port>`. Port and token are in `engine.json` in the app data directory
(see [setup](setup.md#data-locations)). Every request except `GET /v1/health` needs
`Authorization: Bearer <token>`. Browser-originated requests (any `Origin` header) are refused.

Errors use the body `{ "error": { "code", "message" } }`:

| Code | HTTP |
|---|---|
| `BAD_REQUEST` | 400 |
| `FORBIDDEN` | 403 |
| `NOT_FOUND` | 404 |
| `CONFLICT` | 409, e.g. a request that was already answered |
| `DIRECTORY_NOT_ALLOWED` | 403 |
| `AUTH_BLOCKED` | 412, the profile is not on a subscription login |
| `CLAUDE_NOT_FOUND` | 424 |

## Endpoints

| Method & path | Body / query | Returns |
|---|---|---|
| `GET /v1/health` | – | `{ ok: true }` |
| `GET /v1/info` | – | engine info: version, claude version, auth per profile |
| `GET /v1/sessions` | `?status=a,b&label=x&environment=dev`; `?before=<ms>&beforeId=<id>` (the last session received) returns the next page | `SessionSummary[]` (newest first, 200 per page) |
| `DELETE /v1/sessions/:id` | – | `{ sessionId }`; 409 while the hub's own process runs |
| `POST /v1/sessions` | `StartSessionParams` (below) | `SessionSummary` |
| `GET /v1/sessions/:id` | – | `SessionSummary` |
| `PATCH /v1/sessions/:id` | `{ name?, labels?, environment? }` | `SessionSummary` |
| `POST /v1/environments/resolve` | `{ cwd, environment }` | `{ name, defined, variables }`: the variables of that environment of the project holding `cwd`, secrets included (see [Environments](#environments)) |
| `GET /v1/runs/defaults` | – | `{ permissionMode }`: the app's default working mode; `hubctl run` passes it to a run that sets none |
| `GET /v1/sessions/:id/timeline` | `?after=<seq>` pages forward; `?before=<seq>` returns the newest events below that seq (oldest first) | `TimelineEvent[]` |
| `GET /v1/sessions/:id/requests` | – | `PendingRequest[]` |
| `POST /v1/sessions/:id/answer` | `{ requestId, answer }` | `PendingRequest` |
| `POST /v1/sessions/:id/message` | `{ text }` | `SessionSummary`; never refused for being busy (see [Messages](#messages)) |
| `POST /v1/sessions/:id/resume` | `{ text? }` | as `message`, default text "Continue where you left off." |
| `POST /v1/sessions/:id/stop` | – | `SessionSummary`; also drops queued messages |
| `POST /v1/sessions/:id/acknowledge` | – | `SessionSummary`; marks the session reviewed ("Tamamlandı"): `needsReview` turns false until a turn ends again |
| `POST /v1/sessions/:id/queue/send` | – | `SessionSummary`; resumes with the queued messages now |
| `DELETE /v1/sessions/:id/queue` | – | `SessionSummary`; drops queued messages without sending them |
| `POST /v1/hooks` | used by `hubctl hook` | hook decision |

### StartSessionParams

```jsonc
{
  "cwd": "/abs/path/inside/an/allowed/directory",   // required
  "prompt": "Run the tests and fix what breaks",    // required
  "name": "nightly", "labels": ["ci"],
  "profileId": "default",
  "appendSystemPrompt": "…",
  "permissionMode": "auto",             // auto | default | acceptEdits | plan | dontAsk; omitted: the settings default (auto)
  "model": "sonnet",
  "allowedTools": ["Read", "Bash(npm test:*)"], "disallowedTools": ["WebFetch"],
  "env": { "FEATURE_FLAG": "1" },        // auth/provider variables are rejected
  "maxTurns": 50, "maxBudgetUsd": 5,
  "waitPolicy": { "mode": "defer_after", "minutes": 30 }   // wait | deny_after | defer_after
}
```

### Answers

```jsonc
// AskUserQuestion: keyed by the question text; multiSelect → array; free text → plain string
{ "kind": "question", "answers": { "Which colour?": "blue", "Which fruits?": ["apple", "plum"] } }
// permission
{ "kind": "permission", "decision": "allow" | "allow_session" | "deny", "message": "optional, for deny" }
```

### Attachments

The app attaches screenshots and images (PNG, JPEG, GIF, WebP, up to 5 MB each), PDFs (up to 20 MB) and
plain-text files (logs, code, data, up to 1 MB) to a message or a new session: the paperclip, paste, or drag
and drop. A pasted text that is only image or PDF paths (a clipboard manager's screenshot, a Finder copy) is
read by the app and attached as those files. At most 10 files and 20 MB per message.

Over RPC, `sessions.message` and `sessions.start` take `attachments: [{ name, mediaType, data }]` (base64);
`sessions.message` may then have empty text. The engine checks each file's bytes against its type, stores it
under `<data dir>/attachments/<session>/` (owner-only) and gives Claude images and PDFs as content blocks and
text files inline. The timeline's `user_message` lists them in `data.attachments` (`{ id, name, mediaType,
size }`); `sessions.attachment` returns one file's bytes. A message queued behind a running claude -p
process keeps its files until it is sent. Deleting a session (or its retention) deletes its files. Engines
that keep attachments list `"attachments"` in `engine.info` `features`; the app sends files only to those.
The local HTTP API stays text-only.

### Messages

Input is never locked, as in Claude Code itself. What a message does depends on the session:

| Session state | Effect |
|---|---|
| Live hub process, a question or permission card is open | The message answers the card: the tool call is declined and Claude gets the text as the user's reply in the same turn |
| Live hub process, no card | Written straight into the running process |
| External `claude -p` process running, permission pending | Answers the permission the same way |
| External `claude -p` process running, nothing pending | Queued (`queuedMessages`); when the process ends, the session resumes in the hub with all queued messages in order |
| Hub process closing | Queued; sent as soon as it has closed |
| Closed | Resumes with `--resume` (plus anything queued before) |

If queued messages cannot be sent (directory no longer allowed, auth guard, the run ended in an error or usage limit),
they stay in the queue and a notice says why; the next message sends them together with it.

### Statuses

`starting · running · waiting_input · waiting_permission · idle · done · error · usage_limit · deferred`

`waiting_input` with `awaitingReply: true` means the turn ended on a **plain-text question** (no card).
Answer it with `POST /v1/sessions/:id/message` (or `hubctl reply`); the session resumes.

`endReason`: `completed · stopped_by_user · error · usage_limit · auth_blocked · max_turns · budget_exhausted · engine_restart · process_exit`

## Outgoing webhooks

The engine sends `POST <url>` with `content-type: application/json` and these headers:
- `x-session-hub-timestamp: <unix seconds>`
- `x-session-hub-signature: sha256=<hex HMAC-SHA256(secret, "<timestamp>.<raw body>")>`

Verify the signature and reject timestamps that are too old. Failed deliveries are retried 4 times with jittered backoff (1 s, 4 s, 16 s). A 4xx response other than 408/429 is not retried.

```json
{
  "event": "session.completed",
  "device": "OFFICE-PC",
  "sentAt": "2026-11-24T12:00:00.000Z",
  "session": {
    "id": "…", "name": "nightly", "labels": ["ci"], "status": "done", "endReason": "completed",
    "origin": "app", "costUsd": 0.42, "inputTokens": 120000, "outputTokens": 8000,
    "usageLimit": null, "lastMessage": "masked final message"
  }
}
```

Events: `session.started`, `session.waiting`, `session.completed`, `session.error`, `session.usage_limit`, `session.deferred`.
A queue service stops its queue on `session.usage_limit`.

## hubctl

```bash
hubctl run [--name N] [--label L]... [--env E] [--no-question-hint] -- <claude args>   # instead of `claude`
hubctl sessions [--status waiting_input,waiting_permission] [--label ci] [--env dev] [--json]
hubctl requests [<session>] [--json]          # what is being asked: commands, questions, options
hubctl answer <session> <request> allow|allow-session|deny [--message "why"]
hubctl answer <session> <request> --answer 2 [--answer "1,3"]...   # one per question; number, label or free text
hubctl reply <session> "use the staging config"                   # plain-text questions
hubctl status
hubctl hook <Event>                                     # used by installed hooks; reads the payload on stdin
```

Session and request ids accept unique prefixes (e.g. `3f2a`).

`hubctl run` also tells the model to end with one clear question when it needs you, because `-p` runs
have no AskUserQuestion tool. Merge or skip this with `--no-question-hint`. With `--output-format json`
or `stream-json`, it forwards the final result's cost and usage to the hub; output passes through unchanged.

A run that chooses no working mode gets the app's default (Settings → Davranış), as sessions started in the
app do. Without it `claude -p` starts in its own mode and every permission waits for you. A run chooses one
with `--permission-mode` or `--dangerously-skip-permissions`, or with `permissions.defaultMode` in a
`--settings` it passes, in the project's `.claude/settings.json` / `settings.local.json` (up to the repository
root) or in the user's `settings.json`; `"default"` there counts as no choice.

### Environments

A session belongs to at most one environment (`dev`, `next`…), shown as a tab in the app. A script
names it with `HUB_ENV`, which the hooks forward, or runs through `hubctl run --env`:

```bash
hubctl run --env next -- -p "Run the checkout suite"      # HUB_ENV plus the environment's variables
HUB_ENV=next claude -p "Run the checkout suite"          # installed hooks: labels the run only
$env:HUB_ENV="next"; claude -p "Run the checkout suite"   # PowerShell
```

`hubctl run --env next` asks the hub for the variables of `next` in the project holding the current
directory and starts claude with them, overriding the same names inherited from the shell, so the run and
the tests it starts point at `next`. It prints the variable names (never values) to stderr. If the hub
cannot be asked (not running, too old), a run with `--env` stops with exit code 1 instead of testing
against whatever the shell points at; a run that only inherited `HUB_ENV` carries on without variables.
An environment the project does not define only labels the run. When the hub itself resumes a run
that declared its environment (you answer its question), the resumed turn gets the same variables. The app is bundled with hubctl outside
`PATH`; Settings → Projects shows each command with its full path, and "Claude'una öğret" gives a
CLAUDE.md section that makes Claude start its own runs this way.

A run that declares no environment is placed by its prompt (the `UserPromptSubmit` hook, which also shows
the prompt in the timeline). A value only one environment of the project has (its URL, the URL's host, an
account) decides; failing that, the one environment the prompt names as an environment: beside "ortam"/"environment"/"env"
("next ortamında", "environment: next"), with a suffix ("dev'de") or quoted (`next`). A bare word never
counts, so "the next step" names nothing. An environment may also list work item states it is tested in
(Settings → Projects → "İş durumu", e.g. `Resolved` on dev, `Next Merged` on next): a prompt that writes
one as a state ("State: Next Merged", "durumu Resolved") is strong evidence like a URL, and "Claude'una
öğret" teaches Claude to pick `--env` from the state of the item it tests.
Anything ambiguous leaves the run without an environment. The session's `environmentSource` says what
placed it: `declared` (HUB_ENV or chosen at start), `inferred` (the prompt, shown dashed with a "~" in
the app), or `owner` (changed by hand, never guessed over afterwards). A HUB_ENV seen on a later hook
replaces a guess.

Names are letters, digits, `.`, `_` and `-`, compared case-insensitively; an invalid value is ignored.
When the working directory belongs to a project (Settings → Projects) that defines the environment,
the session takes the project's spelling. Sessions started from the app also get that environment's
variables, copied at start, plus `HUB_ENV`. Values marked secret never reach paired devices and are
masked in everything that leaves the machine. `sessions.update` with `environment` (or `null`) moves a
session between environments without touching its variables.

`hubctl run` passes the run's own hooks through `--settings`. If the hooks are also installed globally,
the global copies step aside for that process, so nothing registers twice.
