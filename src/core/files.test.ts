import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig, parseConfigDocument } from "../config.js";
import { doctor } from "./doctor.js";
import {
    applyVersionPatterns,
    planSummary,
    prCommentBody,
    validateVersionPatterns,
    writeOutputs,
} from "./files.js";
import type { ReleasePlan } from "./plan.js";

const plan: ReleasePlan = {
    current: "1.2.3",
    version: "1.3.0",
    tag: "v1.3.0",
    change: { bump: "minor" },
    sources: ["pr"],
    labels: ["feature"],
    released: true,
    notes: "## Add feature (#42)",
};

let dir: string;

beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "etiquetar-core-"));
});

afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
});

function filesConfig(body: string) {
    const indented = body
        .trim()
        .split("\n")
        .map((line) => `    ${line}`)
        .join("\n");
    return parseConfigDocument(`workflow:\n${indented}\n`).workflow.files;
}

describe("applyVersionPatterns with the repository config", () => {
    it("bumps package.json and both package-lock.json version fields and nothing else", () => {
        const config = loadConfig(".github/etiquetar.yml");
        const patterns = config.workflow.files.version_patterns.map((pattern) => ({
            ...pattern,
            path: join(dir, pattern.path),
        }));
        for (const file of ["package.json", "package-lock.json"]) {
            writeFileSync(join(dir, file), readFileSync(file, "utf8"));
        }

        const changed = applyVersionPatterns(
            { ...config.workflow.files, version_patterns: patterns },
            "9.9.9",
        );

        const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
        const originalPkg = JSON.parse(readFileSync("package.json", "utf8"));
        expect(pkg).toEqual({ ...originalPkg, version: "9.9.9" });

        const lock = JSON.parse(readFileSync(join(dir, "package-lock.json"), "utf8"));
        const originalLock = JSON.parse(readFileSync("package-lock.json", "utf8"));
        originalLock.version = "9.9.9";
        originalLock.packages[""].version = "9.9.9";
        expect(lock).toEqual(originalLock);
        expect(changed).toEqual(["package.json", "package-lock.json"].map((p) => join(dir, p)));
    });
});

