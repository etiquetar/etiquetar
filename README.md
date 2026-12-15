# @etiquetar/etiquetar

Label-based versioning and release automation for GitHub repositories.

Etiquetar reads labels on issues and pull requests to decide whether a version
change — and possibly a release — should happen. Semantic version parsing,
formatting and bumping are delegated to
[`@etiquetar/etiquetar-semver`](https://github.com/etiquetar/etiquetar-semver),
so this package focuses on the workflow rules around labels and releases.

> **Status:** early development. The public API is not stable yet and the
> package is not published on npm.

## Configuration

Configuration lives in [`docs/etiquetar.yml`](docs/etiquetar.yml). Its
`workflow` section has three parts: `label` maps each version bump to the
label that triggers it, `release` defines when a release is authorized, and
`policies` controls where labels are read from.

| Bump  | Default label |
| ----- | ------------- |
| major | `breaking`    |
| minor | `feature`     |
| patch | `fix`         |

The other defaults come from the schemas: `release.strategy` is `[patch]`,
`release.label` is `release`, `policies.sources` is `[pr]` and
`policies.allow_no_version_change` is `false`. `release.formats` is optional
and has no default: it maps `etiquetar-semver` format names (`alpha`, `beta`,
`rc`, ...) to the GitHub labels that select those prerelease channels.

Version formatting options (`format`, `formats`, `hide`) belong to
`etiquetar-semver` and are documented in its
[configuration](https://github.com/etiquetar/etiquetar-semver/blob/main/docs/etiquetar-semver.yml).

## API

`loadConfig` validates the `workflow` section, applies the schema defaults and
makes the result active. `loadYamlConfig` does the same for a whole YAML
document by passing its `workflow` key to `loadConfig`. Both are optional:
`getConfig` falls back to the built-in defaults until something is loaded.

```ts
import { getConfig, loadConfig, loadYamlConfig, resetConfig } from "@etiquetar/etiquetar";

loadConfig({ label: { minor: "enhancement" } });
loadYamlConfig(yamlSource); // reads `workflow` from the document
getConfig().label.major; // "breaking"
resetConfig(); // reads use the built-in defaults again
```

Treat a loaded configuration as read-only.

## Version calculation

`calculateVersion(platform, version, semverConfig)` reads the labels, resolves
the single allowed change and returns the new version. With no change and
`allow_no_version_change: false` it throws; with `true` it returns `version`
unchanged. `policies.sources` is evaluated in order and the first source that
yields labels wins.

A platform implements `Platform` by providing `getPrLabels()` and
`getClosingIssueLabels()`. `GithubPlatform` is the GitHub implementation: it
filters raw labels case-insensitively through `matchConfigLabel` and tags each
match with its origin.

```ts
import { parseConfig } from "@etiquetar/etiquetar-semver";
import {
    calculateVersion,
    GithubPlatform,
    loadYamlConfig,
    readSemverConfig,
} from "@etiquetar/etiquetar";

loadYamlConfig(workflowYaml);
const semverConfig = readSemverConfig("docs/etiquetar-semver.yml");
const platform = new GithubPlatform(octokit, owner, repo, pullNumber);

const next = await calculateVersion(platform, currentVersion, semverConfig);
```

Bumps delegate to `etiquetar-semver`'s `nextVersion({ bump })`; releases use
`nextVersion({ format })`, so `{code}` sequences and named formats come from the
semver config without any string interpolation here.

## CLI

The published `etiquetar` binary is a GitHub Action entry point. Required
inputs: `version`, `token`, `config` (the `docs/etiquetar.yml` path) and
`semver-config` (the semver config file). It sets the `version` output to the
calculated version and fails the action on error.

## Installation

Not published yet. Once released:

```sh
npm install @etiquetar/etiquetar
```

`etiquetar-semver` is a dependency and is used under the hood; it does not need
to be installed separately. Node.js 22 or newer is required.

## Development

```sh
npm ci
npm run dev          # watch build
npm run build
npm run typecheck
npm test
npm run format
npm run lint
npm run publint
```

Behavior belongs in `src/functions/`, schemas and types in `src/types/`, with
each test next to the module it covers. Within a scope, `index.ts` defines the
assembled object and its general type and the sibling files define its parts.
Public behavior is re-exported from `src/index.ts`.

## Workflows

- `quality.yml` runs formatting, linting, typechecking, tests, the build and
  package validation on every pull request. Formatting fixes are committed to
  the same PR branch.
- `publish.yml` publishes to npm after a PR is merged into `main`, using npm
  trusted publishing (OIDC). It skips versions already on npm and creates the
  matching GitHub release.

Releases follow the impact of the changes: a `breaking` change means a major
bump, `feature` a minor one and `fix` a patch one.

## License

[MIT](LICENSE)
