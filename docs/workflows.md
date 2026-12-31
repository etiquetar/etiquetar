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

Formatting fixes are committed separately at the end of the job, after all
checks pass: only files changed by `npm run format` are staged, and the step is
`pull_request`-event-only (a manual `workflow_dispatch` run formats and checks
but never commits fixes), and is also skipped for forks, deleted PR branches
and the bot's own formatting commits.

## Publish (`publish.yml`)

Runs on `push` to `main` (and `workflow_dispatch` on `main`); the job itself is
additionally gated to `main` only (`github.ref == 'refs/heads/main'` and not a
`pull_request` event). Runs serialize per ref (`publish-<ref>` concurrency
group, `cancel-in-progress: false`), the top-level `permissions` are empty, and
the single job requests only `contents: write` (create the tag and GitHub
Release) and `id-token: write` (npm trusted publishing via OIDC — no stored npm
token). This repository does **not** invoke its own composite action
(`uses: ./`) here; versioning and release effects are performed by the
consuming repository's workflow. This job only builds the package, publishes
it to npm and creates the GitHub Release:

1. `npm ci` and `npm run build`.
2. Infer the npm dist-tag from the `version` field in `package.json`: `latest`
   for a stable version, or the prerelease channel for a prerelease version
   (a purely numeric prerelease channel is refused). A `version` that is not a
   supported semver shape at all fails this step with "Unsupported version"
   and stops the job before anything is published.
3. Check `npm view <name>@<version> version`: if that exact version is already
   published, both npm publish and the GitHub Release are skipped. Only an
   `E404` is treated as "not published"; any other registry error fails the job.
4. Publish with `npx --yes npm@11 publish --provenance --access public
   --ignore-scripts --tag "$DIST_TAG"` using npm trusted publishing (OIDC).
   npm 11 is used only for the publish command; install and build use Node 22.
5. If the tag `v<version>` does not already exist on the remote, create the
   GitHub Release (`gh release create v<version> --title v<version>
   --generate-notes --target "$GITHUB_SHA"`). The existence check treats a
   missing tag (`git ls-remote` exit code 2) as "create it"; an existing tag
   skips the release, and any other `ls-remote` failure (neither 0 nor 2)
   fails the job with the remote's error shown.

This workflow never moves the moving major tag (`v3`): it only creates the
exact `v<version>` release above. After a successful publish, a maintainer
must manually move the major tag (e.g. `v3`) to the release commit so
`uses: etiquetar/etiquetar@v3` keeps tracking the latest release. That `@v3`
is a git ref of this repository, not the npm package
`@etiquetar/etiquetar`.

For consumer repositories, the composite action itself provisions Node 22
(`setup-node@v6`), installs with `npm ci` (needs network) and builds the
action in its own `github.action_path` on a Linux runner, while the run step
executes in the consumer workspace — so config-relative file, `git` and `dist`
operations act on the consumer checkout. Both of this repository's workflows
above likewise run on `ubuntu-latest` with Node 22.

The action and local CLI (`etiquetar doctor|plan|apply`) share the core
decision/files/dist/tag/release logic for consumer repositories. They do not
perform npm publishing, dist-tag inference or OIDC authentication — those stay
in each repository's own publish workflow.
