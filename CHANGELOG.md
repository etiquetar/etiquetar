# Changelog

## [5.3.1](https://github.com/etiquetar/etiquetar/releases/tag/v5.3.1)

- [fix: use PR title and body in changelog entries and omit empty template lines](https://github.com/etiquetar/etiquetar/pull/51)
## Summary
Found on the live 5.3.0 changelog: the default \`changelog_entry_template\` rendered \`- [feature](.../pull/50)\` (the label name, not the PR title) and left \`{commit_msg}\` as literal text.
- \`changelogContext\` now receives the \`PullRequest\` and uses \`pr.title\` and \`pr.body\` instead of \`plan.labels\`.
- \`renderTemplate\` omits lines whose placeholders have no value, so an empty \`{commit_msg}\` never appears literally.
- The 5.3.0 entry in \`CHANGELOG.md\` is corrected to the real PR title.
## Validation
- New regression test: an entry template with an absent \`{commit_msg}\` renders only the link line.
- 215 tests pass; \`npm run check\`, \`npm run typecheck\`.
Co-Authored-By: opencode-agent[bot] <opencode-agent[bot]@users.noreply.github.com>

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
