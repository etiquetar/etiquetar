# @etiquetar/etiquetar

Label-based versioning and release automation, language-agnostic. Runs as a
GitHub Action and as a local CLI backed by `gh` + `git`. Version calculations
use [`@etiquetar/etiquetar-semver`](https://www.npmjs.com/package/@etiquetar/etiquetar-semver).

The package is ESM-only and requires Node.js >= 22.

## Configuration

See [`docs/etiquetar.yml`](docs/etiquetar.yml) for the documented, live
configuration. The file has four groups:

- `label`, `pr_name`, `release`, `policies` — decide the version from PR
  labels, referenced-issue labels and PR title patterns (`pr_name`): an impact
  `major`/`minor`/`patch` or prerelease formats from `version.formats`.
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
`mode` is `regexp` and optional for `literal` (when omitted, it defaults to
`"{version}"`).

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

`policies.sources` is a priority order, not a union: the first source with a
decision must be unambiguous and decides the version, with no fallthrough to
later sources. The canonical source names are `pr_name`, `pr_labels` and
`issues_labels`; legacy `pr` and `issues` are still accepted as aliases for
`pr_labels` and `issues_labels`. If no source decides, an
owner/maintainer-authorized `policies.skip_version_label` (default
`skip-version`) bypasses versioning; otherwise the run fails with
`VersionChangeError`. Authorized skip-version cannot bypass label conflicts.

- `pr_name` matches the case-insensitive regex patterns in
  `workflow.pr_name.major` / `minor` / `patch` (each list defaults to empty)
  against the PR title. A title match yields only an impact; release formats
  still come only from labels. Title matches obey the normal ambiguity and
  `release_at` rules.
- `pr_labels` reads the PR's labels.
- `issues_labels` collects labels from issues referenced by the PR and
  triggers fetching those referenced issues.

For example, a conventional-commits repository can decide from the PR title
first, then PR labels, then referenced-issue labels:

```yaml
workflow:
    pr_name:
        major: ['^[a-z]+(\([^)]*\))?!:']
        minor: ['^feat(\([^)]*\))?:']
        patch: ['^fix(\([^)]*\))?:']
    policies:
        sources: [pr_name, pr_labels, issues_labels]
```

## GitHub Action

Use the composite action from a complete consumer workflow. Check out the
repository first (with full history/tags); the action reads the latest tag from
the local git refs, so the default shallow checkout would version from scratch:

```yaml
name: Etiquetar

on:
    pull_request:
    push:
        branches: [main]

jobs:
    etiquetar:
        runs-on: ubuntu-latest
        permissions:
            contents: write
            pull-requests: write
        steps:
            - uses: actions/checkout@v4
              with:
                  fetch-depth: 0
            - uses: etiquetar/etiquetar@v3
              with:
                  config: docs/etiquetar.yml
```

- `on: pull_request` runs the check/comment path: read-only `doctor` checks
  when `doctor: "true"`, and a single marked checklist comment with no version
  numbers when `pr_comment` is enabled.
- `on: push: branches: [main]` runs the release path for the merged pull
  request found for `HEAD` (or the `pr` input): it computes the version, edits
  files, and — when configured and enabled by `publish.create_tag` /
  `publish.create_release` — runs `dist.command`, commits `files`, creates the
  tag and Release with the `dist.dir` asset.
- Permissions are per-job: the example grants both `contents: write` (commit,
  tag push and Release) and `pull-requests: write` (PR lookup and comment) to
  the one job handling both events. If you split the check and release into
  separate jobs, the pull-request check job only needs `pull-requests: write`,
  while the release job needs both.
- You do not need to configure a git identity: the action supplies a fallback
  `github-actions[bot]` identity when none is configured.
- The action is built at runtime on every run (`npm ci && npm run build` inside
  the action directory; `dist/` is not committed). That requires network
  access, Node 22 (provisioned by `actions/setup-node`), and a Linux runner
  (`ubuntu-latest` above; steps use `bash` and `/bin/sh` for `dist.command`).
- Pushes made with the default `GITHUB_TOKEN` do not trigger other workflows.
  If downstream workflows must run on the bump commit/tag, pass a token that
  can trigger them via `github_token`.

### Inputs

Action inputs have three default layers: defaults set on the action input win;
`dry_run` and `pr_comment` intentionally have no action default and inherit
`workflow.publish.dry_run` / `workflow.publish.pr_comment` from the YAML config
(schema defaults `false` / `true`) when unset.

| Input          | Required | Default                                                                      | Description                                                                                 |
| -------------- | -------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `config`       | no       | action default `docs/etiquetar.yml`                                          | Path to the YAML configuration file, relative to the consumer workspace.                    |
| `doctor`       | no       | action default `"false"`                                                     | Run read-only diagnostics; when `"true"`, error diagnostics fail without writing.           |
| `pr`           | no       | unset; resolved from the GitHub event                                        | Pull request number override; otherwise the event PR, or the merged PR for the push `HEAD`. |
| `dry_run`      | no       | unset in the action; inherits `workflow.publish.dry_run` (default `false`)   | Compute the plan without writing files, building, tagging or releasing.                     |
| `pr_comment`   | no       | unset in the action; inherits `workflow.publish.pr_comment` (default `true`) | Override `workflow.publish.pr_comment` for the PR check/comment path.                       |
| `skip_release` | no       | action default `"false"`                                                     | Apply files and tag (when enabled) but leave the GitHub Release to the caller.              |
| `github_token` | no       | action default `${{ github.token }}`                                         | Token used by gh/git; passed to the run step as `GH_TOKEN`.                                 |

### Outputs

| Output     | Description                                                   |
| ---------- | ------------------------------------------------------------- |
| `version`  | Planned version without the tag prefix.                       |
| `tag`      | Planned git tag, including `tag_prefix`.                      |
| `change`   | Resolved change as JSON (`{ bump }` or `{ format }`).         |
| `released` | `"true"` only when a tag and a Release were actually created. |

Outputs are set on the release path when a plan is computed. They are empty
(unset) on the pull-request check path and on skip paths (doctor error with
`doctor: "true"`, authorized `skip-version`, closed unmerged pull request, or a
dry-run with no decision). When a plan is computed but no Release is created
(dry-run, `skip_release: "true"`, or `publish.create_release: false`),
`released` is `"false"` even though a tag may have been created.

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
