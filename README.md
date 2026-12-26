<h1 align="center">
  <img src="docs/assets/relaygo.svg" width="100%" alt="RelayGo — Switch agents. Keep your place.">
</h1>

<p align="center">
  <strong>Pick up the same coding task in Claude Code and Codex without writing a recap.</strong>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/relaygo"><img alt="Latest npm release" src="https://img.shields.io/npm/v/relaygo?color=107c62&amp;label=relaygo"></a>
  <a href="https://nodejs.org/en/download"><img alt="Node.js 24 or newer" src="https://img.shields.io/badge/Node.js-24%2B-107c62"></a>
  <a href="https://github.com/samsaturn007-git/RelayGo/actions/workflows/publish.yml"><img alt="Tests and npm publishing" src="https://github.com/samsaturn007-git/RelayGo/actions/workflows/publish.yml/badge.svg"></a>
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#your-first-switch">First switch</a> ·
  <a href="#commands">Commands</a> ·
  <a href="#automatic-updates">Updates</a> ·
  <a href="#privacy-and-limits">Privacy</a> ·
  <a href="docs/guide.md">Full guide</a>
</p>

Claude Code just wrote a failing test and hit a usage limit. Open Codex in the same project, press **Y**, and continue with the failing case, your constraints and the next step in view. When you switch back, Claude Code can reopen its original chat and pick up the fix.

RelayGo keeps a local timeline for the work. Each client keeps its own native chat. You can switch after a normal reply, a refusal or an interruption.

## Install

You'll need [Node.js 24+](https://nodejs.org/en/download) with npm, [Claude Code](https://code.claude.com/docs/en/overview) and [Codex](https://developers.openai.com/codex/cli/). Use your existing client logins.

```sh
npx relaygo
```

