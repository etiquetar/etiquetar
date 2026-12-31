# Changelog

## [5.4.3](https://github.com/etiquetar/etiquetar/releases/tag/v5.4.3)

- [fix: render commit bodies once and indent them as Markdown blocks](https://github.com/etiquetar/etiquetar/commit/fb635e7b7942ee753f195941a92b0003327889ca)
    ## Summary
    Found on the live 5.4.2 changelog (#57): the PR body contained literal `{commit_title}` and `{commit_msg}` in a code block, and `renderTemplate` re-expanded them when substituting `{commit_msg}`. Also, the commit body was not indented as a Markdown block, so `quality` reformatted it on the next PR.
    - `renderTemplate` now expands placeholders in a single pass over the template, storing values in a side table; text inside a commit body is never re-expanded.
    - Multiline commit bodies are indented with 4 spaces on every line, matching Markdown and Biome formatting; empty lines are still dropped.
    - Default `changelog_entry_template` is `"- [{commit_title}]({commit_url})\n{commit_msg}"`.
    - The 5.4.2 changelog entry is corrected to the real PR body.
    ## Validation
    - New test: a commit body containing `{commit_title}` is preserved literally.
    - 220 tests pass; `npm run check`, `npm run typecheck`.
    Co-Authored-By: opencode-agent[bot] <opencode-agent[bot]@users.noreply.github.com>

- Release: [5.4.3](https://github.com/etiquetar/etiquetar/releases/tag/v5.4.3)
- Dist: dist-5.4.3-dist.tar.gz

## [5.4.2](https://github.com/etiquetar/etiquetar/releases/tag/v5.4.2)

- [fix: include commit message body in the default changelog entry](https://github.com/etiquetar/etiquetar/commit/0c201dd480109cd76f2bc04b0194e8e2a7755807)
    ## Summary

    The 5.4.1 changelog still had only the commit headline. Two changes were lost when the branch for #54 was deleted after its merge; this PR reapplies them.
    - Default `files.changelog_entry_template` is `"- [{commit_title}]({commit_url})\n  {commit_msg}"`, so the commit message body appears indented below the linked headline (#47).
    - `renderTemplate` indents every line of a multiline value to the placeholder's column and drops lines whose placeholders have no value.
    - Combined with #56 (PR body as the message body for single-commit squash merges), squash releases now show the full message. ## Validation
    - Two new tests: multiline commit body indentation and omission of the body line when empty.
    - 219 tests pass; `npm run check`, `npm run typecheck`.
      Co-Authored-By: opencode-agent[bot] <opencode-agent[bot]@users.noreply.github.com>

- Release: [5.4.2](https://github.com/etiquetar/etiquetar/releases/tag/v5.4.2)
- Dist: dist-5.4.2-dist.tar.gz

## [5.4.1](https://github.com/etiquetar/etiquetar/releases/tag/v5.4.1)

- [fix: use PR body as commit message body on squash merges](https://github.com/etiquetar/etiquetar/commit/bf62ad815370b0fd46e0975dffbada8b0b70a60f)

- Release: [5.4.1](https://github.com/etiquetar/etiquetar/releases/tag/v5.4.1)
- Dist: dist-5.4.1-dist.tar.gz

## [5.4.0](https://github.com/etiquetar/etiquetar/releases/tag/v5.4.0)

- [feat: render changelog entries from merged PR commit messages](https://github.com/etiquetar/etiquetar/commit/a939da7c290b727eabf1b136d590f7666721b361)

- Release: [5.4.0](https://github.com/etiquetar/etiquetar/releases/tag/v5.4.0)
- Dist: dist-5.4.0-dist.tar.gz

## [5.3.1](https://github.com/etiquetar/etiquetar/releases/tag/v5.3.1)

- [fix: use PR title and body in changelog entries and omit empty template lines](https://github.com/etiquetar/etiquetar/pull/51)

- Release: [5.3.1](https://github.com/etiquetar/etiquetar/releases/tag/v5.3.1)
- Dist: dist-5.3.1-dist.tar.gz

## [5.3.0](https://github.com/etiquetar/etiquetar/releases/tag/v5.3.0)

- [feat: configurable changelog templates for version titles and commit entries (#50)](https://github.com/etiquetar/etiquetar/pull/50)

- Release: [5.3.0](https://github.com/etiquetar/etiquetar/releases/tag/v5.3.0)
- Dist: dist-5.3.0-dist.tar.gz

## 5.2.0

## feat: preview the planned release in the pre-integration checklist (#45)

## 5.1.3

## fix: drop npm cache from the action setup-node step and smoke-test uses: ./ (#46)

## 5.1.2

## fix: keep one blank line between changelog entries and no trailing blank line (#44)

## 5.1.1

## docs: describe etiquetar-driven release in AGENTS.md (#43)

## 5.1.0

## feat: release with etiquetar in publish (bump, changelog, dist, tag, release) (#40)
