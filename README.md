# <img src="web/public/relay.svg" width="31" alt=""> RelayGo

[![npm](https://img.shields.io/npm/v/relaygo?color=107c62)](https://www.npmjs.com/package/relaygo)
[![Test and publish](https://github.com/samsaturn007-git/RelayGo/actions/workflows/publish.yml/badge.svg)](https://github.com/samsaturn007-git/RelayGo/actions/workflows/publish.yml)

**Switch between Claude Code and Codex without writing a recap.** RelayGo saves your request, recent replies, decisions and reported checks on your computer. Each agent keeps its own chat. You can read both sides in one local timeline.

Run the installer once in your terminal. It adds the `relay` skill to both clients. Use `/relay` in Claude Code and `$relay` in Codex.

```sh
npx relaygo
```

[Product demo](#product-demo) · [Install](#install) · [First switch](#your-first-switch) · [Chat commands](#use-the-skill-in-chat) · [Terminal commands](#use-the-package-in-a-terminal) · [Privacy](#privacy-and-limits) · [Full guide](docs/guide.md)

## Product demo

Claude Code finds two failing tests. After the handoff, all you need to tell Codex is “Fix it. Run the tests.”

https://github.com/user-attachments/assets/57540120-50cc-4763-90f5-e50ea1c50e3a

This 26-second animation uses scripted agent replies from the [sample project](docs/demo.md). [Download the original video](https://raw.githubusercontent.com/samsaturn007-git/RelayGo/main/launch/output/RelayGo-X.mp4) (1080p MP4, 45 MB).

## Terminal demo

Claude Code finds a bug in a title formatter. Codex fixes it without changing the API. All three tests pass, and Claude Code reviews the change in the original chat.

[![Zsh session showing a Claude Code handoff to Codex, the one-line fix, passing checks and the shared timeline](docs/assets/relaygo-demo.gif)](https://raw.githubusercontent.com/samsaturn007-git/RelayGo/main/docs/assets/relaygo-demo.mp4)

[52-second walkthrough](https://raw.githubusercontent.com/samsaturn007-git/RelayGo/main/docs/assets/relaygo-demo.mp4) · [17-second trailer](https://raw.githubusercontent.com/samsaturn007-git/RelayGo/main/docs/assets/relaygo-trailer.mp4) · [Screenshots and runnable example](docs/demo.md)

The demo uses real CLI sessions with scripted model replies in a disposable project. The launch prompts, diff and test results came from that run.

## Install

Use [Node.js 24+](https://nodejs.org/en/download) with npm, [Claude Code](https://code.claude.com/docs/en/overview) and [Codex](https://developers.openai.com/codex/cli/). Sign in to both clients as usual. The skill needs no extra API keys or server.

> [!IMPORTANT]
> The default setup saves filtered messages locally across projects. Accepting a handoff can share them with the receiving provider. After you link two chats, your next message in either can also send updates. Preview changes with `npx relaygo --dry-run` or [choose a narrower setup](#choose-what-to-enable).

1. Run `npx relaygo` in a terminal from any directory. Confirm the package name if npm asks.
2. Open a **new terminal**. In Codex, review the RelayGo hooks under [`/hooks`](https://developers.openai.com/codex/hooks/). Review any [Claude Code hook prompts](https://code.claude.com/docs/en/hooks) too.
3. Run `npx relaygo doctor`. With the default install, both clients should show `skill current`, `hooks sync` and `history on`. Check hook trust in the clients themselves.

Prefer a standalone skill? [Download the skill ZIP from Releases](https://github.com/samsaturn007-git/RelayGo/releases/latest) and follow the [local installation guide](docs/guide.md#install-from-a-local-copy).

## Your first switch

1. In Claude Code, try a request like “Find out why blank titles disappear. Stop before editing.”
2. Wait for the turn to finish. Open a terminal in the **same Git worktree and branch** and run `codex` without arguments. Outside Git, use the same folder.
3. In Bash or Zsh, review the task at `Continue this task? [y/N]`. Press **Y** and **Enter** to share it, or **Enter** alone to start fresh. The checkpoint stays available either way.
4. Ask Codex to fix the bug and run the tests. Run `claude` and accept the return handoff. RelayGo reopens the original chat when available.

**Both windows still open?** After the first switch, send your next message in the other linked chat. Sync brings the latest changes into that turn. Let one agent finish before the other edits the same files.

**Using a desktop client or another shell?** Reply `yes relay` or `no relay` to the in-chat offer. It may appear after your first message. In-chat offers bring context into the current chat. Only the Bash and Zsh launchers can select an earlier chat before startup.

## Use the skill in chat

When several tasks share a branch, save a checkpoint for the one you want to continue. In **Claude Code**, enter this prompt before closing the session.

```text
/relay save Keep the formatTitle API. Include the failing tests, what we tried and the next step.
```

In **Codex**, paste the resume prompt from the save. Replace this example ID with yours.

```text
$relay resume a1b2c3d4e5f6
```

To go the other way, use `$relay save` and `/relay resume ID`. Omit the ID to resume the latest matching checkpoint on this branch.

### Commands

| Task | Claude Code | Codex |
| --- | --- | --- |
| Check setup | `/relay doctor` | `$relay doctor` |
| Recover after an interruption | `/relay recover Fix blank titles` | `$relay recover Fix blank titles` |
| Read the timeline | `/relay chat` | `$relay chat` |
| Find linked conversations | `/relay chat --list` | `$relay chat --list` |
| Find older client chats | `/relay history` | `$relay history` |
| Preview one chat | `/relay preview ID` | `$relay preview ID` |
| Import that chat | `/relay import ID` | `$relay import ID` |
| Save progress | `/relay save` | `$relay save` |
| List checkpoints | `/relay list` | `$relay list` |
| Continue a checkpoint | `/relay resume ID` | `$relay resume ID` |
| Remove one checkpoint | `/relay forget ID` | `$relay forget ID` |

For a project you worked on before installing RelayGo, use `history`, then `preview ID`, then `import ID`. Resume with the **checkpoint ID returned by import**. Only the selected conversation is imported. [How earlier chats are matched](docs/guide.md#earlier-conversations)

## Use the package in a terminal

Run these in your project directory. Terminal commands let you inspect context locally without sending it to an agent. In the shell, `resume` prints a report. In chat, it asks the agent to continue working.

```sh
npx relaygo chat          # Read both sides of the latest conversation
npx relaygo list          # Find checkpoint IDs in this checkout
npx relaygo resume        # Compare the latest matching save with the worktree
```

You can also create a checkpoint from a script. Only `goal` is required. The command prints an ID and a resume prompt for each client.

```sh
npx relaygo save --stdin <<'NOTE'
{
  "goal": "Keep the formatTitle API and handle blank titles",
  "done": "Reproduced the issue with spaces and tabs",
  "checks": "Two cases failed in node check.mjs",
  "next": "Add a fallback after trim() and rerun the checks"
}
NOTE
```

Use `--json` with `save`, `list`, `chat` or `resume` for structured output. Use the 12-character IDs from `chat --list` for conversations and from `list` for individual checkpoints. See `npx relaygo --help` for the full command list.

For offline access after a personal Codex install, run `node "$HOME/.agents/skills/relay/scripts/relay.mjs" chat`.

## Choose what to enable

Choose one setup. Substitute `bash` for `zsh` as needed. Use `claude` or `codex` instead of `both` for one client.

| Workflow | Terminal command |
| --- | --- |
| Autosave, history discovery, linked sync and launch prompts | `npx relaygo` |
| Approve each switch and skip open-window sync | `npx relaygo install both --history --shell zsh` |
| Sync new conversations without discovering older chats | `npx relaygo install both --sync --shell zsh` |
| Keep short interruption notes only | `npx relaygo install both --autosave` |
| Keep manual saves and remove hooks and launchers | `npx relaygo install both --no-autosave` |
| Enable history and sync in this project only | `npx relaygo install both --history --sync --project` |

Use one scope per client to avoid duplicate hooks. Project installs use in-chat offers. Add `--project` when checking, upgrading or removing them. Keep project hook files local because they contain absolute paths. [Configuration details](skills/relay/references/configuration.md)

### Automatic updates

From 1.0, the personal launcher or startup hook checks npm at most once every six hours. It verifies the registry signature and archive digest before updating unmodified personal skills. It preserves hooks, shell settings and checkpoints.

- Run `npx relaygo updates status` to see the last result or `npx relaygo updates check` to check now.
- Use `npx relaygo updates off` or `npx relaygo updates on` to change the preference. Install with `npx relaygo --no-auto-update` to start with checks disabled.
- Run `npx relaygo@latest install both` to upgrade manually while keeping custom hook settings. [Upgrading project installs and Relay 0.9.x](docs/guide.md#automatic-software-updates)

### Uninstall

Run `npx relaygo uninstall` for a personal install or `npx relaygo uninstall --project` in the project root. Open a new terminal. This removes the managed skills, hooks and launchers. Saved checkpoints and native chats remain.

## Privacy and limits

- **Local storage.** Checkpoints are plain JSON in `~/.relay-failover/handoffs/` by worktree. Prompts, final replies, plans, paths and reported checks can include private data. Filtering can miss secrets.
- **Sharing.** Review the task before accepting. Use a fresh chat for unrelated work. Asking a model to preview history can send text to its provider. To preview locally, run `npx relaygo history` followed by `npx relaygo preview ID`.
- **Retention.** At the next lookup, ordinary checkpoints expire after seven days and unfinished ones after 24 hours. Manual saves, imported history and confirmed interruptions remain until forgotten. `npx relaygo forget ID` deletes just that checkpoint.
- **Recovery.** [Long histories can be shortened](docs/guide.md#what-the-next-agent-sees). Hidden reasoning, attachments, raw tool output and unsent drafts are excluded. RelayGo cannot restore files. Check the diff and rerun relevant tests.

## Troubleshooting

| Symptom | What to try |
| --- | --- |
| No offer at launch | Run `npx relaygo doctor`. Check hook trust, restart your shell and run bare `claude` or `codex` on the original branch. Aliases, functions, arguments and redirected input can skip the launcher. |
| A session stopped abruptly | Check that the original turn has stopped. An unfinished checkpoint can take two minutes to appear. Try `npx relaygo list` or `npx relaygo history` if the first hook never ran. |
| A new chat opened | The first switch creates a chat in the other client. Missing or archived sessions can also require a new chat. Resume the checkpoint by ID to bring the context across. |

## More

- [Full guide](docs/guide.md) · [Skill instructions](skills/relay/SKILL.md) · [Implementation](docs/implementation.md)
- [Optional Claude Code gateway](docs/guide.md#optional-claude-code-gateway) adds a browser console for approving one fallback turn. It requires a separate source build. [View screenshots](docs/demo.md#optional-gateway)
- [Contributing and tests](CONTRIBUTING.md) · [Releases](https://github.com/samsaturn007-git/RelayGo/releases) · [Report an issue](https://github.com/samsaturn007-git/RelayGo/issues)
