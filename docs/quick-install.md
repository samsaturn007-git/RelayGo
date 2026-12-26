# RelayGo

**Switch between Claude Code and Codex without writing a recap.** [GitHub](https://github.com/samsaturn007-git/RelayGo) · [Full guide](https://github.com/samsaturn007-git/RelayGo/blob/main/docs/guide.md) · [Releases](https://github.com/samsaturn007-git/RelayGo/releases)

Ask Claude Code to reproduce a bug, switch to Codex for the fix, then return to the original Claude Code chat for review. RelayGo keeps a shared local timeline with your requests, decisions, progress and remaining steps. You can switch after a normal reply, a usage limit or an interruption.

## Install both clients

Use Node.js 24 or newer with npm and your usual Claude Code and Codex logins. Run this in a terminal from any folder.

```sh
npx relaygo
```

If npm asks to install `relaygo`, confirm the package name and press **Y**. Use `npx --yes relaygo` to skip that prompt.

This installs both skills and enables autosave, conversation memory, older chat discovery, sync across linked chats and automatic software updates. RelayGo detects Bash or Zsh and adds a launch prompt to the corresponding startup file. Other shells get in-client prompts only. There is no global npm package, background server or extra API key.

**Before you install** — Personal hooks record filtered prompts, final replies, task progress and Git metadata locally across projects. After you accept a switch, your next message in either linked chat can send saved updates to that client's provider. Keep secrets out of messages. To inspect changes first, append `--dry-run` to the command. You can also [read the installer](https://github.com/samsaturn007-git/RelayGo/blob/main/skills/relay/scripts/install.mjs).

**Coming from Relay 0.9.x?** Run `npx relaygo@latest` once to get the updater. Use `npx relaygo@latest install both` to preserve custom hook modes. The existing `/relay` and `$relay` commands and saved conversations still work.

## Start using RelayGo

1. Open a new terminal. In Codex, open [`/hooks`](https://developers.openai.com/codex/hooks/) and review the RelayGo hooks. Review any [Claude Code hook prompts](https://code.claude.com/docs/en/hooks) too. The installer leaves trust decisions to you.
2. Work in either client. When you want to switch, run `claude` or `codex` without arguments in the same Git worktree and branch. Outside Git, use the same directory.
3. Press **Y** and Enter to continue the offered task. Press Enter alone to start fresh. On a project with no current handoff, you may see a numbered list of earlier conversations. Only your selection is imported.

**If both windows are open**, wait for the current turn to finish and type your next message in the other linked chat. It gets the updates from the first window. Start a fresh chat for an unrelated task.

**If you close a window**, the Bash or Zsh launcher can reopen the exact linked chat when you switch back. Each client keeps its own native chat. The first visit or a missing or archived session can require a new chat. In-client prompts use the current chat. Reply `yes relay` or `no relay` when offered.

## Useful commands

| Action | Claude Code | Codex |
| --- | --- | --- |
| Check the installation | `/relay doctor` | `$relay doctor` |
| View the shared conversation | `/relay chat` | `$relay chat` |
| List conversations on this branch | `/relay chat --list` | `$relay chat --list` |
| Find older client conversations | `/relay history` | `$relay history` |
| Review or import a specific chat | `/relay preview ID` or `/relay import ID` | `$relay preview ID` or `$relay import ID` |
| Resume the latest checkpoint | `/relay resume` | `$relay resume` |
| Make a manual handoff | `/relay save` | `$relay save` |
| List or delete a saved checkpoint | `/relay list` or `/relay forget ID` | `$relay list` or `$relay forget ID` |

To read your timeline locally without submitting it to an agent, use the installed helper from your project directory.

```sh
node "$HOME/.agents/skills/relay/scripts/relay.mjs" chat
```

## Check, update or remove

From 1.0 onward the launcher or session startup hook checks for stable releases in the background, at most once every six hours. It verifies the npm registry signature and package digest before replacing unmodified personal skill files. It leaves hooks, shell files, saves and project installations alone. The update request contains no conversation or project data. An offline check can wait until a later launch.

| Task | Terminal command |
| --- | --- |
| Show the installer version | `npx relaygo --version` |
| Check each installed skill version | `npx relaygo doctor` |
| View the last check | `npx relaygo updates status` |
| Check now | `npx relaygo updates check` |
| Turn automatic updates off or back on | `npx relaygo updates off` or `npx relaygo updates on` |
| Install with checks disabled | `npx relaygo --no-auto-update` |

Manual-only installs without launchers or startup hooks and project copies require a manual upgrade. To check skills, hooks, shell configuration and versions, run the command below. Existing aliases and shell functions take precedence.

```sh
npx relaygo doctor
```

To keep the launch prompt but require approval for each switch, install without open-window sync. Replace `zsh` with `bash` if needed.

```sh
npx relaygo install both --history --shell zsh
```

To remove both managed skills, hooks and shell launchers, run the following command and open a new terminal. Saved checkpoints and native chats remain.

```sh
npx relaygo uninstall
```

## Data and limits

RelayGo stores plain JSON under `~/.relay-failover/handoffs/` by worktree. Ordinary checkpoints expire after seven days and unfinished ones after 24 hours at the next lookup. Manual notes, imports and confirmed interruptions persist until forgotten. A silent stop may take about two minutes to appear. A missing initial hook cannot be recovered automatically.

RelayGo uses visible messages, reported plans and checks. It omits hidden reasoning, attachments and raw tool output. Long messages and histories have [size limits](https://github.com/samsaturn007-git/RelayGo/blob/main/skills/relay/references/configuration.md#storage-and-sharing). It never restores file contents. Review the current checkout before continuing.

See the [skill instructions](https://github.com/samsaturn007-git/RelayGo/blob/main/skills/relay/SKILL.md) and [configuration guide](https://github.com/samsaturn007-git/RelayGo/blob/main/skills/relay/references/configuration.md) for project-only installs, lightweight autosave, privacy settings and troubleshooting.
