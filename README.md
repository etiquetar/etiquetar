# @etiquetar/etiquetar

Label-based versioning and release automation, language-agnostic. Runs as a
GitHub Action and as a local CLI backed by `gh` + `git`. Version calculations
use [`@etiquetar/etiquetar-semver`](https://www.npmjs.com/package/@etiquetar/etiquetar-semver).

The package is ESM-only and requires Node.js >= 22.

## Configuration

See [`docs/etiquetar.yml`](docs/etiquetar.yml) for the documented, live
configuration. The file has four groups:

- `label`, `release`, `policies` — decide the version from labels (impact
  `major`/`minor`/`patch` or prerelease formats from `version.formats`).
- `files` — literal/regexp `version_patterns`, trace/notes/changelog files and
  `apply_changes` for the files that belong in git.
- `dist` — optional `command` (shell commands) and `dir`; the generated output
  is packed and attached as a release asset, **never committed to git**.
- `publish` — `create_tag`, `create_release`, `dry_run`, `pr_comment` and
  `pr_comment_marker`.

There are no npm/cargo/maven-specific keys. `files.version_patterns` edits any
text file; package publishing stays in each repository's own workflow. Each
pattern has `path`, `mode` (`literal` or `regexp`) and `pattern`, with
`{version}` expanding to the planned version. `replacement` is required when
`mode` is `regexp` and optional for `literal` (when omitted, `pattern` itself
is used as the replacement).

`files.apply_changes` (default `true`) controls writing pattern matches and
managed outputs (`decision_trace_file`, `release_notes_file`,
`changelog_file`) and staging/committing the changed files. When `false`, no
files are written and no commit is created.

### Version decision contract

Labels are case-insensitive and must yield exactly one decision: one impact
label OR one release format label. Repeated identical labels count once; two or
more distinct decision labels are ambiguous and fail with `VersionChangeError`
listing the conflicting labels. Ambiguity is checked before `release_at`, so
conflicts fail regardless of minimum impact.

`policies.sources` is a priority order, not a union: the first source with any
impact or release label must be unambiguous and decides the version, with no
fallthrough to later sources. If no source has a decision label, an
owner/maintainer-authorized `policies.skip_version_label` (default
`skip-version`) bypasses versioning; otherwise the run fails with
`VersionChangeError`. Authorized skip-version cannot bypass label conflicts.

## GitHub Action

```yaml
- uses: etiquetar/etiquetar@v3
  with:
      config: docs/etiquetar.yml
```

On opened/labeled pull requests the action can run read-only `doctor` checks
(when `doctor: "true"`; default false) and post a single marked checklist
comment with no version numbers (when `pr_comment` is enabled; default true).
On merge, it computes the version, edits files, and — when configured and
enabled by `publish.create_tag` / `publish.create_release` — runs
`dist.command`, commits `files`, creates the tag and Release with the `dist.dir`
asset.

This repository's own `.github/workflows/publish.yml` does not invoke the
action; see [`docs/workflows.md`](docs/workflows.md).

## Local CLI

When GitHub Actions runners are queued, you can run the same core
decision/files/dist/tag/release logic locally with `gh` authenticated. The CLI
does not publish to npm, infer dist-tags or use OIDC — that stays in each
repository's publish workflow.

```sh
npx @etiquetar/etiquetar doctor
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
npm run attw
```

`dist/` is generated at runtime by the composite action and never committed.

## License

MIT