describe("applyVersionPatterns", () => {
    it("replaces only the first literal match when replace_all is false", () => {
        const path = join(dir, "package.json");
        writeFileSync(path, '{"version": "1.0.0", "other": "1.0.0"}\n');
        const files = filesConfig(`
label: { major: breaking, minor: feature, patch: fix }
release: { release_at: null }
policies: { sources: [pr] }
files:
    version_patterns:
        - path: ${path}
          mode: literal
          pattern: "1.0.0"
          replacement: "{version}"
          replace_all: false
          max_matches: 1
`);
        expect(applyVersionPatterns(files, "1.3.0")).toEqual([path]);
        expect(readFileSync(path, "utf8")).toBe('{"version": "1.3.0", "other": "1.0.0"}\n');
    });

    it("defaults literal replacement to the planned version when omitted", () => {
        const path = join(dir, "package.json");
        writeFileSync(path, "1.0.0\n");
        const files = filesConfig(`
label: { major: breaking, minor: feature, patch: fix }
release: { release_at: null }
policies: { sources: [pr] }
files:
    version_patterns:
        - path: ${path}
          mode: literal
          pattern: "1.0.0"
`);
        expect(applyVersionPatterns(files, "1.3.0")).toEqual([path]);
        expect(readFileSync(path, "utf8")).toBe("1.3.0\n");
    });

    it("leaves earlier files unchanged when a later pattern fails", () => {
        const first = join(dir, "first.txt");
        const second = join(dir, "second.txt");
        writeFileSync(first, "1.0.0\n");
        writeFileSync(second, "1.0.0 1.0.0\n");
        const files = filesConfig(`
label: { major: breaking, minor: feature, patch: fix }
release: { release_at: null }
policies: { sources: [pr] }
files:
    version_patterns:
        - path: ${first}
          mode: literal
          pattern: "1.0.0"
        - path: ${second}
          mode: literal
          pattern: "1.0.0"
          replace_all: true
          max_matches: 1
`);
        expect(() => applyVersionPatterns(files, "1.3.0")).toThrow(/matched 2 times/);
        expect(readFileSync(first, "utf8")).toBe("1.0.0\n");
        expect(readFileSync(second, "utf8")).toBe("1.0.0 1.0.0\n");
    });

    it("throws when a pattern matches zero times by default", () => {
        const path = join(dir, "package.json");
        writeFileSync(path, '{"version": "1.0.0"}\n');
        const files = filesConfig(`
label: { major: breaking, minor: feature, patch: fix }
release: { release_at: null }
policies: { sources: [pr] }
files:
    version_patterns:
        - path: ${path}
          mode: literal
          pattern: "9.9.9"
`);
        expect(() => applyVersionPatterns(files, "1.3.0")).toThrow(
            `pattern for '${path}' matched 0 times (min 1)`,
        );
        expect(readFileSync(path, "utf8")).toBe('{"version": "1.0.0"}\n');
    });

    it("allows a zero-match no-op when min_matches is 0", () => {
        const path = join(dir, "package.json");
        writeFileSync(path, '{"version": "1.0.0"}\n');
        const files = filesConfig(`
label: { major: breaking, minor: feature, patch: fix }
release: { release_at: null }
policies: { sources: [pr] }
files:
    version_patterns:
        - path: ${path}
          mode: literal
          pattern: "9.9.9"
          min_matches: 0
`);
        expect(applyVersionPatterns(files, "1.3.0")).toEqual([]);
        expect(readFileSync(path, "utf8")).toBe('{"version": "1.0.0"}\n');
    });

    it("dedupes the g flag and escapes version metacharacters in regexp expansion", () => {
        const path = join(dir, "package.json");
        writeFileSync(path, "version: 1.0.0+build\n");
        const files = filesConfig(`
label: { major: breaking, minor: feature, patch: fix }
release: { release_at: null }
policies: { sources: [pr] }
files:
    version_patterns:
        - path: ${path}
          mode: regexp
          pattern: "1\\\\.0\\\\.0\\\\+build"
          replacement: "{version}"
          flags: g
          replace_all: true
          max_matches: 2
`);
        expect(applyVersionPatterns(files, "2.0.0+rc.1")).toEqual([path]);
        expect(readFileSync(path, "utf8")).toBe("version: 2.0.0+rc.1\n");
    });

    it("chains edits across equivalent path spellings and reports the file once", () => {
        const path = join(dir, "package.json");
        mkdirSync(join(dir, "sub"), { recursive: true });
        writeFileSync(path, '{"version": "1.0.0", "other": "1.0.0", "third": "1.0.0"}\n');
        const files = filesConfig(`
label: { major: breaking, minor: feature, patch: fix }
release: { release_at: null }
policies: { sources: [pr] }
files:
    version_patterns:
        - path: ${path}
          mode: literal
          pattern: "1.0.0"
          replacement: "{version}"
        - path: ${dir}/./package.json
          mode: literal
          pattern: "1.0.0"
          replacement: "2.0.0"
        - path: ${dir}/sub/../package.json
          mode: literal
          pattern: "1.0.0"
          replacement: "3.0.0"
`);
        expect(applyVersionPatterns(files, "1.3.0")).toEqual([path]);
        expect(readFileSync(path, "utf8")).toBe(
            '{"version": "1.3.0", "other": "2.0.0", "third": "3.0.0"}\n',
        );
    });

    it("does not write or report a file whose patterns cancel out", () => {
        const path = join(dir, "package.json");
        writeFileSync(path, '{"version": "1.0.0"}\n');
        const files = filesConfig(`
label: { major: breaking, minor: feature, patch: fix }
release: { release_at: null }
policies: { sources: [pr] }
files:
    version_patterns:
        - path: ${path}
          mode: literal
          pattern: "1.0.0"
          replacement: "{version}"
        - path: ${dir}/./package.json
          mode: literal
          pattern: "{version}"
          replacement: "1.0.0"
`);
        expect(applyVersionPatterns(files, "1.3.0")).toEqual([]);
        expect(readFileSync(path, "utf8")).toBe('{"version": "1.0.0"}\n');
    });

    it("rejects a version pattern that aliases a managed output", () => {
        const alias = join(dir, "docs", "..", "CHANGELOG.md");
        const files = filesConfig(`
label: { major: breaking, minor: feature, patch: fix }
release: { release_at: null }
policies: { sources: [pr] }
files:
    changelog_file: ${join(dir, "CHANGELOG.md")}
    version_patterns:
        - path: ${alias}
          mode: literal
          pattern: "1.0.0"
`);
        expect(() => applyVersionPatterns(files, "1.3.0")).toThrow(
            `version_patterns path '${alias}' overlaps a managed output`,
        );
    });
});

