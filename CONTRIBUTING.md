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

## How releases work

Push or merge to `main`. The [Test and publish workflow](.github/workflows/publish.yml) runs the checks, builds the installer and publishes a stable npm release when the shipped files change. Pull requests run verification only. There's no manual version bump, release commit, Git tag or registry token required for routine releases.

- **Package scope** — [The staging script](scripts/stage-installer.mjs) lists exactly what ships. A change to the CLI, skill, npm guide or published manifest can trigger a release. Changing this repository's README, tests or optional gateway alone skips publication.
- **Versioning** — [The release script](scripts/npm-release.mjs) compares the staged files with the source fingerprint in the signed npm release. It increments the latest stable patch in the temporary package and skill manifests. The repository version sets a minimum for an intentional minor or major release. To raise it, update `package.json`, `package-lock.json` and `skills/relay/version.json` together. Keep format 1 compatible with deployed updaters, existing hooks and launchers.
- **Publication** — A separate job tests the exact archive in a disposable home, checks the commit is still at the tip of `main`, then publishes with provenance. It waits for the signed npm digest to match the tested archive. Close pushes can share a single release of the newest tested code.
- **Permissions** — The GitHub environment `npm` accepts only the `main` branch. npm trusts `samsaturn007-git/RelayGo`, workflow `publish.yml`, environment `npm`, through [OIDC trusted publishing](https://docs.npmjs.com/trusted-publishers/). The release job has read-only repository access and can request a short-lived identity token. Review changes to the workflow, release scripts and shipped code carefully. Anyone who can write to `main` can trigger a publication.

### Preview or retry

Run these commands from the checkout to prepare a release in a new directory and test it locally. The first command reads the public npm registry. Neither command publishes.

```sh
preview=$(mktemp -d)
node scripts/npm-release.mjs prepare "$preview/release"
node test/npx-smoke.mjs "$preview/release"
```

Use a new path each time. If the installer is unchanged, the preparation step says so and you can skip the second command. To preview without a network connection, run `npm run test:npx` against the local test registry.

If a job fails, review the [Actions log](https://github.com/samsaturn007-git/RelayGo/actions/workflows/publish.yml). For a timeout after npm accepted the upload, check the live version and allow for registry propagation. Use **Run workflow** on `main` to retry. An identical published package is skipped. If the workflow or repository is renamed, update npm's trusted publisher configuration to match. To correct a faulty release, push a tested fix or revert to `main`. The correction receives a new patch number.
