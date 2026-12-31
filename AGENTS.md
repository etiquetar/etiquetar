# Repository guidelines

## Simplicity first

- Prefer the shortest clear solution. Readability beats cleverness.
- Keep functions small and single-purpose. Name things after what they do.
- Use defaults (`??`, schema defaults, helper functions) instead of repeated
  ternaries for the same value.
- Do not add abstractions, options or dependencies before there is a real need.
- The package is language-agnostic: no npm/cargo/maven-specific behavior in the
  core. Package publishing belongs to each repository's workflow.

## Where features live

- `src/config.ts` — Zod schema for `workflow`, YAML parsing and delegation of
  `version` to `@etiquetar/etiquetar-semver` (`writeConfig`).
- `src/core/` — pure decision and orchestration logic (`plan.ts`, `apply.ts`,
  `files.ts`, `doctor.ts`, `types.ts`). No `gh`, `git` or filesystem commands in
  `plan.ts`.
- `src/adapters/gh.ts` — `PlatformAdapter` implementation backed by `gh` and
  `git`. Works in GitHub Actions and locally with the user's `gh` login.
- `src/action.ts` — composite action entrypoint (`action.yml` builds at runtime).
- `src/cli.ts` — local CLI (`doctor`, `plan`, `apply`) sharing the same core.
- `src/index.ts` — public library exports.
- Tests sit next to the feature they cover: `plan.ts` → `plan.test.ts`.
- `docs/etiquetar.yml` — documented, parse-tested configuration example.
  It is not this repository's live release config: `publish.yml` never loads
  it (publishing is driven by the `version` field in `package.json`); only the
  test suite parses it as a sample.

## Configuration contract

- `workflow` has four groups: `label`/`pr_title`/`release`/`policies` (version
  decision), `files` (text edits and committed outputs), `dist` (consumer
  build command and directory attached to a release, never committed) and
  `publish` (tag, release, dry-run, PR comment). The root document must be a
  YAML object with `workflow`; every object is strict (unknown keys fail at
  parse). `label`/`release`/`policies` are required, while `pr_title`/`files`/
  `dist`/`publish` may be omitted entirely and then take schema defaults.
- Defaults live in the Zod schemas; do not duplicate them in other code.
  Documentation may mirror a default when explaining a key, but the schema is
  the single source of truth in code and wins if the two drift.
- `policies.sources` is priority order, not a union, with no fallthrough: the
  first source with a decision decides — a matching title pattern for
  canonical `pr_title`, an impact or release label for canonical `pr_labels`
  or `issues_labels` (labels collected only from issues the PR closes via
  `Closes`/`Fixes`/`Resolves #N` in the PR body, deduplicated, inaccessible
  ones silently skipped; using it triggers fetching those issues). Legacy
  `pr`/`issues` stay accepted as aliases for `pr_labels`/`issues_labels`, but
  duplicates after alias normalization (`[pr, pr_labels]`, `[issues,
  issues_labels]`, exact repeats) are rejected at parse. Only a source with
  no hit is skipped: ambiguity in the deciding source and a below-minimum
  hit are both terminal (no fallthrough, and an authorized skip label cannot
  bypass either). With no decision anywhere, the run fails with
  `VersionChangeError`, except an authorized `policies.skip_version_label`
  (default `skip-version`) which succeeds with no plan, and a dry-run missing
  decision, which is swallowed and returns no plan.
- `workflow.pr_title` holds `major`/`minor`/`patch` lists (default empty) of
  case-insensitive regexps matched against the PR title — only the first
  500 characters of the title are matched. Patterns are validated at parse
  (1–500 chars, must compile, nested quantifiers rejected; a safe outer
  quantifier repeating the group at most once — `?`, `{0,1}`, `{1}`, e.g.
  `(\d+)?` — is allowed, but the guard remains heuristic) even when unused,
  but are inert unless `pr_title` is in `policies.sources`. Title matches
  yield impacts only (release formats come only from labels) and obey the
  normal ambiguity and `release_at` rules.
