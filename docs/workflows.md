# Workflows

## Quality (`quality.yml`)

Runs on every pull request update. `npm ci` → `npm run format` (auto-commit to
the PR branch) → `npm run check` (`biome ci .`) → `npm run typecheck` →
`npm test` → `npm run build` → `npm run publint` → `npm run attw` →
`npm pack --dry-run` → `npm pkg fix` on a copy of `package.json`.

## Release (`release.yml`)

Serialized per repository (`concurrency: release-${{ github.repository }}`).

- `pull_request` `opened`, `labeled`, `unlabeled`, `synchronize`, `reopened`,
  `edited` → read-only `doctor`; no files, tags or releases are written.
- `pull_request` `closed` with `merged == true` → `action.yml` applies the
  configured `files`, `dist` and `publish` effects.

The same flow can be run locally with `etiquetar doctor|plan|apply --pr <n>`
if Actions runners are unavailable.

## Publish (`publish.yml`)

Runs on `push` to `main` (or `workflow_dispatch`). Builds and publishes the npm
package via OIDC trusted publishing with `--provenance`, skipping when the exact
version already exists on npm. The git tag and platform Release are created by
`release.yml`, not by `publish.yml`.
