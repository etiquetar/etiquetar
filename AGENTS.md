# Repository guidelines

## Simplicity first

- Prefer the shortest clear solution; readability beats cleverness.
- Keep functions small and single-purpose, named after what they do. Use
  helpers such as `reduce` or `find` only when they remove boilerplate, not to
  look compact; a plain loop is often clearer.
- Do not add abstractions, options or dependencies before there is a real need.

## Structure

- Every value and rule has one source of truth.
- Public behavior lives in `src/functions/`, one feature per folder, re-exported
  from its `index.ts`, then from `src/functions/index.ts` and `src/index.ts`.
- Every named function gets its own file with JSDoc, including internal helpers.
  Facilitators that only delegate and state set/get/clear helpers may share a
  module.
- Types and schemas live in `src/types/` and describe data, not behavior.
  Defaults live in the schemas; never copy them into other files.
- Tests sit next to the feature they cover: `feature.ts` → `feature.test.ts`.

## Issues and planning

- Read open issues before non-trivial work and create one when the work is not
  tracked yet.
- Label every issue with an area (`cli`, `config`, `mapper`, `format`) and its
  impact (`breaking` for major, `feature` for minor, `fix` for patch).
- Keep the issue list current: close finished issues, update descriptions and
  link pull requests to the issues they implement. Pick a PR's version bump
  from its issue's impact label.

## Good practices

- Validate external input with the existing schemas and treat loaded config as
  read-only. Reads fall back to the built-in default when nothing was loaded.
- Use `npm ci` for reproducible installs. `format:check`, `lint`, `typecheck`,
  `test`, `build` and `publint` must pass before merging. Checks and build
  steps are declared once in the workflows.
- Do not commit generated output (`dist/`, `coverage/`) and do not repeat checks
  in publish lifecycle scripts.
- Keep workflows scoped: quality checks on pull requests, publishing after
  merge. Never store tokens in the repository; use npm trusted publishing
  (OIDC).

## Language

Everything in this repository is in English: code, identifiers, comments,
docs, tests and commit messages.

## Pull requests by agents

Append the agent as a co-author so the tool used is explicit:

```text
Co-Authored-By: opencode-agent[bot] <opencode-agent[bot]@users.noreply.github.com>
```
