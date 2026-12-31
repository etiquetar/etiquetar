# Changelog

## [5.6.6](https://github.com/etiquetar/etiquetar/releases/tag/v5.6.6)

- [ci: skip publish on etiquetar bump commits](https://github.com/etiquetar/etiquetar/commit/8b4bc7d5484d8d180ebc0dc5aa4e33aa28cd65d3)
    ## Summary
    Prevents the duplicate publish observed on 5.6.5 (E409 `Cannot publish over previously staged version`).
    When etiquetar pushes its bump commit (`chore: release v...`) to `main`, that push triggers another `publish.yml` run for the same version. The `publish` job now skips on those commits. Recovery via `workflow_dispatch` on `main` remains enabled.
    ## Validation
    - `publish.yml` parses as valid YAML; `npm run check` passes.
    - CI: `quality` and `doctor`.
    Co-Authored-By: opencode-agent[bot] <opencode-agent[bot]@users.noreply.github.com>

- Release: [5.6.6](https://github.com/etiquetar/etiquetar/releases/tag/v5.6.6)
- Dist: dist-5.6.6-dist.tar.gz

## [5.6.5](https://github.com/etiquetar/etiquetar/releases/tag/v5.6.5)

- ci: use RELEASE_TOKEN for bump push under main protection (#68)

- Release: [5.6.5](https://github.com/etiquetar/etiquetar/releases/tag/v5.6.5)
- Dist: dist-5.6.5-dist.tar.gz

## [5.6.4](https://github.com/etiquetar/etiquetar/releases/tag/v5.6.4)

- ci: consolidate into quality.yml and publish.yml with two jobs (#66)

- Release: [5.6.4](https://github.com/etiquetar/etiquetar/releases/tag/v5.6.4)
- Dist: dist-5.6.4-dist.tar.gz

## [5.6.3](https://github.com/etiquetar/etiquetar/releases/tag/v5.6.3)

- docs: make skip-version an explicit owner/admin bypass contract (#64)

- Release: [5.6.3](https://github.com/etiquetar/etiquetar/releases/tag/v5.6.3)
- Dist: dist-5.6.3-dist.tar.gz

## [5.6.2](https://github.com/etiquetar/etiquetar/releases/tag/v5.6.2)

- test: add CLI integration tests with a temporary bare git remote (#63)

- Release: [5.6.2](https://github.com/etiquetar/etiquetar/releases/tag/v5.6.2)
- Dist: dist-5.6.2-dist.tar.gz

## [5.6.1](https://github.com/etiquetar/etiquetar/releases/tag/v5.6.1)

- ci: build etiquetar CLI outside dist in publish (#62)

- Release: [5.6.1](https://github.com/etiquetar/etiquetar/releases/tag/v5.6.1)
- Dist: dist-5.6.1-dist.tar.gz

## [5.6.0](https://github.com/etiquetar/etiquetar/releases/tag/v5.6.0)

- [feat: accept plain Conventional Commit prefixes in pr_title](https://github.com/etiquetar/etiquetar/commit/430de43038ea93f389d762173dc21e17923ed0e3)
    ## Summary

    Closes #55. Devs no longer need to write raw regexes for common Conventional Commits titles.
    - Plain prefixes in \`pr_title\` (`feat`, `fix`, `breaking`) are expanded to anchored patterns: \`^feat(?:\([^)]*\))?:\`, matching \`feat:\`, \`feat(scope):\`, case-insensitively, and not matching \`feature:\`.
    - \`!\` expands to \`^(?:[a-z]+(?:\([^)]*\))?)?!:\`, so \`feat!:\` is major (and does not also match the \`feat\` minor prefix).
    - Any string containing regex characters stays a raw regex, preserving all existing configs.
    - \`docs/etiquetar.yml\` shows the simple prefix form first and the equivalent regexes below. ## Validation
    - 235 tests pass: expansion unit tests, \`decideChange\` tests for scoped/uppercase/breaking/non-matching titles, and updated ambiguity/truncation tests using explicit regexes.
    - \`npm run check\`, \`npm run typecheck\`.
      Closes #55
      Co-Authored-By: opencode-agent[bot] <opencode-agent[bot]@users.noreply.github.com>

- Release: [5.6.0](https://github.com/etiquetar/etiquetar/releases/tag/v5.6.0)
- Dist: dist-5.6.0-dist.tar.gz

## [5.5.0](https://github.com/etiquetar/etiquetar/releases/tag/v5.5.0)

- [feat: generic autocommit API, CLI and dist-tag command](https://github.com/etiquetar/etiquetar/commit/407ce35b71105ef8379b2aef174eb01148dc7a58)

- [ci: rebase PR branch before autocommit in quality](https://github.com/etiquetar/etiquetar/commit/842cf702b99b44d3ee392d9d5b30dff7a7d238cf)

- [ci: stash formatting changes while rebasing PR branch](https://github.com/etiquetar/etiquetar/commit/c5f07ef0727f74cf91bf03658ba0944605b07a10)

- [style: apply automated formatting](https://github.com/etiquetar/etiquetar/commit/7fd35a66f0809b8dec240e95c8a71b5a04a6246f)

- [chore: re-run checks after formatting commit](https://github.com/etiquetar/etiquetar/commit/47624e2e9b9c7c6cc1fa8e259d3991bcee9e200b)

- Release: [5.5.0](https://github.com/etiquetar/etiquetar/releases/tag/v5.5.0)
- Dist: dist-5.5.0-dist.tar.gz

## [5.4.3](https://github.com/etiquetar/etiquetar/releases/tag/v5.4.3)

- [fix: render commit bodies once and indent them as Markdown blocks](https://github.com/etiquetar/etiquetar/commit/fb635e7b7942ee753f195941a92b0003327889ca)
    ## Summary

    Found on the live 5.4.2 changelog (#57): the PR body contained literal `{commit_title}` and `{commit_msg}` in a code block, and `renderTemplate` re-expanded them when substituting `{commit_msg}`. Also, the commit body was not indented as a Markdown block, so `quality` reformatted it on the next PR.
    - `renderTemplate` now expands placeholders in a single pass over the template, storing values in a side table; text inside a commit body is never re-expanded.
    - Multiline commit bodies are indented with 4 spaces on every line, matching Markdown and Biome formatting; empty lines are still dropped.
    - Default `changelog_entry_template` is `"- [{commit_title}]({commit_url})\n{commit_msg}"`.
    - The 5.4.2 changelog entry is corrected to the real PR body. ## Validation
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