describe("validateVersionPatterns", () => {
    it("detects relative aliases of a managed output", () => {
        const files = filesConfig(`
label: { major: breaking, minor: feature, patch: fix }
release: { release_at: null }
policies: { sources: [pr] }
files:
    changelog_file: ./CHANGELOG.md
    version_patterns:
        - path: docs/../CHANGELOG.md
          mode: literal
          pattern: "1.0.0"
`);
        expect(validateVersionPatterns(files)).toContain(
            "version_patterns path 'docs/../CHANGELOG.md' overlaps a managed output",
        );
    });

    it("reports duplicate managed outputs after resolution", () => {
        const files = filesConfig(`
label: { major: breaking, minor: feature, patch: fix }
release: { release_at: null }
policies: { sources: [pr] }
files:
    decision_trace_file: ./trace.json
    changelog_file: docs/../trace.json
`);
        expect(validateVersionPatterns(files)).toEqual(["managed outputs must be distinct"]);
    });
});

describe("writeOutputs", () => {
    it("is idempotent for the same version heading and shares planSummary", () => {
        const changelog = join(dir, "CHANGELOG.md");
        const trace = join(dir, "trace.json");
        const files = {
            ...filesConfig(`
label: { major: breaking, minor: feature, patch: fix }
release: { release_at: null }
policies: { sources: [pr] }
files: {}
`),
            changelog_file: changelog,
            decision_trace_file: trace,
            release_notes_file: null,
        };
        expect(writeOutputs(files, plan)).toEqual([trace, changelog]);
        const first = readFileSync(changelog, "utf8");
        expect(first).toContain("## 1.3.0\n\n- Add feature (#42)");
        expect(writeOutputs(files, plan)).toEqual([trace, changelog]);
        expect(readFileSync(changelog, "utf8")).toBe(first);
        expect(JSON.parse(readFileSync(trace, "utf8"))).toEqual(planSummary(plan));
    });

    it("handles a BOM and CRLF changelog heading without duplicating on re-write", () => {
        const changelog = join(dir, "CHANGELOG.md");
        writeFileSync(changelog, "\uFEFF# Changelog\r\n\r\n## 1.2.3\r\n\r\nOld notes\r\n", "utf8");
        const files = {
            ...filesConfig(`
label: { major: breaking, minor: feature, patch: fix }
release: { release_at: null }
policies: { sources: [pr] }
files: {}
`),
            changelog_file: changelog,
            decision_trace_file: null,
            release_notes_file: null,
        };
        writeOutputs(files, plan);
        const first = readFileSync(changelog, "utf8");
        expect(first.startsWith("\uFEFF# Changelog\r\n")).toBe(true);
        expect(first).toContain("## 1.3.0\r\n\r\n- Add feature (#42)\r\n");
        expect(first.split("## 1.3.0")).toHaveLength(2);
        writeOutputs(files, plan);
        expect(readFileSync(changelog, "utf8")).toBe(first);
    });

    it("inserts the entry after a `# Changelog` heading without a trailing newline", () => {
        const changelog = join(dir, "CHANGELOG.md");
        writeFileSync(changelog, "# Changelog", "utf8");
        const files = {
            ...filesConfig(`
label: { major: breaking, minor: feature, patch: fix }
release: { release_at: null }
policies: { sources: [pr] }
files: {}
`),
            changelog_file: changelog,
            decision_trace_file: null,
            release_notes_file: null,
        };
        writeOutputs(files, plan);
        const first = readFileSync(changelog, "utf8");
        expect(first).toBe("# Changelog\n\n## 1.3.0\n\n- Add feature (#42)\n");
        expect(first.indexOf("# Changelog")).toBeLessThan(first.indexOf("## 1.3.0"));
        writeOutputs(files, plan);
        expect(readFileSync(changelog, "utf8")).toBe(first);
    });

    it("separates a new entry from the previous one with exactly one blank line", () => {
        const changelog = join(dir, "CHANGELOG.md");
        writeFileSync(changelog, "# Changelog\n\n## 1.2.3\n\nOld notes\n", "utf8");
        const files = {
            ...filesConfig(`
label: { major: breaking, minor: feature, patch: fix }
release: { release_at: null }
policies: { sources: [pr] }
files: {}
`),
            changelog_file: changelog,
            decision_trace_file: null,
            release_notes_file: null,
        };
        writeOutputs(files, plan);
        expect(readFileSync(changelog, "utf8")).toBe(
            "# Changelog\n\n## 1.3.0\n\n- Add feature (#42)\n\n## 1.2.3\n\nOld notes\n",
        );
    });

    it("links the version heading to the release and lists dist assets in the footer", () => {
        const changelog = join(dir, "CHANGELOG.md");
        writeFileSync(changelog, "# Changelog\n", "utf8");
        const files = {
            ...filesConfig(`
label: { major: breaking, minor: feature, patch: fix }
release: { release_at: null }
policies: { sources: [pr] }
files: {}
`),
            changelog_file: changelog,
            decision_trace_file: null,
            release_notes_file: null,
        };
        const context = {
            releaseUrl: "https://github.com/etiquetar/etiquetar/releases/tag/v1.3.0",
            assets: ["dist-1.3.0-dist.tar.gz"],
        };
        writeOutputs(files, plan, context);
        const expected =
            "# Changelog\n\n## [1.3.0](https://github.com/etiquetar/etiquetar/releases/tag/v1.3.0)\n\n" +
            "- Add feature (#42)\n\n- Release: [1.3.0](https://github.com/etiquetar/etiquetar/releases/tag/v1.3.0)\n" +
            "- Dist: dist-1.3.0-dist.tar.gz\n";
        expect(readFileSync(changelog, "utf8")).toBe(expected);
        writeOutputs(files, plan, context);
        expect(readFileSync(changelog, "utf8")).toBe(expected);
    });

    it("renders configured changelog title and commit entry templates", () => {
        const changelog = join(dir, "CHANGELOG.md");
        writeFileSync(changelog, "# Changelog\n", "utf8");
        const files = {
            ...filesConfig(`
label: { major: breaking, minor: feature, patch: fix }
release: { release_at: null }
policies: { sources: [pr] }
files: {}
`),
            changelog_file: changelog,
            decision_trace_file: null,
            release_notes_file: null,
            changelog_title_template: "## ({version})[{release_url}]",
            changelog_entry_template: "[{commit_title}]({commit_url})\n{commit_msg}",
        };
        writeOutputs(files, plan, {
            releaseUrl: "https://github.com/etiquetar/etiquetar/releases/tag/v1.3.0",
            assets: ["dist-1.3.0-dist.tar.gz"],
            entries: [
                {
                    commitTitle: "feat: add check (#42)",
                    commitUrl: "https://github.com/etiquetar/etiquetar/pull/42",
                    commitMsg: "Body of the commit",
                    prNumber: 42,
                },
            ],
        });
        expect(readFileSync(changelog, "utf8")).toBe(
            "# Changelog\n\n" +
                "## (1.3.0)[https://github.com/etiquetar/etiquetar/releases/tag/v1.3.0]\n\n" +
                "[feat: add check (#42)](https://github.com/etiquetar/etiquetar/pull/42)\n" +
                "Body of the commit\n\n" +
                "- Release: [1.3.0](https://github.com/etiquetar/etiquetar/releases/tag/v1.3.0)\n" +
                "- Dist: dist-1.3.0-dist.tar.gz\n",
        );
    });

    it("drops template lines whose placeholders have no value", () => {
        const changelog = join(dir, "CHANGELOG.md");
        writeFileSync(changelog, "# Changelog\n", "utf8");
        const files = {
            ...filesConfig(`
label: { major: breaking, minor: feature, patch: fix }
release: { release_at: null }
policies: { sources: [pr] }
files: {}
`),
            changelog_file: changelog,
            decision_trace_file: null,
            release_notes_file: null,
            changelog_entry_template: "- [{commit_title}]({commit_url})\n{commit_msg}",
        };
        writeOutputs(files, plan, {
            entries: [{ commitTitle: "feat: add check (#42)", commitUrl: "https://x/pr/42" }],
        });
        expect(readFileSync(changelog, "utf8")).toBe(
            "# Changelog\n\n## 1.3.0\n\n- [feat: add check (#42)](https://x/pr/42)\n",
        );
    });

    it("includes the commit body indented under the default entry template", () => {
        const changelog = join(dir, "CHANGELOG.md");
        writeFileSync(changelog, "# Changelog\n", "utf8");
        const files = {
            ...filesConfig(`
label: { major: breaking, minor: feature, patch: fix }
release: { release_at: null }
policies: { sources: [pr] }
files: {}
`),
            changelog_file: changelog,
            decision_trace_file: null,
            release_notes_file: null,
        };
        writeOutputs(files, plan, {
            entries: [
                {
                    commitTitle: "feat: add check (#42)",
                    commitUrl: "https://x/commit/aaa",
                    commitMsg: "First line\nSecond line",
                },
            ],
        });
        expect(readFileSync(changelog, "utf8")).toBe(
            "# Changelog\n\n## 1.3.0\n\n" +
                "- [feat: add check (#42)](https://x/commit/aaa)\n" +
                "    First line\n    Second line\n",
        );
    });

    it("does not re-expand placeholders inside a commit body", () => {
        const changelog = join(dir, "CHANGELOG.md");
        writeFileSync(changelog, "# Changelog\n", "utf8");
        const files = {
            ...filesConfig(`
label: { major: breaking, minor: feature, patch: fix }
release: { release_at: null }
policies: { sources: [pr] }
files: {}
`),
            changelog_file: changelog,
            decision_trace_file: null,
            release_notes_file: null,
        };
        writeOutputs(files, plan, {
            entries: [
                {
                    commitTitle: "feat: add check (#42)",
                    commitUrl: "https://x/commit/aaa",
                    commitMsg: "Keep literal `{commit_title}` here\nSecond line",
                },
            ],
        });
        expect(readFileSync(changelog, "utf8")).toContain("    Keep literal `{commit_title}` here");
    });

    it("omits the commit body line when the commit has no message body", () => {
        const changelog = join(dir, "CHANGELOG.md");
        writeFileSync(changelog, "# Changelog\n", "utf8");
        const files = {
            ...filesConfig(`
label: { major: breaking, minor: feature, patch: fix }
release: { release_at: null }
policies: { sources: [pr] }
files: {}
`),
            changelog_file: changelog,
            decision_trace_file: null,
            release_notes_file: null,
        };
        writeOutputs(files, plan, {
            entries: [{ commitTitle: "feat: add check (#42)", commitUrl: "https://x/commit/aaa" }],
        });
        expect(readFileSync(changelog, "utf8")).toBe(
            "# Changelog\n\n## 1.3.0\n\n- [feat: add check (#42)](https://x/commit/aaa)\n",
        );
    });

    it("does not duplicate an existing CRLF entry in a BOM changelog", () => {
        const changelog = join(dir, "CHANGELOG.md");
        const content = "\uFEFF# Changelog\r\n\r\n## 1.3.0\r\n\r\n## Add feature (#42)\r\n";
        writeFileSync(changelog, content, "utf8");
        const files = {
            ...filesConfig(`
label: { major: breaking, minor: feature, patch: fix }
release: { release_at: null }
policies: { sources: [pr] }
files: {}
`),
            changelog_file: changelog,
            decision_trace_file: null,
            release_notes_file: null,
        };
        writeOutputs(files, plan);
        expect(readFileSync(changelog, "utf8")).toBe(content);
    });

    it("reports non-ENOENT changelog read errors with path context", () => {
        const changelog = join(dir, "changelog-dir");
        mkdirSync(changelog);
        const files = {
            ...filesConfig(`
label: { major: breaking, minor: feature, patch: fix }
release: { release_at: null }
policies: { sources: [pr] }
files: {}
`),
            changelog_file: changelog,
            decision_trace_file: null,
            release_notes_file: null,
        };
        expect(() => writeOutputs(files, plan)).toThrow(`failed to read changelog '${changelog}'`);
    });
});

