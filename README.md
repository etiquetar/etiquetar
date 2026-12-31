# @etiquetar/etiquetar

Label-based versioning and release automation, language-agnostic. Runs as a
GitHub Action and as a local CLI backed by `gh` + `git`. Version calculations
use [`@etiquetar/etiquetar-semver`](https://www.npmjs.com/package/@etiquetar/etiquetar-semver).

## Configuration

See [`docs/etiquetar.yml`](docs/etiquetar.yml) for the documented, live
configuration. The file has four groups:

- `label`, `release`, `policies` — decide the version from labels in priority
  order (`major > minor > patch`, prerelease formats from `version.formats`).
- `files` — literal/regexp `version_patterns`, trace/notes/changelog files and
  `commit_changes` for the files that belong in git.
- `dist` — optional `command` (shell commands) and `dir`; the generated output
  is packed and attached as a release asset, **never committed to git**.
- `publish` — `create_tag`, `create_release`, `dry_run`, `pr_comment`.

There are no npm/cargo/maven-specific keys. `files.version_patterns` edits any
text file; package publishing stays in each repository's own workflow.

## GitHub Action

```yaml
- uses: etiquetar/etiquetar@v2
  with:
      config: docs/etiquetar.yml
```

Opened/labeled PRs run read-only checks (`doctor` + a generic checklist
comment with no version numbers). On merge, the action computes the version,
edits files, runs `dist.command`, commits `files`, creates the tag and Release
with the `dist.dir` asset.

## Local CLI

When GitHub Actions runners are queued, run the same logic locally with `gh`
authenticated:

```sh
npx @etiquetar/etiquetar doctor --pr 41
npx @etiquetar/etiquetar plan --pr 41
npx @etiquetar/etiquetar apply --pr 41
```

## Development

```sh
npm ci
npm run check
npm run typecheck
npm test
npm run build
npm run publint
```

`dist/` is committed because GitHub Actions runs `action.yml` directly from the
repository.

## License

MIT
