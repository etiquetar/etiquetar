# Workflows

## Quality (`quality.yml`)

Runs on every pull request update (`opened`, `synchronize`, `reopened`) and on
`workflow_dispatch`. Runs serialize per PR (`quality-<pr number | ref>`
concurrency group, `cancel-in-progress: false`), the top-level `permissions`
are empty (nothing by default), and the single job requests only
`contents: write` to push formatting commits. It checks out the exact event
commit (`github.sha`), then runs `npm ci` → `npm run format` →
`npm run check` (`biome ci .`) → `npm run typecheck` → `npm test` →
`npm run build` → `npm run publint` → `npm run attw` → `npm pack --dry-run` →
a `npm pkg fix` diff on a copy of `package.json`.

Formatting fixes are committed separately at the end of the job. The commit
step runs with `if: always()`, so it runs even when earlier checks fail,
provided `npm run format` recorded changes: a missing changes file
(`/tmp/format-changes`) makes the step skip cleanly, and only files changed
by `npm run format` are staged. The step is `pull_request`-event-only (a
manual `workflow_dispatch` run formats and checks but never commits fixes),
and is also skipped for forks, deleted PR branches and the bot's own
formatting commits.

## Publish (`publish.yml`)

Runs on `push` to `main` (and `workflow_dispatch` on `main`). Runs serialize
per ref (`publish-<ref>` concurrency group, `cancel-in-progress: false`) and
the top-level `permissions` are empty. The workflow has two jobs:

1. **`test` job (gate)** — `contents: read` only. Runs `npm ci` →
   `npm run check` → `npm run typecheck` → `npm test` → `npm run build`, then
   uploads the built `dist/` as a workflow artifact. Nothing is published
   unless this job passes.
2. **`publish` job** — `needs: test`, additionally gated to `main` only
   (`github.ref == 'refs/heads/main'` and not a `pull_request` event). It
   requests only `contents: write` (create the tag and GitHub Release) and
   `id-token: write` (npm trusted publishing via OIDC — no stored npm token).
   It **downloads the `dist` artifact** from the `test` job instead of
   installing/building again, so the OIDC publish job runs no dependency
   scripts (`npm ci`/lifecycle scripts) and publishes exactly the `dist/` that
   was checked and tested. This repository does **not** invoke its own
   composite action (`uses: ./`) here; versioning and release effects are
   performed by the consuming repository's workflow.

The `publish` job then, in order:

1. Infer the npm dist-tag from the `version` field in `package.json`: `latest`
   for a stable version, or the prerelease channel for a prerelease version
   (a purely numeric prerelease channel is refused). A `version` that is not a
   supported semver shape at all fails this step with "Unsupported version"
   and stops the job before anything is published.
2. Check `npm view <name>@<version> version`. Only an `E404` is treated as
   "not published"; any other registry error fails the job. If that exact
   version is already published, only the npm publish step is skipped
   (`publish=false`) — the GitHub Release step below still runs.
3. Publish with `npx --yes npm@11 publish --provenance --access public
   --ignore-scripts --tag "$DIST_TAG"` using npm trusted publishing (OIDC),
   skipped only when step 2 found the version already on npm. A failed
   publish fails the job and stops the workflow before the release step.
   npm 11 is used only for the publish command; install and build use Node 22.
4. Create the GitHub Release if it is missing — unconditionally (not gated on
   step 3 having published), so re-running the workflow after a partial
   failure creates the missing `v<version>` release even when the npm version
   already exists. If the tag `v<version>` does not already exist on the
   remote, create the release (`gh release create v<version> --title
   v<version> --generate-notes --target "$GITHUB_SHA"`). The existence check
   treats a missing tag (`git ls-remote` exit code 2) as "create it"; an
   existing tag skips the release, and any other `ls-remote` failure (neither
   0 nor 2) fails the job with the remote's error shown.

This workflow never moves the moving major tag (`v5`): it only creates the
exact `v<version>` release above. After a successful publish, a maintainer
must manually move the major tag (e.g. `v5`) to the release commit so
`uses: etiquetar/etiquetar@v5` keeps tracking the latest release. That `@v5`
is a git ref of this repository, not the npm package
`@etiquetar/etiquetar`. Previous major tags (`v4`, `v3`) stay frozen at
their last release for existing consumers.

For consumer repositories, the composite action itself provisions Node 22
(`setup-node@v6`, with the npm cache configured for the runtime build:
`cache: npm` keyed on the action's `package-lock.json`), installs with
`npm ci` (needs network) and builds the action in its own
`github.action_path` on a Linux runner, while the run step executes in the
consumer workspace — so config-relative file, `git` and `dist` operations
act on the consumer checkout. Both of this repository's workflows above
likewise run on `ubuntu-latest` with Node 22.

The action and local CLI (`etiquetar doctor|plan|apply`) share the core
decision/files/dist/tag/release logic for consumer repositories. They do not
perform npm publishing, dist-tag inference or OIDC authentication — those stay
in each repository's own publish workflow.
