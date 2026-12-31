# Workflows

## Quality (`quality.yml`)

Runs on every pull request update (`opened`, `synchronize`, `reopened`) and on
`workflow_dispatch`. It checks out the exact event commit (`github.sha`), then
runs `npm ci` → `npm run format` → `npm run check` (`biome ci .`) →
`npm run typecheck` → `npm test` → `npm run build` → `npm run publint` →
`npm run attw` → `npm pack --dry-run` → a `npm pkg fix` diff on a copy of
`package.json`.

Formatting fixes are committed separately at the end of the job, after all
checks pass: only files changed by `npm run format` are staged, and the step is
skipped for forks, deleted PR branches and the bot's own formatting commits.

## Publish (`publish.yml`)

Runs on `push` to `main` (and `workflow_dispatch` on `main`). This repository
does **not** invoke its own composite action (`uses: ./`) here; versioning and
release effects are performed by the consuming repository's workflow. This job
only builds the package, publishes it to npm and creates the GitHub Release:

1. `npm ci` and `npm run build`.
2. Infer the npm dist-tag from the `version` field in `package.json`: `latest`
   for a stable version, or the prerelease channel for a prerelease version
   (a purely numeric prerelease channel is refused).
3. Check `npm view <name>@<version> version`: if that exact version is already
   published, both npm publish and the GitHub Release are skipped. Only an
   `E404` is treated as "not published"; any other registry error fails the job.
4. Publish with `npx --yes npm@11 publish --provenance --access public
   --ignore-scripts --tag "$DIST_TAG"` using npm trusted publishing (OIDC).
   npm 11 is used only for the publish command; install and build use Node 22.
5. If the tag `v<version>` does not already exist on the remote, create the
   GitHub Release (`gh release create v<version> --title v<version>
   --generate-notes --target "$GITHUB_SHA"`).

The action and local CLI (`etiquetar doctor|plan|apply`) share the core
decision/files/dist/tag/release logic for consumer repositories. They do not
perform npm publishing, dist-tag inference or OIDC authentication — those stay
in each repository's own publish workflow.
