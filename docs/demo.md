# Try the RelayGo handoff

[Full walkthrough · 52 seconds](https://raw.githubusercontent.com/samsaturn007-git/RelayGo/main/docs/assets/relaygo-demo.mp4) · [Trailer · 17 seconds](https://raw.githubusercontent.com/samsaturn007-git/RelayGo/main/docs/assets/relaygo-trailer.mp4) · [Back to the README](../README.md)

The job is small enough to check by eye. A title made entirely of spaces or tabs should display as `Untitled`. Any other title should keep its text, trimmed at both ends.

The videos replay a Zsh session with the published `relaygo` package, Claude Code and Codex in a disposable checkout. A local test server supplied scripted replies and the edit command. The installed hooks, launch prompts, file edit, Git diff and test results ran locally. Timing and installation output are condensed. Your own agents may take different steps.

## 1. Make a sample project

[Install RelayGo and review the hooks](../README.md#install) first. Then open a new Bash or Zsh terminal. This creates a temporary Git repository and stages two files as a baseline. It needs Node.js 24+ and Git.

```sh
demo=$(mktemp -d "${TMPDIR:-/tmp}/relaygo.XXXXXX") && mkdir "$demo/title-kit" && cd "$demo/title-kit" &&
git init -q -b main && {

cat > title.mjs <<'JS'
export function formatTitle(text) {
  return text.trim()
}
JS

cat > check.mjs <<'JS'
import { formatTitle } from './title.mjs'

const cases = [
  ['  Hello  ', 'Hello'],
  ['   ', 'Untitled'],
  ['\t', 'Untitled'],
]

for (const [input, expected] of cases) {
  const actual = formatTitle(input)
  const ok = actual === expected
  const result = ok ? 'PASS' : 'FAIL'
  const detail = ok ? '' : '   expected ' + JSON.stringify(expected)
  console.log(result + '   ' + JSON.stringify(input).padEnd(13) + ' →  ' + JSON.stringify(actual) + detail)
  if (!ok) process.exitCode = 1
}
JS

git add title.mjs check.mjs
node check.mjs
}
```

At **0:09** in the walkthrough, the first case passes and the other two fail. The nonzero exit is intentional. Run the remaining commands from this directory.

## 2. Start in Claude Code

Run `claude` and send the following prompt. Asking for a diagnosis first leaves the fix for Codex.

```text
Run node check.mjs. Why do blank titles fail? Keep the formatTitle API. Stop before editing.
```

The sample formatter calls `trim()` on whitespace and returns an empty string. After Claude finishes, exit the client and run `codex` without arguments in the same shell.

## 3. Accept the switch

At **0:18**, check the quoted task. Press **Y** and **Enter** to share the checkpoint, or **Enter** alone to start fresh. If the offer is missing, try `$relay list` in Codex, then `$relay resume ID` with the matching checkpoint.

![Zsh offering to continue the saved Claude Code task when Codex starts](assets/handoff.jpg)

In Codex, ask for the fix if it still needs to be made.

```text
Return "Untitled" when the trimmed text is empty. Keep the API and rerun node check.mjs.
```

## 4. Check the result

At **0:25**, the diff shows a fallback after `trim()`. Run both commands after Codex finishes. All three checks should now pass.

```sh
git diff -- title.mjs
node check.mjs
```

![The one-line fallback in title.mjs and three passing checks](assets/title-fix.jpg)

## 5. Switch back and read the timeline

At **0:31**, run `claude`, accept the handoff and ask for a review. When the original chat is available, the launcher reopens it. At **0:37**, run the following command from your project shell to read the shared conversation locally.

```sh
npx relaygo chat
```

![RelayGo timeline with the original request, Claude Code diagnosis, Codex fix and Claude Code review](assets/timeline.jpg)

At **0:42**, the video shows another way to hand off a task. Save a note in the terminal and copy the printed resume prompt into the appropriate client.

```sh
npx relaygo save --goal "Review the title fix"
```

To remove the demo checkpoints, run `npx relaygo list` while still in the temporary project. Use `npx relaygo forget ID` for each demo checkpoint you want to remove. Native client histories are separate.

## Optional gateway

The browser console below is a separate feature of the [source build](guide.md#optional-claude-code-gateway). The handoff above works without it.

In the RelayGo source checkout, run `npm ci` and `npm run demo`. Open [the local console](http://127.0.0.1:4317) and choose **Simulate refusal**. Demo mode uses local fixtures and an in-memory database. The activity and costs shown here are sample data.

![Gateway overview showing the model route and recent simulated requests](assets/gateway.png)

Select **Preview context** to inspect the proposed transfer before deciding whether to approve that turn. Stop the local demo with Ctrl+C.

![Review handoff dialog with the proposed destination, preview, decline and approve-once controls](assets/approval.png)

---

The terminal wallpaper is [*The Tetons and the Snake River* by Ansel Adams](https://commons.wikimedia.org/wiki/File:Adams_The_Tetons_and_the_Snake_River.jpg), 1942, [U.S. National Archives, 519904](https://catalog.archives.gov/id/519904). The videos use added keyboard sounds. The terminal replay uses [xterm.js](https://github.com/xtermjs/xterm.js).
