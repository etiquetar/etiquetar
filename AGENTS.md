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
- `docs/etiquetar.yml` — documented, live configuration example.

## Configuration contract

- `workflow` has four groups: `label`/`pr_name`/`release`/`policies` (version
  decision), `files` (text edits and committed outputs), `dist` (build command
  and directory attached to a release, never committed), `publish` (tag,
  release, dry-run, PR comment).
- Defaults live in the Zod schemas; do not copy them into other files.
- `policies.sources` is priority order, not a union, with no fallthrough: the
  first source with a decision decides — a matching title pattern for
  canonical `pr_name`, an impact or release label for canonical `pr_labels`
  or `issues_labels` (labels collected from issues referenced by the PR,
  triggering issue fetch). Legacy `pr`/`issues` stay accepted as aliases for
  `pr_labels`/`issues_labels`. Without a decision, the run fails with
  `VersionChangeError` unless an owner/maintainer applied
  `policies.skip_version_label` (default `skip-version`).
- `workflow.pr_name` holds `major`/`minor`/`patch` lists (default empty) of
  case-insensitive regexps matched against the PR title. Title matches yield
  impacts only (release formats come only from labels) and obey the normal
  ambiguity and `release_at` rules.
- `files.version_patterns` is the only file-editing mechanism: literal or
  bounded regexp, `{version}` expansion, 500-char pattern cap, ReDoS guard and
  `max_matches`. Paths must not overlap managed outputs.
- `dist/` is never committed. The composite action builds it at runtime.

## Platform boundary

- All platform I/O goes through `PlatformAdapter` (`src/core/types.ts`) so
  GitLab, Bitbucket or local dry-run adapters can be added without touching the
  core.
- `GitHubAdapter` uses `gh` + `git`; never read credentials from config files
  or print tokens. In Actions, pass `GH_TOKEN: ${{ github.token }}`.
- Authorization checks (such as `skip-version`) must verify collaborator
  permission (`admin`/`maintain`) via `gh api`, not just the presence of a label.

## Language

- Everything in this repository is in English: code, identifiers, comments,
  docs, tests and commit messages.

## Good practices

- Validate external input with the Zod schemas and treat the returned config as
  read-only. There is no global config state.
- Use `npm ci` for reproducible installs. `format`, `check`, `typecheck`,
  `test`, `build`, `publint` and `attw` must pass before merging.
- Do not commit generated output (`dist/`, `coverage/`) and do not repeat checks
  in publish lifecycle scripts.
- `quality.yml` checks formatting and auto-commits to the PR branch; it checks
  out `github.sha` so it survives deleted branches and only pushes if the PR
  branch still exists on origin.
- `publish.yml` is copied from `etiquetar-semver` and publishes via npm trusted
  publishing (OIDC) plus GitHub Release. Never store tokens in the repository.
- The action (`action.yml`) is not invoked by this repository's own workflows
  until it has been tested end-to-end against a consumer repository.

## Releases and versioning

- Bump with `npm version patch|minor|major --no-git-tag-version` in a PR, then
  merge with squash. `publish.yml` publishes the exact version and creates the
  GitHub Release on `push` to `main`.
- Maintain the moving major tag (`v3` at the time of writing) pointing at the
  latest release commit so `uses: etiquetar/etiquetar@v3` works. Previous major
  tags (such as `v2`) stay frozen at their last release for existing consumers.

## Pull requests by agents

When an agent opens a pull request, append the agent as a co-author at the end
so the tool used is explicit:

```text
Co-Authored-By: opencode-agent[bot] <opencode-agent[bot]@users.noreply.github.com>
```