1. Confirm the `relaygo` package if npm asks. One command sets up both skills, autosave, conversation memory, history discovery, linked chats and automatic updates.
2. Open a **new terminal**. In Codex, run [`/hooks`](https://developers.openai.com/codex/hooks/) and review the RelayGo hooks. Review any [Claude Code hook prompts](https://code.claude.com/docs/en/hooks) too.
3. Start coding in either client. When you want to switch, open the other one in the **same Git worktree and branch**. Outside Git, use the same directory.

> [!IMPORTANT]
> The default install saves filtered messages locally across projects. After you link two chats, your next message can send saved updates to the receiving provider. Preview the installation with `npx relaygo --dry-run` or [choose a narrower setup](#choose-what-to-enable).

**Already using Relay 0.9.x?** Run `npx relaygo@latest` once to get the updater. If you customized your hooks, use `npx relaygo@latest install both` to keep those settings. Your existing saves, `/relay` and `$relay` still work.

## Your first switch

Suppose you asked Claude Code to fix a CSV parser without changing its public API. It added a regression test and stopped. Run `codex` without arguments in the same checkout. In Bash or Zsh, the launch prompt looks like this.

```text
RelayGo · Claude Code · usage limit · 3m ago · 4 turns
  Continuing shares the saved conversation and progress with this client.
  "Fix quoted commas in the CSV parser. Keep the public API."
  Last plan · 1 of 3 complete
  Next · "Handle commas inside quoted fields"
Continue this task? [y/N]
```

- **Press Y, then Enter** to continue. The receiving agent can review the goal, recent changes, reported checks and unfinished steps against the current checkout.
- **Press Enter** to start fresh. The checkpoint remains available.
- **Switch back** by running `claude` and accepting the offer. RelayGo reopens the linked native chat when available. If both chats are already open, wait for the active turn to finish and type your next message in the other one.

**Other shells and desktop sessions** can offer continuation inside the current chat. Reply `yes relay` or `no relay`. Some clients display the offer after your first message. Only the Bash and Zsh launchers can select a native chat before launch.

### Bring back a project you started before installing

Open the original project. When there's no current handoff, the launcher can offer a numbered list of earlier local conversations. Pick the one you want. Only that selection is imported. You can also browse with `/relay history` or `$relay history`, then preview a specific ID before importing it. [How matching works](docs/guide.md#earlier-conversations)

## Commands

The skill name stays `relay` in both clients. Use these commands in chat.

| What you want | Claude Code | Codex |
| --- | --- | --- |
| Check the installation | `/relay doctor` | `$relay doctor` |
| Read the shared timeline | `/relay chat` | `$relay chat` |
| Find a linked conversation | `/relay chat --list` | `$relay chat --list` |
| Find earlier native chats | `/relay history` | `$relay history` |
| Inspect one before importing | `/relay preview ID` | `$relay preview ID` |
| Import a selected chat | `/relay import ID` | `$relay import ID` |
| Create a manual checkpoint | `/relay save` | `$relay save` |
| List checkpoints | `/relay list` | `$relay list` |
| Continue a checkpoint | `/relay resume ID` | `$relay resume ID` |
| Delete one saved checkpoint | `/relay forget ID` | `$relay forget ID` |

Replace `ID` with the 12-character ID from the matching list. For a private look at the timeline, run the installed helper directly in your terminal from the project folder.

```sh
node "$HOME/.agents/skills/relay/scripts/relay.mjs" chat
```

## Automatic updates

When a change to the installer or skill passes the [GitHub checks](https://github.com/samsaturn007-git/RelayGo/actions/workflows/publish.yml) on `main`, RelayGo publishes a new stable version to npm automatically.

From version 1.0, the personal launcher or session startup hook checks for updates in the background at most once every six hours. Keep opening Claude Code and Codex as usual. You can pick up a new release on your next session without running the installer again.

RelayGo checks the [npm registry signature](https://docs.npmjs.com/about-registry-signatures/) and archive digest before replacing managed skill files. The updater skips modified or missing copies and leaves hooks, shell profiles, saved conversations and project installs alone. Offline launches still work. No service stays running.

| Terminal command | What it does |
| --- | --- |
| `npx relaygo --version` | Show the installer version |
| `npx relaygo doctor` | Show the installed version in each client |
| `npx relaygo updates status` | Show the preference and last result |
| `npx relaygo updates check` | Check now and apply a compatible update if enabled |
| `npx relaygo updates off` | Disable automatic software updates |
| `npx relaygo updates on` | Turn automatic updates back on |
| `npx relaygo --no-auto-update` | Install both clients with checks disabled |

You can also set `RELAYGO_NO_UPDATE=1` to pause checks temporarily. Manual-only installs without startup hooks or launchers, project copies and the optional gateway need [manual upgrades](docs/guide.md#automatic-software-updates).

## Choose what to enable

Run these in a terminal. Use `bash` instead of `zsh` where appropriate.

| Setup | Command |
| --- | --- |
| Preview changes without writing settings | `npx relaygo --dry-run` |
| Ask before each switch and skip open-window sync | `npx relaygo install both --history --shell zsh` |
| Sync new work without discovering older chats | `npx relaygo install both --sync --shell zsh` |
| Keep short interruption notes only | `npx relaygo install both --autosave` |
| Limit capture to this project, with in-client offers | `npx relaygo install both --history --sync --project` |
| Check versions, hooks and launchers | `npx relaygo doctor` |
| Remove personal skills, hooks and launchers | `npx relaygo uninstall` |

Use one scope per client to avoid duplicate hooks. For a project install, add `--project` to `doctor` or `uninstall` in that directory. After removal, open a new terminal. Saved checkpoints and native chats remain. [All configuration options](skills/relay/references/configuration.md)

## Privacy and limits

- **On disk** — Filtered prompts, final replies, reported plans, changed paths and checks are saved as plain JSON under `~/.relay-failover/handoffs/`. Keep secrets out of messages. Filtering can miss sensitive text.
- **When switching** — Accepting shares retained context with the receiving client. With sync on, later messages in the linked pair can send new context to either provider. Start a fresh chat for unrelated work. Update requests to npm include no conversation or project data.
- **What survives** — Ordinary checkpoints expire after seven days and unfinished ones after 24 hours at the next lookup. Manual notes, imported history and confirmed interruptions remain until forgotten. Deleting one checkpoint leaves other copies intact.
- **What stays behind** — Hidden reasoning, attachments and raw tool output are excluded. [Long histories are shortened](docs/guide.md#what-the-next-agent-sees). RelayGo cannot restore files or unsent drafts. Check the actual diff before editing.

## Troubleshooting

<details>
<summary><strong>I don't see a continuation prompt.</strong></summary>

Run <code>npx relaygo doctor</code>. Confirm hook trust, open a new terminal and launch bare <code>claude</code> or <code>codex</code> on the original branch. Arguments, aliases or existing shell functions can skip the launcher. A previously dismissed offer is still available through the checkpoint list.

</details>

<details>
<summary><strong>The client stopped abruptly. Where is my checkpoint?</strong></summary>

An unfinished turn can take about two minutes to appear if the client never reported its final event. Check the original client before editing concurrently. If the initial prompt hook did not run, look for the native chat with <code>history</code>.

</details>

<details>
<summary><strong>Why did a new native chat open?</strong></summary>

The first switch establishes a chat in the second client. Later switches can reopen it from Bash or Zsh. A missing, archived or incompatible native session can require a new chat. Accept the saved handoff to carry the conversation forward.

</details>

## Explore the project

- [Full usage guide](docs/guide.md) · [Skill instructions](skills/relay/SKILL.md) · [Implementation notes](docs/implementation.md)
- [Optional Claude Code gateway](docs/guide.md#optional-claude-code-gateway) — A separate source build with a local browser console and per-turn approval. The regular skill requires no extra API keys.
- [Contribute and run tests](CONTRIBUTING.md) · [Release notes](https://github.com/samsaturn007-git/RelayGo/releases) · [Report an issue](https://github.com/samsaturn007-git/RelayGo/issues)
