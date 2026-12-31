# Workflows

## Quality (`quality.yml`)

Runs on every pull request update. `npm ci` → `npm run format` (auto-commit to
the PR branch) → `npm run check` (`biome ci .`) → `npm run typecheck` →
`npm test` → `npm run build` → `npm run publint` → `npm run attw` →
`npm pack --dry-run` → `npm pkg fix` on a copy of `package.json`.

## Publish (`publish.yml`)

Runs on `push` to `main` (or `workflow_dispatch`). Calls `uses: ./` (the
composite action) first with `skip_release: "true"` to apply `files`, build
`dist` and create the git tag from PR labels, then builds and publishes the npm
package via OIDC trusted publishing with `--provenance` and creates the GitHub
Release, skipping both when the exact version already exists on npm.

The same flow can be run locally with `etiquetar doctor|plan|apply --pr <n>`
if Actions runners are unavailable.
