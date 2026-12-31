# @etiquetar/etiquetar

Label-based versioning and release automation, language-agnostic. Runs as a
GitHub Action and as a local CLI backed by `gh` + `git`. Version calculations
use [`@etiquetar/etiquetar-semver`](https://www.npmjs.com/package/@etiquetar/etiquetar-semver).

The package is ESM-only and requires Node.js >= 22.

## Quick start

Point a workflow at the composite action, checked out with full history so the
latest tag is visible locally (the default shallow checkout would version from
`0.0.0`):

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
            - uses: actions/checkout@v6
              with:
                  fetch-depth: 0
            - uses: etiquetar/etiquetar@v5
              with:
                  config: docs/etiquetar.yml
```

On `pull_request` the action runs the read-only check/comment path; on merge
to `main` it runs the release path. The bare `pull_request` trigger above is
check-only (its default types exclude `closed`), so `push` to `main` is the
single release trigger in this workflow — do not also add
`pull_request` with `types: [closed]` here (see
[Triggers and paths](#triggers-and-paths)). See
[Configuration](#configuration) for the contract, and
[GitHub Action](#github-action) for triggers, inputs, outputs and permissions.

## Configuration

[`docs/etiquetar.yml`](docs/etiquetar.yml) is the documented, parse-tested
example configuration. It is **not** this repository's own release config (the
repo's `publish.yml` is driven by the `package.json` version and never loads
that file). Copy it into your repository and adapt it.

The YAML root must be an object with a `workflow` key; every object is strict
(unknown keys fail validation). A `version` key is optional (default `{}`)
and is delegated to `@etiquetar/etiquetar-semver`.

| `workflow` group | Required?          | Notes                                                                                                                                                                   |
| ---------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `label`          | yes                | `major`/`minor`/`patch` impact label names (all three required, non-empty).                                                                                             |
| `release`        | yes                | `release_at` is required (see below); `labels` (format → label name) defaults to `{}`.                                                                                  |
| `policies`       | yes                | `sources` required (min 1); `tag_prefix` defaults to `"v"` and must be non-empty; `skip_version_label` defaults to `"skip-version"`.                                    |
| `pr_title`       | no (defaults `{}`) | `major`/`minor`/`patch` title-pattern lists, each default `[]`.                                                                                                         |
| `files`          | no (defaults `{}`) | `version_patterns` default `[]`; managed outputs default `null`; `apply_changes` default `true`.                                                                        |
| `dist`           | no (defaults `{}`) | `command` and `dir` default `null`.                                                                                                                                     |
| `publish`        | no (defaults `{}`) | `create_tag`/`create_release` default `true`, `dry_run` default `false`, `pr_comment` default `true`, `pr_comment_marker` default `<!-- etiquetar:release-summary -->`. |

Validation rejects `create_release: true` with `create_tag: false`, and a
`pr_comment_marker` that contains a newline or is only whitespace.

A snippet is only a fragment: for example `pr_title` + `policies` alone fails,
because `label` and `release` are required.

There are no npm/cargo/maven-specific keys. `files.version_patterns` edits any
text file; package publishing stays in each repository's own workflow.

## Version decision

### Sources and priority

`policies.sources` is a priority order, not a union. Sources are tried in
order and only the first source _with a decision hit_ decides, with no
fallthrough afterwards (see "terminal" below). The canonical names are
`pr_title`, `pr_labels` and `issues_labels`; legacy `pr` and `issues` are
accepted as aliases for `pr_labels` and `issues_labels`. Duplicate sources
after alias normalization are rejected at parse time (e.g. `[pr, pr_labels]`
or `[issues, issues_labels]`).

- `pr_title` matches the case-insensitive regex patterns in
  `workflow.pr_title.major` / `minor` / `patch` (each list defaults to empty)
  against the PR title — only the first 500 characters of the title are
  matched. A title match yields only an impact; release formats still come
  only from labels. The patterns are inert unless `pr_title` is listed in
  `policies.sources`, but they are validated either way: each must be
  1–500 chars, a valid regexp, and free of nested quantifiers (a ReDoS
  guard; an outer quantifier that repeats the group at most once — `?`,
  `{0,1}` or `{1}`, e.g. `(\d+)?` — is allowed, though the guard remains a
  heuristic). In the decision trace, the evidence "labels" for a `pr_title`
  decision are the matched pattern strings.
- `pr_labels` reads the PR's labels.
- `issues_labels` collects labels from the issues the PR _closes_ — only
  issues referenced in the PR body with a closing keyword
  (`close`/`closes`/`closed`, `fix`/`fixes`/`fixed`, `resolve`/`resolves`/
  `resolved`, followed by `#N`; matched case-insensitively, deduplicated).
  Using this source triggers fetching those issues; an inaccessible or
  deleted issue is silently skipped rather than failing the run.

For example, a conventional-commits repository can decide from the PR title
first, then PR labels, then referenced-issue labels (a fragment — `label`
and `release` are also required):

```yaml
workflow:
    pr_title:
        major: ['^[a-z]+(\([^)]*\))?!:']
        minor: ['^feat(\([^)]*\))?:']
        patch: ['^fix(\([^)]*\))?:']
    policies:
        sources: [pr_title, pr_labels, issues_labels]
```

### Ambiguity (checked first)

The deciding source must yield exactly one decision. Label matching is
case-insensitive and repeated identical labels count once. What counts is
the number of distinct impacts plus distinct release formats in that source:
more than one is ambiguous and fails with `VersionChangeError` (reason
`ambiguous`) listing the conflicts. Two formats bound to the _same_ label
value still count as two formats (and fail), as do two matching `pr_title`
impact categories. Ambiguity is checked before `release_at`, so conflicts
fail regardless of the minimum impact, and an authorized skip label cannot
bypass them.

### `release_at` and below-minimum

`release.release_at` is **required** and nullable: `patch`, `minor`,
`major`, or explicit `null` (there is no default).

- Impact hit (label or `pr_title` pattern): must meet the minimum. With
  `release_at: null`, an impact hit _never_ authorizes a release — only a
  release format label does.
- Format hit (labels only): counts as impact `patch`, so it fails when
  `release_at` is `minor` or `major`, and succeeds with `patch` or `null`.
- No decision hit at all, with `release_at: patch`: the merge releases a
  patch by default (`sources: ["release_at"]`, no labels). No label is needed.
  With `minor`, `major` or `null` it fails with `missing`.
- An authorized `skip-version` label on the PR skips the release when no
  decision hit exists. Without authorization it never skips, and the rules above
  apply.

A below-minimum hit is terminal (`VersionChangeError`, reason
`below-minimum`): the run fails naming the source, hit and minimum, with no
fallthrough to later sources, and skip-version cannot bypass it either.

### No decision and skip-version

`skip-version` is an **optional, explicit owner/admin bypass** — never an
implicit fallback and never a way to override a decision:

- It is consulted only after all configured sources have been checked and none
  decided. A PR with an impact hit or an ambiguous/below-minimum hit is never
  skipped by it.
- With `release_at: patch` and no decision hit, the release is a patch by
  default; an authorized skip label is the only way to avoid versioning. With
  `minor`, `major` or `null` and no decision hit, the run fails with
  `VersionChangeError` (`missing`) unless an authorized skip label applies.
  In dry-run, a missing decision is reported as "no plan"
  (see [Effects](#effects-and-gates)).
- The label must be on the PR itself (not on a referenced issue), matched
  case-insensitively against `policies.skip_version_label`
  (default `skip-version`). Authorization requires that the **last**
  `labeled`/`unlabeled` event for that label is `labeled`, that the label is
  still present on the PR, and that the actor of that last event currently
  holds `admin`/`maintain` collaborator permission. Lookup failures fail closed
  (treated as not authorized). An unauthorized skip label never skips.

### Current version bootstrap

The current version comes only from local git tags: the first hit of
`git tag --list "<tag_prefix>*" --sort=-v:refname`, with the prefix stripped.
No tag means `0.0.0`; a tag whose remainder is not a valid version fails with
a wrapped error naming the tag. That is why the quick start uses
`fetch-depth: 0` — the action does not fetch tags from the remote.

`policies.tag_prefix` defaults to `"v"` and must be non-empty (an empty
value is rejected at parse time). Doctor reports an error for a prefix
containing whitespace, glob characters (`*`, `?`, `[`), a backslash, `~`,
`^`, `:`, `..`, `@{`, a leading `-` or `/`, or a trailing `/`.

## Files and managed outputs

### `version_patterns`

Each pattern edits one text file. Fields:

| Field         | Required      | Default                  | Notes                                                                                                                                                                                                                                                   |
| ------------- | ------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `path`        | yes           | —                        | Workspace file to edit (non-empty). Must not overlap a managed output.                                                                                                                                                                                  |
| `mode`        | yes           | —                        | `literal` or `regexp`.                                                                                                                                                                                                                                  |
| `pattern`     | yes           | —                        | 1–500 chars; nested quantifiers are rejected (a safe outer quantifier repeating at most once, e.g. `(\d+)?`, is allowed; the guard is heuristic).                                                                                                       |
| `replacement` | `regexp` only | `literal`: `"{version}"` | Required for `regexp`; optional for `literal`.                                                                                                                                                                                                          |
| `replace_all` | no            | `false`                  | Replace every match instead of the first.                                                                                                                                                                                                               |
| `min_matches` | no            | `1`                      | Integer 0–100; fewer matches than this fail the run. Must be ≤ `max_matches`.                                                                                                                                                                           |
| `max_matches` | no            | `1`                      | Integer 1–100; more matches than this fail the run.                                                                                                                                                                                                     |
| `flags`       | no            | `""`                     | `regexp` only (non-empty with `literal` is a parse error): subset of `gimsuy` with no repeats — invalid/duplicated flags fail at parse with `invalid regexp flags '<flags>' in '<path>'`; `g` is stripped and re-added only when `replace_all` is true. |

`{version}` expands to the planned version: literally in `replacement` (and
in literal patterns), but regex-escaped inside a `regexp` pattern. Fewer
matches than `min_matches` (default `1`) fail the run — so zero matches now
fail unless `min_matches: 0` — and `min_matches` must be ≤ `max_matches`
(rejected at parse time otherwise). A missing file is only a doctor
_warning_, but the apply step then fails reading it.

### Managed outputs

`decision_trace_file`, `release_notes_file` and `changelog_file` (each
`null` or a path) are written by etiquetar itself:

- They must be distinct paths after resolution (including `./` aliases) —
  doctor errors otherwise; a `version_patterns` path resolving to any of
  them is likewise an error, at doctor time and again at apply time.
- `decision_trace_file`: pretty-printed JSON (4 spaces) with exactly
  `{sources, labels, change, current, version, released}` — `released`
  reflects whether a Release will actually be created — plus a trailing
  newline. For a `pr_title` decision, `labels` holds the matched patterns.
- `release_notes_file`: the release notes text: a `## <PR title> (#<n>)`
  heading plus one `- Closes #<issue>: <title>` line per collected issue.
  It does not contain the change object.
- `changelog_file`: seeds `# Changelog\n` when missing and inserts a
  `## <version>` entry after the `# Changelog` heading if present, else at
  the top of the file. An existing `## <version>` heading is not duplicated;
  a leading BOM is preserved and CRLF line endings are used when the
  existing body uses CRLF.

### `apply_changes`

`files.apply_changes` (default `true`) gates writing pattern matches and
managed outputs locally, and staging/committing them. When `false`, no
files are written and no commit is created — but dist, tag and Release still
run subject to the gates below. Files are written locally _before_ the dist
build, after snapshotting the `version_patterns` paths and managed outputs.
On any error before the release completes — including a `dist.command` or
packing failure and a `commitFiles` failure — those files are restored or
deleted best-effort and the error is rethrown, so no tag or Release follows
a failed commit/push. On a `git push` failure inside `commitFiles`, the
adapter first rolls back its local release commit (`git reset --soft
HEAD~1`) and unstages its paths, then throws, so the core restore leaves
the working tree back at the snapshot. Side effects of `dist.command`
outside those tracked files (e.g. other build artifacts) are not undone.
Dry-run writes nothing. With `apply_changes: true` but no diff, there is no
commit.

## Effects and gates

| Effect                                                        | Happens when                                                                                                                                                                                                              |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bump commit (`chore: release <tag>`, pushed to `origin HEAD`) | `apply_changes` is true, not dry-run, and the staged diff is non-empty. Independent of the `publish` flags below. Requires the release job to be checked out on a branch (see [Triggers and paths](#triggers-and-paths)). |
| Git tag                                                       | `publish.create_tag` is true and not dry-run. The tag always points at the current `HEAD` (after the optional bump commit). An existing tag at the same SHA is idempotent; at a different SHA it throws.                  |
| Dist build/pack + GitHub Release                              | All of: `create_tag` and `create_release` true, not dry-run, and the action's `skip_release` is not `"true"`.                                                                                                             |
| PR comment                                                    | PR check path only, when `pr_comment` is effectively true (single marked comment, updated in place, no version numbers; checklist bullets follow `policies.sources` — see [Triggers and paths](#triggers-and-paths)).     |

Consequences worth knowing:

- `create_tag: false` still commits the file changes (and forces
  `create_release: false` at parse time). `create_tag: true` with
  `create_release: false` commits and tags, but skips dist and Release.
- `skip_release: "true"` (action input) applies files and the tag when
  enabled, but skips dist and the GitHub Release entirely.
- Dry-run computes the plan and returns it without writing files, building,
  committing, tagging or releasing.
- Already-released skip: the release is skipped (`already-released`) when the
  latest tag points at `HEAD`, **or** when the PR's merge commit is an ancestor
  of the latest tag's commit — the second case covers a `main` that has moved
  past the tagged release commit, where the same PR would otherwise be planned
  again. No plan or outputs are produced on this skip path.
- Doctor errors always block the release path: any `error` diagnostic makes
  `applyRelease` return a `doctor` skip before any files are written, tagged or
  released, regardless of the action's `doctor` input (see [Doctor](#doctor)).
  The `doctor` input still gates only the PR check path.
- A `commitFiles` failure (including a `git push` failure) rolls back before
  tagging/releasing: the adapter undoes its local release commit with
  `git reset --soft HEAD~1` and unstages its paths, then the core restores
  or deletes the snapshotted `version_patterns` and managed-output files
  best-effort (external `dist.command` side effects are not undone).
- Release mechanics: a version containing `-` is a prerelease. The Release
  is created as `gh release create <tag> --title <tag> --notes <notes>
  --verify-tag` (plus `--prerelease` when applicable). `dist.command`
  (string or list) runs sequentially via `/bin/sh -c` with inherited stdio;
  `dist.dir` must be an existing directory and is packed with `tar` into a
  fresh temp directory as `dist-<version>-<basename(dir)>.tar.gz`, attached
  as a release asset and never committed.

> **Security warning:** `dist.command` is read from this repository's config
> and executed via `/bin/sh -c` in the consumer workspace. It must only ever
> run trusted code (e.g. triggered by `push` to `main` or a same-repo
> `pull_request` flow on trusted commits). Never combine a release path that
> runs `dist.command` with `pull_request_target` while checking out PR code:
> that would execute untrusted PR code with the workflow's secrets (including
> the write token) available.

## Doctor

Read-only diagnostics over the parsed config and workspace, reported as
`<level>: <message>` lines. They are always computed and printed — in the
action on both paths and in CLI `plan`/`apply`. **Warnings never fail.**
Blocking differs by path:

- **Release path (action and CLI `apply`/`plan`): any `error` blocks the
  release.** `applyRelease` returns a `doctor` skip before writing files,
  committing, tagging or releasing, regardless of the action's `doctor`
  input — printed errors alone never pass silently on this path.
- **PR check path (action): errors block only when doctor is enabled** —
  action input `doctor: "true"` (a `doctor` skip, no comment posted). With
  `doctor: "false"` (the default) the check still prints diagnostics and
  posts the comment.
- CLI `doctor` subcommand prints diagnostics and exits `1` on errors.

| Level   | Diagnostics                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| error   | A `release.labels` format not defined in `version.formats`; invalid `version_patterns` regexps or overlaps with managed outputs; managed outputs not distinct; label collisions (impact vs impact, impact vs release label, release label vs release label, skip label vs any impact/release label); unsafe `tag_prefix` (see above); `create_release` without `create_tag` (already rejected at parse time). |
| warning | A `version_patterns` path that does not exist; `dist.dir` without `dist.command` (may pack a stale directory); `dist.dir` already present in the workspace.                                                                                                                                                                                                                                                   |

In short: the check path is opt-in (`doctor` defaults to `"false"`), but the
release path is not — it always blocks on errors. The CLI `plan`/`apply`
commands follow the release-path rule and always block on errors.

## GitHub Action

`uses: etiquetar/etiquetar@v5` references a git ref (the moving major tag),
not the npm package. The composite action builds itself at runtime on every
run: `actions/setup-node@v6` provisions Node 22 with the npm cache
configured for the runtime build (`cache: npm`, keyed on the action's
`package-lock.json`), then `npm ci && npm run build` runs in the action
directory (this needs network access; `dist/` is not committed), and the
built entrypoint runs from your workspace. It therefore requires a Linux
runner (`bash`, `/bin/sh`, `tar`; `gh` and `git` are preinstalled on GitHub
runners). Maintainers: the moving `v5` tag is _not_ moved by this repo's
`publish.yml` (which only creates the `v<version>` release, gated on a
`test` job that runs check/typecheck/test/build and hands `dist/` to the
publish job as an artifact) — point it at the latest release commit
manually; previous major tags (`v4`, `v3`) stay frozen at their last
release for existing consumers. See
[`docs/workflows.md`](docs/workflows.md).

You do not need to configure a git identity: the action supplies a fallback
`github-actions[bot]` identity when none is configured.

### Triggers and paths

| Event                                                                           | Path                                                                                                                                                                                                    |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pull_request` / `pull_request_target` (open, synchronize, reopened, …)         | Check path: read-only doctor checks when `doctor: "true"`, plus the marked comment when `pr_comment` is enabled. No PR data is fetched and no outputs are set.                                          |
| `pull_request` / `pull_request_target` with `types: [closed]` and the PR merged | Release path — use this **or** `push`, never both in the same workflow (see below). A bare `pull_request:` trigger uses the default types and excludes `closed`; prefer the `push` path below.          |
| `pull_request` closed without merging                                           | Skipped ("PR closed without merge"); no outputs.                                                                                                                                                        |
| `push` (use `branches: [main]`)                                                 | Release path for the merged PR found for `HEAD` (or the `pr` input if given). The lookup is exact: `gh api repos/{owner}/{repo}/commits/{sha}/pulls`, keeping the first entry with `merged_at != null`. |
| `push` / `workflow_dispatch` with no merged PR for `HEAD`                       | Skipped with a warning (`no merged pull request found for this commit; skipping`) and exit `0`; no outputs. Covers direct (non-PR) pushes and a failed lookup.                                          |
| `workflow_dispatch`                                                             | Release path; the merged PR for `HEAD` is found the same way (or use the `pr` input).                                                                                                                   |
| Any other event                                                                 | Throws `unsupported GITHUB_EVENT_NAME`.                                                                                                                                                                 |

With no event name (local runs), the payload is used as a fallback:
`refs/heads/main` is a release event and a payload PR is a check event.

#### One release trigger per workflow

`push` to `main` and a merged `pull_request` `closed` event both take the
release path (`applyRelease`). Enabling **both** in the same consumer
workflow makes a single merge fire the release twice — a duplicate bump
commit, tag and Release attempt. Use exactly one release trigger. Prefer
`push` with `branches: [main]`, keeping a bare `pull_request:` trigger (default
types, no `closed`) for the check path only, as in the quick start. If you
release on `pull_request` `types: [closed]` instead, do not also enable the
`push` release path in that workflow. A `push` whose `HEAD` has no merged PR
(direct push, or the exact `commits/{sha}/pulls` lookup finds none) is not an
error: the action warns, skips the release and exits `0`.

#### Release job must check out a branch

When file changes are committed, the bump commit is pushed with
`git push origin HEAD`. That needs `HEAD` to be a branch tip (e.g. `main`),
not a detached checkout by SHA — as a `pull_request` `closed` run or a
`workflow_dispatch` by SHA would otherwise produce — because there is then
no branch for the push to update. In a separate release job (or whenever the
release is not triggered by a branch `push`, whose checkout is already on
that branch), check out the branch explicitly, keeping full history for tag
discovery:

```yaml
- uses: actions/checkout@v6
  with:
      ref: main
      fetch-depth: 0
```

The requirement applies to the release path; a check-only PR job does not
commit files and does not need it.

#### PR comment checklist

The marked comment posted on the check path is source-aware: its checklist
bullets are generated from `policies.sources`, in the configured priority
order, instead of asking for every kind of signal at once. Each configured
source contributes the bullet for what that source actually reads:

- `pr_title` — the PR title must match one of the configured
  `workflow.pr_title` title patterns for the intended impact;
- `pr_labels` — the PR itself must carry the impact or release-format label;
- `issues_labels` — an issue the PR closes (via `Closes`/`Fixes`/`Resolves
  #N` in the PR body) must carry the label.

The comment also notes the skip escape hatch: when no source decides, an
_authorized_ `policies.skip_version_label` (applied by an `admin`/`maintain`
collaborator — see "No decision and skip-version") lets the PR merge with no
release. The note does not apply to ambiguous or below-minimum hits, which
still fail. The checklist never contains version numbers.

### Inputs

Action inputs have three default layers: defaults set on the action input
win; `dry_run` and `pr_comment` intentionally have no action default and
inherit `workflow.publish.dry_run` / `workflow.publish.pr_comment` from the
YAML config (schema defaults `false` / `true`) when unset. `github_token`
likewise has no action default: the run step sets `GH_TOKEN` to
`inputs.github_token || github.token`, so an unset token falls back to the
workflow's `github.token`.

Boolean inputs (`doctor`, `dry_run`, `pr_comment`, `skip_release`) accept a
trimmed, case-insensitive `"true"`/`"false"`; any other non-empty value
fails the run. An empty value counts as unset.

| Input          | Required | Default                                                                      | Description                                                                                                                                                                                                                                                                |
| -------------- | -------- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `config`       | no       | action default `docs/etiquetar.yml`                                          | Path to the YAML configuration file, relative to the consumer workspace.                                                                                                                                                                                                   |
| `doctor`       | no       | action default `"false"`                                                     | Diagnostics are always computed and printed. On the PR check path, errors block (skip + exit `1`) only when `"true"`; on the release path, any error always blocks regardless of this input.                                                                               |
| `pr`           | no       | unset; resolved from the GitHub event                                        | Pull request number override (must be a positive integer, otherwise the run fails). Unset: the event PR, or the merged PR for `HEAD` found via the exact `commits/{sha}/pulls` lookup on push to main / `workflow_dispatch` (no hit there skips with a warning, exit `0`). |
| `dry_run`      | no       | unset in the action; inherits `workflow.publish.dry_run` (default `false`)   | Compute the plan without writing files, building, committing, tagging or releasing. A missing decision in dry-run yields no plan instead of failing.                                                                                                                       |
| `pr_comment`   | no       | unset in the action; inherits `workflow.publish.pr_comment` (default `true`) | Override `workflow.publish.pr_comment` for the PR check path; ignored on the release path.                                                                                                                                                                                 |
| `skip_release` | no       | action default `"false"`                                                     | Apply files and commit/tag when enabled, but skip dist and the GitHub Release, leaving them to the caller.                                                                                                                                                                 |
| `github_token` | no       | unset in the action; falls back to `github.token`                            | Token used as `GH_TOKEN` (the input when set, otherwise `github.token`) by the `gh` commands of the run step only. Git pushes (bump commit, tag) use the `actions/checkout` credentials instead.                                                                           |

Pushes made with the default `GITHUB_TOKEN` do not trigger other workflows.
If downstream workflows must run on the bump commit/tag, pass a PAT both as
`github_token` and as `token:` on `actions/checkout`, e.g.:

```yaml
- uses: actions/checkout@v6
  with:
      fetch-depth: 0
      token: ${{ secrets.PAT }}
- uses: etiquetar/etiquetar@v5
  with:
      config: docs/etiquetar.yml
      github_token: ${{ secrets.PAT }}
```

### Outputs

| Output     | Description                                                   |
| ---------- | ------------------------------------------------------------- |
| `version`  | Planned version without the tag prefix.                       |
| `tag`      | Planned git tag, including `tag_prefix`.                      |
| `change`   | Resolved change as JSON (`{ bump }` or `{ format }`).         |
| `released` | `"true"` only when a tag and a Release were actually created. |

Outputs are set on the release path when a plan is computed, including
dry-run plans. They are empty (unset) on the pull-request check path and on
skip paths (a doctor error — always blocking on the release path, or with
`doctor: "true"` on the check path — authorized `skip-version`,
`already-released`, closed unmerged pull request, a `push` /
`workflow_dispatch` with no merged PR for `HEAD`, or a dry-run with no
decision). When a plan is
computed but no Release is created (dry-run, `skip_release: "true"`, or
`publish.create_release: false`), `released` is `"false"` even though a tag
may have been created.

### Permissions

Explicit `permissions:` blocks revoke every unspecified permission, so grant
only what the path you run needs:

| Path / feature                            | Minimum                                                                                                                               |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| PR check with `pr_comment` enabled        | `pull-requests: write` (post/update the marked comment). The check itself fetches no PR data.                                         |
| PR check with `pr_comment` disabled       | No write permissions needed (diagnostics are local).                                                                                  |
| Release path (PR labels only)             | `contents: write` (bump commit, tag push, Release) + `pull-requests: read` (read the PR, find the merged PR for `HEAD`).              |
| Release with `issues_labels` in `sources` | Add `issues: read` (fetch the referenced issues).                                                                                     |
| Release with the skip-version lookup      | Add `issues: read` (read the PR timeline/labels for the authorization check; if the token cannot read them, the lookup fails closed). |

A single job handling both the check and release events therefore needs at
least `contents: write` and `pull-requests: write` (as in the quick start),
plus `issues: read` when the rows above apply.

This repository's own `.github/workflows/publish.yml` does not invoke the
action; see [`docs/workflows.md`](docs/workflows.md).

## Local CLI

When GitHub Actions runners are queued, you can run the same core
decision/files/dist/tag/release logic locally with `gh` authenticated. The
CLI does not publish to npm, infer dist-tags or use OIDC — that stays in each
repository's publish workflow. It also has no comment, `skip_release` or
token flags; those are action inputs only.

```sh
npx @etiquetar/etiquetar doctor [--config <path>]
npx @etiquetar/etiquetar plan  --pr <number> [--config <path>]
npx @etiquetar/etiquetar apply --pr <number> --yes [--config <path>]
```

| Command  | Behavior                                                                                                                                                       |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `doctor` | Print diagnostics; exit `1` on errors. `--pr` is exempt (accepted but unused) despite the usage string. `--yes` is rejected here (apply-only).                 |
| `plan`   | Forces `doctor: true` and `dry_run: true`: prints diagnostics and the plan JSON, writes nothing. As a dry-run it works on an open (unmerged) PR.               |
| `apply`  | Forces `doctor: true` and `dry_run: false` (overriding `workflow.publish.dry_run`): runs the full release flow for a merged PR. Requires `--yes` confirmation. |

`--config` defaults to `docs/etiquetar.yml` relative to the working
directory. Unknown arguments, duplicate `--config`/`--pr`/`--yes` flags,
and missing flag values all fail with an error; a flag value starting with
`--` is rejected as a missing value (so `--pr --yes` fails rather than
treating `--yes` as the PR number). `--yes` is allowed only for `apply`,
and `apply` without `--yes` fails before running anything — use `plan` to
preview instead. `plan`/`apply` require a positive integer `--pr`.

## Library

The package publishes a single entry point (`"."` → `dist/index.mjs`, plus
`./package.json`). Its exports are:

- Config: `loadConfig`, `parseConfigDocument`, `workflowConfigSchema`, and
  the `Config`, `WorkflowConfig`, `Source` types.
- Flow: `applyRelease`, `checkPr`, `formatPlan`, and the `ApplyDeps`,
  `ApplyResult`, `SkipReason` types.
- Decision: `decideChange`, `planRelease`, `collectIssues`,
  `VersionChangeError`, `DEFAULT_SKIP_LABEL`, and the `ReleasePlan`,
  `Signals`, `VersionChangeErrorReason` types (`"missing"` | `"ambiguous"` |
  `"below-minimum"`).
- Doctor: `doctor` and the `Diagnostic` type.
- GitHub adapter: `createGhAdapter`, `parseJsonLines`.
- Shared types: `Change`, `Impact`, `Issue`, `PullRequest`, `Tag`,
  `PlatformAdapter`, `PlatformReader`, `PlatformWriter`.

Internal helpers are not exported — notably `applyVersionPatterns`,
`writeOutputs`, `validateVersionPatterns`, `managedOutputs`, `packDist` and
`runDistCommands` are implementation details behind `applyRelease`.

## Development

```sh
npm ci
npm run check        # Biome CI (format + lint)
npm run format:check
npm run lint
npm run typecheck
npm test
npm run build
npm run publint
npm run attw
```

`npm run format` rewrites formatting in place. `dist/` is generated at
runtime by the composite action and never committed.

## License

MIT
