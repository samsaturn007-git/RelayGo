# Working on RelayGo

For a bug report, include your OS, shell, Node.js version, client versions, the command you tried and the expected result. Review `npx relaygo doctor` before sharing a redacted summary. Keep transcripts, local paths, credentials and real project data out of public issues.

## Run the checks

Use Node.js 24 or newer and Git. The root project includes the optional gateway and browser UI. The shipped installer uses Node built-ins only.

```sh
npm ci
npm run check
npm test
npm run test:npx
npm run build
```

The tests use temporary client homes. The npm test registry runs on loopback. Update tests sign a disposable package with a test key and exercise both normal and failed upgrades. With both CLIs installed, run `npm run test:skills` to try an older conversation and five switches using local model fixtures. Run `npm run test:claude` for the optional gateway.

To try a local change without modifying your settings, run `node relay.mjs setup --dry-run`. For an interactive test use a disposable checkout and [the project-only walkthrough](docs/tester-invitation.md).

## Where changes belong

| Area | Location |
| --- | --- |
| Skill behavior and help | [SKILL.md](skills/relay/SKILL.md) and [configuration](skills/relay/references/configuration.md) |
| Local helpers, hooks and updater | [skills/relay/scripts](skills/relay/scripts) |
| Public npm entry point and file list | [one-command.mjs](scripts/one-command.mjs) and [stage-installer.mjs](scripts/stage-installer.mjs) |
| npm package README | [docs/quick-install.md](docs/quick-install.md) |
| Optional gateway and console | [src](src) and [web](web) |

Preserve the existing skill name, shell markers, storage paths and receipt format during compatible upgrades. Add tests for changes that affect what gets saved, shared, replaced or deleted. Keep both the installer allowlist and updater compatibility checks in mind when adding files.

For a local build of the full package, run `npm run pack:gateway`. Its archive stays in `artifacts/` so it cannot overwrite the smaller public installer of the same name. Keep the full package local.

## Release checklist for maintainers

1. Bump `package.json`, `package-lock.json` and `skills/relay/version.json` together. Keep format 1 compatible with existing hook and launcher commands. A change that needs new permissions or different wiring requires an explicit migration.
2. Run the checks above. Use `npm run pack:skills` for the offline ZIPs. Use `npm run stage:installer -- /path/to/new-directory` to create the separate npm package.
3. From that new directory, run `npm pack --ignore-scripts --json`. Inspect the file list and record the integrity value. The archive must contain only the manifest, guide, entry point and skill. The root package is private to prevent accidental publication.
4. Publish the tested archive using the authorized npm account and npm's verification flow. Only a stable version tagged `latest` is eligible for automatic updates. Pushing a commit to GitHub alone does not distribute code to users.
5. Compare the public archive with the tested bytes. Run `npx relaygo` in an empty home, check both clients with `doctor`, verify a signed upgrade from an earlier compatible install and check removal. Tag the matching Git commit and write release notes including any migration instructions.
