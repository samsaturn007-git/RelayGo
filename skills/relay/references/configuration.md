# Configuration and troubleshooting

Use the quoted absolute path to this skill's `scripts/relay.mjs` from the target project. The script ships with the installer. A separate RelayGo checkout is unnecessary.

## Setup and updates

1. For setup, run `doctor` or `doctor --project` for the requested scope. Use `--json` for structured results. Check both clients. A different version is relative to the skill being run.
2. Select the requested features and scope. Preserve existing choices unless the user wants to change them. For general setup advice, show a preview with `--dry-run`. Only apply changes the user authorized. If they want a download or instructions alone, leave personal settings untouched.
3. Run the corresponding install command, then repeat `doctor` in that scope. Tell the user which features are configured. A configuration check cannot confirm client trust, an active shell function or a live exchange. Open a new terminal after shell changes. In Codex review RelayGo under `/hooks`. Review Claude Code hook prompts too. Never bypass hook trust.

| Requested behavior | Helper arguments |
| --- | --- |
| Preview the full installation for both clients | `setup --dry-run` |
| Enable all conversation features after authorization | `setup` |
| Link chats and sync ordinary messages without discovering old sessions | `install both --sync --shell zsh` |
| Reopen linked chats and approve each switch without open-window sync | `install both --context --shell zsh` |
| Offer pre-installation chats and approve each switch | `install both --history --shell zsh` |
| Save only brief interruption notes | `install both --autosave` |
| Install with hooks in this project only | `install both --history --sync --project` |
| Install or update just the skills, preserving existing hook settings | `install both` |
| Disable hooks and launchers, keeping skills and saves | `install both --no-autosave` |
| Remove managed skills, hooks and launchers, keeping saves | `uninstall both` |

`setup` enables history and sync in both clients and detects Bash or Zsh. Override detection with `setup --shell zsh` or `setup --shell bash`. Other shells use in-client prompts only. With `install`, use `claude` or `codex` for a single target. Use `--shell bash` for Bash. Personal installation applies across projects. Project installation uses the current directory and cannot add shell launchers. Include `--project` when checking, updating or removing project copies. Avoid double registration in both scopes. Leaving out `--shell` preserves any existing shell blocks. Changing modes can disable sync or discovery, so include the options the user wants to keep. Preview removal with `uninstall both --dry-run`.

### Automatic software updates

From 1.0 on, the Bash or Zsh launcher and main-session startup hook can start a short background check of the public npm registry, at most once every six hours. The updater verifies the npm signature and archive digest. It only replaces unmodified, managed personal skill files, including their bundled scripts. It preserves each client's history cutoff, notes, hook settings, trust choices and shell files. An update can take effect on the next session. Project copies, manual-only setups without a launcher or startup hook, and the optional gateway need manual updates. An offline check leaves installed copies available.

- `updates status` reads the local preference and last result. `doctor --json` also includes installed versions.
- `updates check` applies eligible releases immediately when enabled. `updates off` and `updates on` persist across installs. `setup --no-auto-update` installs both with checks disabled. Set `RELAYGO_NO_UPDATE=1` in the launch environment to pause checks temporarily.
- The first upgrade from 0.9.x needs `npx relaygo@latest` once for the default setup. To keep custom modes, run `npx relaygo@latest install both` or choose one installed client. Add `--project` for a project copy.

Use the installer from the newer release if verification repeatedly fails. Preserve unmanaged or modified skill folders, unrelated hooks and edited shell blocks. Explain any reported conflict. Do not overwrite or remove such files to force an install.

## Switch or troubleshoot

- **No offer at launch** — Check `doctor` for both clients and the active shell. Use bare `claude` or `codex` in an interactive terminal in the same Git worktree and branch, or the same non-Git folder. A detached checkout needs the same commit. Arguments, redirected streams and existing aliases or functions can skip the question. The newest eligible interruption or other-client checkpoint takes priority. A previous answer dismisses that exact offer.
- **No shell launcher** — Fresh-session hooks may offer continuation inside the client. Reply `yes relay` or `no relay` within 15 minutes. Startup hooks can be delayed until the first message. They can provide context in the current chat. Only the terminal launcher can choose a native chat before launch.
- **A new chat appeared** — Each RelayGo conversation links one native chat per client. The first visit, a missing or archived session, or a different profile can require a new native chat. Accept the switch to carry the checkpoint across. Review the combined history with `chat`. Do not pick a native chat by recency.
- **Two open windows** — `--sync` includes conversation memory. Once a handoff is accepted with sync enabled, the next message in either linked chat can send the other chat's updates to its provider. This is turn-based. Wait for one agent to finish before switching. Use a fresh chat for unrelated work.
- **Missing interruption** — `--autosave` records a filtered first-line excerpt, Git metadata and recognized check outcomes. A successful ordinary reply clears it. A missing final event may leave an unfinished checkpoint. It becomes eligible after an end event or about two minutes without updates. A missing initial prompt hook leaves no record. Check trust and use `list` before assuming work was lost.
- **Missing older chat** — `--history` includes conversation memory and offers up to six compatible local conversations last modified before discovery was enabled. A current handoff or previous dismissal can suppress the picker. Use `history` on explicit request to include newer sessions and archived Codex files. Check the original worktree, branch, `CLAUDE_CONFIG_DIR` and `CODEX_HOME`. Deleted or cloud-only sessions may be unavailable.

## Storage and sharing

`--context` records filtered user messages, final replies, plans, edit targets, checks and Git metadata. It can retain private material. The hook may send a short update or overview, with retained pages available separately. Hidden reasoning, raw tool output, attachments and unsent text are excluded. Messages over 24,000 characters are shortened. At roughly 512 KiB the oldest middle turns are trimmed.

Plain local notes live under `~/.relay-failover/handoffs/` by worktree. Ordinary checkpoints expire after seven days and unfinished ones after 24 hours on a history lookup. Manual saves, confirmed interruptions and imports remain until forgotten. The skill does not restore files. The optional gateway requires the full RelayGo package and separate credentials. Never collect keys or approve an external transfer for the user.