describe("doctor", () => {
    it("reuses version pattern validation and reports skip-label collisions", () => {
        const path = join(dir, "package.json");
        writeFileSync(path, "{}");
        const config = parseConfigDocument(`
workflow:
    label: { major: breaking, minor: feature, patch: fix }
    release: { release_at: patch, labels: {} }
    policies: { sources: [pr], skip_version_label: breaking, tag_prefix: "v 1" }
    files:
        decision_trace_file: ${path}
        version_patterns:
            - path: ${path}
              mode: literal
              pattern: "1.0.0"
    dist: { dir: dist }
    publish: { create_tag: true, create_release: true }
version: {}
`);
        const messages = doctor(config).map((d) => d.message);
        expect(messages).toContain(`version_patterns path '${path}' overlaps a managed output`);
        expect(messages).toContain(
            "skip_version_label 'breaking' collides with an impact or release label",
        );
        expect(messages).toContain("tag_prefix 'v 1' contains whitespace");
        expect(messages).toContain("dist.dir without dist.command may pack a stale directory");
    });
});

describe("prCommentBody", () => {
    it("places the preview lines after the impact labels", () => {
        const body = prCommentBody("<!-- marker -->", workflowWithSources("pr_labels"), [
            "Preview (not a promise): would release `v1.3.0`.",
        ]);
        expect(body).toContain("Impact labels:");
        expect(body.indexOf("Preview (not a promise)")).toBeGreaterThan(
            body.indexOf("Impact labels:"),
        );
        expect(body.indexOf("Preview (not a promise)")).toBeLessThan(body.indexOf("- [ ]"));
    });

    function workflowWithSources(sources: string, skipLabel?: string) {
        const skip = skipLabel ? `, skip_version_label: ${skipLabel}` : "";
        return parseConfigDocument(`
workflow:
    label: { major: breaking, minor: feature, patch: fix }
    release: { release_at: patch, labels: {} }
    policies: { sources: [${sources}]${skip} }
`).workflow;
    }

    it("lists one checklist bullet per configured source, in order", () => {
        const body = prCommentBody(
            "<!-- marker -->",
            workflowWithSources("pr_title, pr_labels, issues_labels"),
        );
        expect(body.split("\n")[0]).toBe("<!-- marker -->");
        expect(body).toContain("- [ ] PR title matches a `pr_title` pattern");
        expect(body).toContain(
            "- [ ] Impact or release label on the PR itself (`pr_labels`): " +
                "`breaking` (major), `feature` (minor), `fix` (patch)",
        );
        expect(body).toContain(
            "- [ ] Impact or release label on a referenced issue closed by this PR (`issues_labels`)",
        );
        expect(body.indexOf("- [ ] PR title")).toBeLessThan(body.indexOf("(`pr_labels`)"));
        expect(body.indexOf("(`pr_labels`)")).toBeLessThan(body.indexOf("(`issues_labels`)"));
        expect(body).not.toMatch(/\d+\.\d+\.\d+/);
    });

    it("only lists bullets for the configured sources", () => {
        const titleOnly = prCommentBody("<!-- marker -->", workflowWithSources("pr_title"));
        expect(titleOnly).toContain("PR title matches a `pr_title` pattern");
        expect(titleOnly).not.toContain("`pr_labels`");
        expect(titleOnly).not.toContain("`issues_labels`");

        const issuesOnly = prCommentBody("<!-- marker -->", workflowWithSources("issues_labels"));
        expect(issuesOnly).toContain("(`issues_labels`)");
        expect(issuesOnly).not.toContain("PR title matches");
        expect(issuesOnly).not.toContain("`pr_labels`");
    });

    it("mentions the authorized skip label and who may apply it", () => {
        const body = prCommentBody("<!-- marker -->", workflowWithSources("pr_labels"));
        expect(body).toContain(
            "- [ ] Authorized skip: the `skip-version` label on the PR, " +
                "applied by an owner or maintainer",
        );

        const custom = prCommentBody(
            "<!-- marker -->",
            workflowWithSources("pr_labels", "no-bump"),
        );
        expect(custom).toContain("Authorized skip: the `no-bump` label");
        expect(custom).not.toContain("`skip-version`");
    });
});
