# RelayGo

Keep one coding conversation across Claude Code and Codex. RelayGo links one chat in each client and reopens it when you switch back. If both windows stay open, your next message can pick up the other chat’s progress. You can start with an older project or switch after an ordinary reply, a refusal or a usage limit.

The skill works with your normal agent login. Its helper runs locally with Node.js 24 or newer. The optional [Claude Code gateway](#optional-claude-code-gateway) adds browser approval for a single OpenAI fallback turn.

## One-command install

With Node.js 24+ and npm installed, run this from any directory.

```sh
npx relaygo
```

If npm asks to install [relaygo](https://www.npmjs.com/package/relaygo), confirm the package name and press **Y**. Use `npx --yes relaygo` to skip that prompt.

This personal install enables history discovery, autosave, conversation memory and linked-chat sync for Claude Code and Codex. It records filtered messages locally across projects. Once you link a pair, updates can reach either provider on your next message. The launcher detects Bash or Zsh. Other shells use in-client offers only.

Open a new terminal and review the RelayGo hooks in Codex with `/hooks`. Review any Claude Code prompts too. Append `--dry-run` to preview, `doctor` to check configuration or `uninstall` to remove both integrations. Default personal installs update automatically from 1.0 onward. For 0.9.x, run `npx relaygo@latest` once. [Read the single-command guide](https://github.com/samsaturn007-git/RelayGo#readme).

## Install from a local copy

Run `node relay.mjs setup` from the extracted installer or this checkout for the same preset. To choose the shell explicitly, run the following command for Zsh. For Bash, replace `zsh` with `bash`. The same command upgrades an earlier RelayGo installation. No npm install, server or extra API keys are needed.

```sh
node relay.mjs install both --history --sync --shell zsh
```

**Using the standalone skill ZIP** — Extract the `relay` folder. Use `node relay/scripts/relay.mjs install both --history --sync --shell zsh` from its parent folder. Every installed copy also includes this helper. You can ask `/relay setup` in Claude Code or `$relay setup` in Codex to preview configuration from a loaded skill.

Check your installation with `node relay.mjs doctor`, or ask `/relay doctor` or `$relay doctor`. It reports the installed copies, hook modes, history discovery and shell blocks. Client trust and the terminal’s active configuration still require a check in the client or shell.

**What you enable** — This personal install records filtered prompts, final replies, progress and Git metadata locally across projects. The following options can be used together.

- `--shell zsh` asks before launch and reopens linked chats. Use `--shell bash` for Bash.
- `--sync` shares updates on your next ordinary message in either linked chat. Both providers can receive saved text. Leave it out if you want to approve every switch at launch.
- `--history` offers local conversations that predate installation. Only a selected chat is imported. Leave it out to skip discovery.

Both `--sync` and `--history` include conversation memory. To skip both features and still reopen linked chats, install with `--context --shell zsh`. For lightweight interruption notes alone, use `--autosave`. To limit capture to one project, use `--project` without `--shell`.

1. Open a new terminal. In Codex open `/hooks`, or use **Settings → Hooks** in the desktop app, and review and trust the RelayGo hooks. [Codex skips untrusted hooks](https://developers.openai.com/codex/hooks/). Review any [Claude Code hook](https://code.claude.com/docs/en/hooks) prompts as well.
2. Work normally. RelayGo remembers new turns as the hooks run. If upgrading, review the updated hooks. Existing notes still work. To pick up an older project, see [Earlier conversations](#earlier-conversations).
3. Run `claude` or `codex` with no arguments in the same Git worktree and branch, including a subdirectory. Outside Git, use the same folder. When the latest checkpoint comes from the other client or an interruption, you'll see a local preview like this one.

```text
RelayGo · Claude Code · usage limit · 3m ago · 4 turns
  Continuing shares the saved conversation and progress with this client.
  "Fix title trimming in src/title.ts"
  Last plan · 1 of 3 complete
  Next · "Preserve leading spaces"
Continue this task? [y/N]
```

**Yes** continues the selected conversation. The skill checks the worktree and picks up the remaining tasks. **No** or Enter opens a fresh chat. Both answers dismiss that offer and keep the checkpoint available. Opening a new chat for unrelated work keeps it separate, even in the same folder.

## One conversation across both clients

1. Ask Claude Code to fix title formatting without changing the public API. Let it finish the turn or stop at a limit.
2. Run `codex` in the same project and accept the offer. Codex starts one chat for this conversation. Tell it to preserve leading spaces too.
3. Run `claude` again and press **Y**. RelayGo reopens the original Claude Code chat and supplies the new constraint and Codex’s progress. The next switch to Codex returns to that same Codex chat.

**Two open windows** — With `--sync`, after you accept the first switch, simply type your next message in the other linked chat. RelayGo attaches updates on that turn, including the latest plan if available. Chat sync only runs on a turn. Let one agent finish before sending work to the other. Simultaneous edits or overlapping unfinished turns can diverge. To stop sharing conversation updates, reinstall both clients without `--sync`, for example with `--history --shell zsh`, and restart them.

**One timeline** — The clients keep separate native histories. To read the filtered conversation from both sides in order, run the following commands from the project folder. Use the absolute path to the extracted helper.

```sh
node "/path/to/relay.mjs" chat
node "/path/to/relay.mjs" chat --list
node "/path/to/relay.mjs" chat ID
```

`chat` shows the latest conversation on this branch, with **You**, **Claude Code** and **Codex** labels. `chat --list` shows each conversation once. Its ID stays the same across switches. `list` shows individual checkpoints for `resume` and `forget`. Add `--json` for structured output.

**How chats reopen** — RelayGo uses [Claude Code’s `--resume`](https://code.claude.com/docs/en/cli-reference) and [Codex’s `resume`](https://developers.openai.com/codex/cli/reference/#codex-resume) with a specific session ID. It checks filenames in the local client profile against the saved session fingerprint. It never guesses based on the most recent chat. A first visit, an unavailable file, an archived session or an incompatible profile can require a new native chat. The saved RelayGo history still travels with the approved handoff. If a client itself refuses to reopen a chat, RelayGo leaves the note available and does not automatically retry. Keep both hooks enabled and trusted.

The `--shell` option adds marked functions to `~/.zshrc` (or `$ZDOTDIR/.zshrc`) or `~/.bashrc`. Use a shell that loads that file. Existing aliases and functions take precedence. Commands with arguments and redirected input or output skip the terminal question.

**Without the shell option** — `node relay.mjs install both --history` installs only the skills and client hooks. A fresh session can display the question in the client. Reply `yes relay` or `no relay` within 15 minutes. A plain “yes” in chat does nothing special. This depends on when the client runs and displays its startup hook. In the tested Codex CLI, the hook ran only after the first message. Only the terminal launcher can select the native chat before it opens. In-client hooks, including desktop hooks, can bring context into the current chat. They cannot redirect the interface to an older chat.

## Earlier conversations

Install with `--history`, then open a new terminal, change into your original project, and run `claude` or `codex`. If there is no current automatic RelayGo handoff on this branch, the terminal offers up to six older local conversations.

```text
RelayGo · Earlier conversations in this project
  1. Claude Code · 2025-08-15 · "Fix title formatting"
  2. Codex · 2025-08-11 · "Test the search parser"
Selecting a chat imports the filtered history and shares it with this client.
Continue the latest [y/N] or choose a number [1–2]
```

Press a number and Enter to pick that chat, or **Y** for the latest one shown. Enter alone declines. The choice dismisses the history picker for this branch across both clients. The in-client question offers the latest match only. Ordinary RelayGo handoffs take priority.

**Browse at any time** from the project folder, including after a dismissal or if the startup list missed a conversation. Use the absolute path to the extracted `relay.mjs`. Replace `ID` with the 12-character ID from the first command.

```sh
node "/path/to/relay.mjs" history
node "/path/to/relay.mjs" preview ID
node "/path/to/relay.mjs" import ID
```

The first two commands only read local data. For long histories, use `preview ID --page N` or `preview ID --json`. Import creates one local copy. Repeating the import for the same unchanged source reuses it. Open either client to accept that handoff, or use `/relay resume ID` in Claude Code or `$relay resume ID` in Codex. These commands also work without automatic discovery. Use the terminal for a private preview. Asking a model to show history can share titles or text with its provider.

**Which chats qualify** — RelayGo checks local JSONL files under `~/.claude/projects` and `~/.codex/sessions`, respecting `CLAUDE_CONFIG_DIR` and `CODEX_HOME`. The startup picker looks for files last modified before you enabled `--history`. Manual browsing also includes newer files and `~/.codex/archived_sessions`. The recorded working directory must match the checkout or one of its subdirectories. Outside Git use the original folder. Switch to the recorded branch if listed. If no branch was recorded, review the match carefully. A moved project, an unsupported format, a deleted transcript or a cloud-only chat may have no match.

**What comes across** — RelayGo filters user and assistant messages, supported task plans and recognized check outcomes. It skips hidden reasoning, setup messages, raw tool results and attachments. A malformed or oversized record can leave gaps. The Git snapshot is taken when you import, so historical file contents cannot be restored. RelayGo never rewrites native session files. When a chat reopens, its own client can append new turns. An imported handoff stays until `forget ID`.

## What the next agent sees

- **Conversation** includes multiline requests, follow-ups and the final replies reported by each client's hooks. Decisions and constraints travel in their original wording. Captured history can include code or private material you or the agent put in a message.
- **Progress** includes the last reported checklist with completed, in-progress and pending tasks, edit targets, Git changes and recognized check outcomes. RelayGo listens for Claude task and todo updates and Codex plan updates. A missing checklist or a stale report leaves the receiving agent to infer what remains from the conversation and actual checkout.
- **Long sessions** have an overview, with history pages available to the skill. To inspect locally, run `node relay.mjs resume ID` and `node relay.mjs resume ID --page 2` if the overview lists multiple pages. Use `--json` without a page to inspect the complete retained record.
- **Limits** apply to text available to hooks. RelayGo skips hidden reasoning, system messages, raw tool output, patch bodies and attachments. Regular autosave does not read transcript files. It cannot restore an exact model state or an unsent draft. It shortens messages past 24,000 characters and prunes middle turns around 512 KiB, keeping the first and latest turns. The handoff flags these omissions. It tracks up to 60 tasks, 24 edit targets and 12 checks per turn. The helper never reads file contents automatically.
- **Lightweight mode** with `--autosave` keeps a filtered 320-character first-line excerpt, Git metadata and up to four check outcomes on interruption. A normal final reply clears the temporary note. Reinstall with this flag to stop recording conversations. Existing notes are retained according to their original expiration rules.

**If the client stops silently** — Some errors, including certain Claude Code API stops, arrive without a final hook. RelayGo leaves the initial checkpoint marked `unfinished`. The prompt appears after a session-end event or two minutes without a checkpoint update. This is an estimate and the original turn may still be running. Check the original session before working on the same files. Unfinished checkpoints older than 24 hours are cleared on the next history lookup. If the initial prompt hook never ran, RelayGo can only recover from the current files and the goal you supply.

## Optional manual handoff

For example, suppose you added a failing test for whitespace-only titles. Before closing Claude Code, enter the following prompt.

```text
/relay save Keep the public API stable. Include the failing test and what still needs fixing.
```

Open Codex in the same checkout and enter the following prompt.

```text
$relay resume
```

The new agent can inspect changes since the save, reproduce the failing test and finish the fix. To go the other way, use `$relay save` and `/relay resume`. These are chat prompts. In a shell, `npx relaygo resume` prints the checkpoint and compares it with the worktree. If you extracted the installer ZIP, run `node /path/to/relay.mjs resume` from the project directory.

| Task | Claude Code | Codex |
| --- | --- | --- |
| Preview setup and available modes | `/relay setup` | `$relay setup` |
| Check the installation | `/relay doctor` | `$relay doctor` |
| Save progress | `/relay save` | `$relay save` |
| Continue the latest automatic or manual save | `/relay resume` | `$relay resume` |
| Continue a specific save | `/relay resume ID` | `$relay resume ID` |
| Recover after an abrupt stop | `/relay recover Fix blank titles` | `$relay recover Fix blank titles` |
| Inspect Git state and the last gateway turn | `/relay status` | `$relay status` |
| Show the shared conversation | `/relay chat` | `$relay chat` |
| List conversations on this branch | `/relay chat --list` | `$relay chat --list` |
| Find older project conversations | `/relay history` | `$relay history` |
| Inspect a filtered conversation | `/relay preview ID` | `$relay preview ID` |
| Save a conversation as a handoff | `/relay import ID` | `$relay import ID` |
| Find a saved task by goal | `/relay list` | `$relay list` |
| Delete one saved note | `/relay forget ID` | `$relay forget ID` |

If you have multiple tasks in progress, use `list` to see their IDs, client and interruption reason. If the original chat is unavailable, use `recover` with the original goal.

## Automatic software updates

The personal launcher and the SessionStart hook can start a short background process at most every six hours. It contacts the public npm registry for `relaygo`, verifies the registry signature and SHA-512 digest, and installs a newer compatible stable skill release. Changes may appear at the next session. Local notes, project names and messages are never included in update requests. No service stays running. Existing hook settings, shell configuration, history cutoff and saves stay in place.

Use `npx relaygo updates status` to see the preference and latest result. To check immediately use `npx relaygo updates check`. To switch checks off or back on, use `npx relaygo updates off` or `npx relaygo updates on`. Preferences in `~/.relay-failover/updates/` survive reinstalling. For a first install without background checks use `npx relaygo --no-auto-update`. To pause a launch use `RELAYGO_NO_UPDATE=1`. You can also use the installed helper in place of `npx relaygo` to manage settings entirely offline.

Project copies, manual-only installations without startup hooks or launchers, and the optional gateway require manual upgrades. To refresh personal skills and keep custom hook modes, use `npx relaygo@latest install both`. Choose one client instead of `both` if needed. Add `--project` for project copies. If a local edit or verification failure blocks an update, inspect it first. RelayGo will leave the affected copy alone.

## Manage the installation

| Command | Effect |
| --- | --- |
| `node relay.mjs doctor` | Check both clients without writing settings or browsing conversations |
| `node relay.mjs doctor --project` | Check only this directory’s project installation |
| `node relay.mjs install both --history --sync --shell zsh --dry-run` | Preview skill, hook and shell paths without writing |
| `node relay.mjs install both --sync --shell zsh` | Link and sync new conversations without looking for older chats |
| `node relay.mjs install both --context --shell zsh` | Reopen linked chats with a terminal question and disable open-window sync and discovery |
| `node relay.mjs install both --history --project` | Install in this project only with the in-client question |
| `node relay.mjs install both --autosave` | Switch to lightweight autosave |
| `node relay.mjs install both` | Install manual skills or update existing copies without changing hook settings |
| `node relay.mjs install both --no-autosave` | Remove RelayGo hooks and shell functions and keep the skills and notes |
| `node relay.mjs uninstall both` | Remove personal skills, hooks and shell functions and keep saved notes |
| `node relay.mjs uninstall both --project` | Remove the project copies |

Use `claude` or `codex` instead of `both` for one client. Personal installs use [Claude Code’s skills directory](https://code.claude.com/docs/en/skills) at `~/.claude/skills/relay` and [Codex’s skills directory](https://developers.openai.com/codex/skills/) at `~/.agents/skills/relay`. Autosave merges handlers into `~/.claude/settings.json` and `~/.codex/hooks.json`. Custom `CLAUDE_CONFIG_DIR` and `CODEX_HOME` settings directories are respected. The installer checks existing skill fingerprints, preserves unrelated JSON settings and stops on invalid hook files or locally edited RelayGo shell blocks. Open a new terminal after installing or removing a shell prompt.

Project installs use `.claude/skills/relay` and `.agents/skills/relay` in the current directory. Project autosave uses `.claude/settings.local.json` and `.codex/hooks.json`. These hook commands contain local absolute paths. Keep them local and rerun the installer after moving a project or upgrading Node. Use one scope per client to avoid duplicate hooks. Include `--project` when updating or disabling project hooks.

## Local data and limits

- Each save writes a plain JSON note under `~/.relay-failover/handoffs/` for this Git worktree. Subdirectories share notes. Other clones and worktrees have separate histories. Outside Git, launch both clients in the same directory. Keep the same local user account. A sandbox may ask for permission to write the note.
- Save stores the text you supply, timestamp, branch, commit and metadata for up to 60 changed paths. It skips some common sensitive paths and rejects some credential patterns. Keep secrets out of notes and filenames. Path comparisons use status, size and modification time, so review the current diff before relying on old results.
- The helper makes no provider requests. It filters many common credentials but cannot guarantee removal. After you accept a handoff or explicitly request a resume, the receiving client can send saved content to its provider. With `--sync`, future messages in that pair can also send updates without another question. Review locally with `node relay.mjs resume ID` from the checkout. Use the absolute path to `relay.mjs` if RelayGo lives elsewhere.
- Ordinary conversation checkpoints roll forward within one session and branch and expire after seven days without updates. Unfinished turns expire after 24 hours. Expiration is applied at the next history lookup. Confirmed interruptions and manual saves persist until you use `forget ID`. A linked conversation keeps its stable ID across per-client checkpoints. The latest copy carries the links. When all current copies expire, an older imported note may only cover the original conversation. Deleting a note removes that ID only. Use `list` to find other copies.
- The helper never restores files, runs saved commands or changes branches. Check the original client before editing the same files concurrently.

## Optional Claude Code gateway

The full package includes a loopback proxy and browser console. Codex uses the handoff skill. Live routing starts from Claude Code. OpenAI API usage here is separate from running the Codex client.

Use Node.js 24 or newer in a source checkout of the GitHub repository. The public npm installer omits the gateway.

```sh
npm ci
npm run build
node relay.mjs demo
```

Open [the local demo](http://127.0.0.1:4317), choose **Simulate refusal**, and try **Preview context**. The demo uses local fixtures and an in-memory database. Stop it with Ctrl+C.

For live use, set `ANTHROPIC_API_KEY` and `OPENAI_API_KEY` in your shell through your normal secrets manager. Both providers can bill for a single turn. Omitting the OpenAI key disables fallback. In the target project run the following command.

```sh
node /absolute/path/to/RelayGo/relay.mjs claude --autosave
```

1. Open the private console link and leave it open. Set the model order, provider blocks and expiry in **Routing rules**. Press Enter in the terminal. With `--autosave`, the launcher checks for an interrupted task before starting Claude Code. Closing Claude Code stops this gateway.
2. The launcher uses [Claude Code bare mode](https://code.claude.com/docs/en/cli-reference) with a temporary copy of the RelayGo skill. This skips normal customization discovery, including CLAUDE.md and personal hooks. Conversation capture requires the regular clients with hooks. In this bare mode, `--autosave` on `claude` or `start` captures the latest user task excerpt and Git state directly at a detected refusal or rate limit. It can save before a browser decision. Check for subsequent work if you also approve a fallback.
3. When a possible refusal is detected, inspect the destination and translated payload. It can contain code, credentials and tool results. Approve only if you want that turn sent to OpenAI. Declining or letting the prompt expire keeps the original response. The next turn starts with Anthropic.

For two separate terminals use `node /absolute/path/to/RelayGo/relay.mjs start` and the printed Claude command. Keep the console URL and temporary proxy key private. Live mode uses port 4318 by default. Use `--port` for another project. Gateway rules and turn metadata are separate from saved handoffs. The log and CSV exclude prompt text, response text, tool contents and keys. Unsupported inputs and turns that already emitted tools stay on the original route.

## Development

Run `npm ci`, `npm run check`, `npm test` and `npm run build`. The optional `npm run test:skills` generates both session formats before installation and verifies an imported Claude Code → Codex → Claude Code round trip against local model fixtures in a disposable home, including the information received by each model. `npm run test:claude` verifies an approved gateway turn with the real Claude Code CLI and local fakes. Neither requires paid keys. Build the installer ZIP and standalone skill ZIP with `npm run pack:skills` (requires the zip utility).

See the [implementation notes](implementation.md) and [detector evidence](evidence.md) for supported inputs and test limitations.