- `workflow.release.release_at` is required with no default; `null` is only
  valid as an explicit value. `null` blocks impact labels and `pr_title`
  impacts alike (only a release-format label authorizes), and a format hit
  counts as `patch` for the minimum, so it fails below-minimum when
  `release_at` is `minor`/`major`. `policies.tag_prefix` defaults to `v`
  and must be non-empty (empty is rejected at parse); doctor rejects
  whitespace and glob/backslash/`~^:`/`..`/leading `-` or `/`/trailing
  `/`/`@{` hazards. `skip_version_label`
  authorization requires the label on the PR itself (case-insensitive), a
  `labeled` timeline event still present, and an actor currently
  `admin`/`maintain`; lookup failures silently mean unauthorized.
- `files.version_patterns` is the only file-editing mechanism: literal or
  bounded regexp (`path`/`mode`/`pattern` required; `replacement` required
  for regexp, defaults to `{version}` for literal; `replace_all` default
  false; `min_matches` integer 0–100, default 1, and `max_matches` integer
  1–100, default 1, with `min_matches` ≤ `max_matches` enforced at parse;
  regexp-only `flags` limited to `gimsuy` with no repeats — non-empty flags
  on a literal pattern are rejected, and invalid/duplicated flags get the
  distinct parse error `invalid regexp flags '<flags>' in '<path>'` — `g`
  derived from `replace_all`), `{version}` expansion (regex-escaped inside
  a regexp pattern, literal in replacements), 500-char pattern cap and
  ReDoS guard (safe outer quantifier e.g. `(\d+)?` allowed; heuristic
  limits remain). Fewer than `min_matches` matches fails at apply (zero
  matches fail unless `min_matches: 0`); a missing path file is a doctor
  warning but throws at apply. Paths must not overlap managed outputs, and
  managed outputs must be distinct — both checks resolve paths first, so
  `./` aliases count as the same file.
- Doctor (`src/core/doctor.ts`) is read-only: errors cover undefined release
  formats, pattern/managed-output overlap and invalid regexps, label
  collisions (impact/impact, impact/release, release/release, skip vs
  reserved), `tag_prefix` hazards and `create_release` without `create_tag`;
  warnings (missing pattern path, `dist.dir` without a command or already
  existing) never fail. Diagnostics are always computed and printed. The
  release path (`applyRelease`) blocks on any error regardless of the action's
  `doctor` input; only the PR check path (`checkPr`) blocks conditionally on
  `doctor: "true"`. CLI `plan`/`apply` follow the release rule and always
  block on errors. CLI `plan` is a dry-run and works on an open (unmerged)
  PR; CLI `apply` requires a merged PR and `--yes` confirmation, and a flag
  value starting with `--` is rejected as a missing value.
- Two different `dist` values: this repository's tsdown build output `dist/`
  (the composite action builds it at runtime in `github.action_path`; never
  committed) and a consumer's `workflow.dist` (build command plus directory
  packed as a release asset, likewise never committed or staged).

## Platform boundary

- PR/tag/release/comment platform I/O goes through `PlatformAdapter`
  (`src/core/types.ts`) so GitLab, Bitbucket or local dry-run adapters can be
  added for those operations without touching the decision core. The claim
  stops there: `src/core/apply.ts` still calls concrete `packDist`/
  `runDistCommands` helpers from `src/adapters/gh.ts`, and `src/core/files.ts`
  does direct filesystem I/O — `dist` packing/commands and file editing
  remain concrete dependencies, not adapter operations.
- `GitHubAdapter` uses `gh` + `git`; never read credentials from config files
  or print tokens. For consumers the canonical mechanism is the action's
  `github_token` input (no action default; the run step passes
  `inputs.github_token || github.token` as `GH_TOKEN`), used only for the
  run step's `gh` calls; `git push` instead uses the credentials persisted
  by `actions/checkout`, so a PAT meant to trigger downstream workflows
  must also be given to checkout as its `token:`. The action's runtime
  build (`npm ci` in `github.action_path`) uses setup-node's npm cache,
  keyed on the action's `package-lock.json`.
- Authorization checks (such as `skip-version`) must verify collaborator
  permission (`admin`/`maintain`) via `gh api`, not just the presence of a label.
- The action resolves the merged PR for a `push`/`workflow_dispatch` `HEAD`
  exactly, via `gh api repos/{owner}/{repo}/commits/{sha}/pulls` (first entry
  with `merged_at != null`), never by reverse search. No hit (direct push or
  lookup failure) warns (`no merged pull request found for this commit;
  skipping`), skips and exits `0`.
- Already-released skip: `applyRelease` skips when the latest tag points at
  `HEAD` **or** the PR's `mergeSha` is an ancestor of the latest tag's commit
  (optional adapter `isAncestor`, `git merge-base --is-ancestor` on `gh`).
- Security: consumer `workflow.dist.command` runs via `/bin/sh -c` from repo
  config. Never run the release path with `pull_request_target` + checkout of
  PR code — that executes untrusted PR code with secrets. Safe patterns are
  `push` to the release branch or same-repo `pull_request` on trusted commits.

## Language

- Everything in this repository is in English: code, identifiers, comments,
  docs, tests and commit messages.

## Good practices

- Validate external input with the Zod schemas and treat the returned config as
  read-only. There is no global config state.
- Use `npm ci` for reproducible installs. `format`, `format:check`, `lint`,
  `check`, `typecheck`, `test`, `build`, `publint` and `attw` must pass before
  merging.
- Do not commit generated output (this repository's tsdown `dist/`,
  `coverage/`) and do not repeat checks in publish lifecycle scripts.
- Two workflows only:
    - `quality.yml` (`opened`, `synchronize`, `reopened`, `labeled`, `unlabeled`):
      `quality` job runs `npm run format` + `etiquetar autocommit`, check,
      typecheck, test, build, publint, attw, pack --dry-run and manifest validation;
      `doctor` job fetches tags, runs `etiquetar check --pr N --comment` (doctor,
      version preview and checklist) and smoke-tests `uses: ./`.
    - `publish.yml` (`push` to `main`, `workflow_dispatch`): a single `publish`
      job runs `etiquetar apply` (bump, changelog, `dist/`, tag, GitHub Release)
      and then npm publish via trusted publishing (OIDC). Tests are not repeated
      here; they already ran in `quality.yml` on the PR.
- `main` is protected: squash merges only, linear history, no force push or
  deletion, and `quality` + `doctor` required (admins may bypass). Bump commits
  pushed by `etiquetar` need an admin PAT in the `RELEASE_TOKEN` secret, used
  only as the checkout `token` in `publish.yml`. Never store tokens in the
  repository.

## Releases and versioning

- Do not bump the version by hand. Impact comes from PR labels (`breaking`,
  `feature`, `fix`; no label releases a patch, `skip-version` is the
  owner/admin bypass; see `.github/etiquetar.yml`). Merge with squash:
  `publish.yml` runs `etiquetar apply`, which commits the bump in
  `package.json` and `package-lock.json`, prepends `CHANGELOG.md` with the
  release link and commit messages, tags `v<version>`, creates the GitHub
  Release with `dist/` attached, and then publishes to npm.
- Recovery: if npm publish fails after the release, re-run `publish.yml` with
  `workflow_dispatch` on `main`. The bump commit matches no merged PR, so only
  the npm step runs.
- Maintain the moving major tag (`v5` at the time of writing) pointing at the
  latest release commit so `uses: etiquetar/etiquetar@v5` works. This step is
  manual: `publish.yml` only creates the exact `v<version>` GitHub Release and
  never moves `v5`, so a maintainer must fast-forward the major tag after each
  publish. Previous major tags (`v4`, `v3`) stay frozen at their last
  release for existing consumers.

## Pull requests by agents

When an agent opens a pull request, append the agent as a co-author at the end
so the tool used is explicit:

```text
Co-Authored-By: opencode-agent[bot] <opencode-agent[bot]@users.noreply.github.com>
```
