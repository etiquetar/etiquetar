import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { expandPrTitlePattern, parseConfigDocument, type Source } from "./config.js";

const baseWorkflow = `    label: { major: breaking, minor: feature, patch: fix }
    release: { release_at: null }
    policies: { sources: [pr] }
`;

function parseFiles(body: string) {
    const indented = body
        .trim()
        .split("\n")
        .map((line) => `        ${line}`)
        .join("\n");
    return parseConfigDocument(`workflow:\n${baseWorkflow}    files:\n${indented}\n`);
}

function parsePublish(body: string) {
    const indented = body
        .trim()
        .split("\n")
        .map((line) => `        ${line}`)
        .join("\n");
    return parseConfigDocument(`workflow:\n${baseWorkflow}    publish:\n${indented}\n`);
}

function parseSources(sources: string) {
    return parseConfigDocument(`
workflow:
    label: { major: breaking, minor: feature, patch: fix }
    release: { release_at: null }
    policies: { sources: ${sources} }
`);
}

function parseTagPrefix(tagPrefix: string) {
    return parseConfigDocument(`
workflow:
    label: { major: breaking, minor: feature, patch: fix }
    release: { release_at: null }
    policies: { sources: [pr], tag_prefix: ${tagPrefix} }
`);
}

function parsePrTitle(body: string) {
    const indented = body
        .trim()
        .split("\n")
        .map((line) => `        ${line}`)
        .join("\n");
    return parseConfigDocument(`workflow:\n${baseWorkflow}    pr_title:\n${indented}\n`);
}

describe("versionPattern validation", () => {
    it("rejects mode: regexp without replacement on path ['replacement']", () => {
        const source = `
version_patterns:
    - path: package.json
      mode: regexp
      pattern: '"version": "[^"]+"'
`;
        expect(() => parseFiles(source)).toThrowError(
            /replacement is required when mode is regexp/,
        );

        let thrown: unknown;
        try {
            parseFiles(source);
        } catch (error) {
            thrown = error;
        }
        const issues = (thrown as { issues?: Array<{ path: (string | number)[] }> })?.issues;
        expect(
            issues?.some(
                (issue) => issue.path.join(".") === "workflow.files.version_patterns.0.replacement",
            ),
        ).toBe(true);
    });

    it("accepts mode: regexp with replacement", () => {
        const config = parseFiles(`
version_patterns:
    - path: package.json
      mode: regexp
      pattern: '"version": "[^"]+"'
      replacement: '"version": "{version}"'
`);
        expect(config.workflow.files.version_patterns[0].replacement).toBe(
            '"version": "{version}"',
        );
    });

    it("accepts mode: literal without replacement", () => {
        const config = parseFiles(`
version_patterns:
    - path: VERSION
      mode: literal
      pattern: "1.0.0"
`);
        expect(config.workflow.files.version_patterns[0].replacement).toBeUndefined();
    });

    it("rejects nested quantifiers such as (a+){2,}", () => {
        expect(() =>
            parseFiles(`
version_patterns:
    - path: VERSION
      mode: regexp
      pattern: "(a+){2,}"
      replacement: "{version}"
`),
        ).toThrowError(/nested quantifiers are not allowed/);
    });

    it("accepts a quantified group with a safe optional outer quantifier", () => {
        for (const pattern of ["(a+)?", "(a+){0,1}", "(a+){1}", "(a+){0,1}?"]) {
            const config = parseFiles(`
version_patterns:
    - path: VERSION
      mode: regexp
      pattern: "${pattern}"
      replacement: "{version}"
`);
            expect(config.workflow.files.version_patterns[0].pattern).toBe(pattern);
        }
    });

    it("still rejects dangerous repeated quantified groups", () => {
        for (const pattern of ["(a+)+", "(a+)*", "(a+){2,}", "(a+){2}"]) {
            expect(() =>
                parseFiles(`
version_patterns:
    - path: VERSION
      mode: regexp
      pattern: "${pattern}"
      replacement: "{version}"
`),
            ).toThrowError(/nested quantifiers are not allowed/);
        }
    });

    it("defaults min_matches to 1", () => {
        const config = parseFiles(`
version_patterns:
    - path: VERSION
      mode: literal
      pattern: "1.0.0"
`);
        expect(config.workflow.files.version_patterns[0].min_matches).toBe(1);
        expect(config.workflow.files.version_patterns[0].max_matches).toBe(1);
    });

    it("accepts min_matches 0 and values up to max_matches", () => {
        const zero = parseFiles(`
version_patterns:
    - path: VERSION
      mode: literal
      pattern: "1.0.0"
      min_matches: 0
`);
        expect(zero.workflow.files.version_patterns[0].min_matches).toBe(0);

        const ranged = parseFiles(`
version_patterns:
    - path: VERSION
      mode: literal
      pattern: "1.0.0"
      min_matches: 2
      max_matches: 3
`);
        expect(ranged.workflow.files.version_patterns[0].min_matches).toBe(2);
        expect(ranged.workflow.files.version_patterns[0].max_matches).toBe(3);
    });

    it("rejects min_matches greater than max_matches on path ['min_matches']", () => {
        const source = `
version_patterns:
    - path: VERSION
      mode: literal
      pattern: "1.0.0"
      min_matches: 2
`;
        expect(() => parseFiles(source)).toThrowError(
            /min_matches \(2\) must not exceed max_matches \(1\)/,
        );

        let thrown: unknown;
        try {
            parseFiles(source);
        } catch (error) {
            thrown = error;
        }
        const issues = (thrown as { issues?: Array<{ path: (string | number)[] }> })?.issues;
        expect(
            issues?.some(
                (issue) => issue.path.join(".") === "workflow.files.version_patterns.0.min_matches",
            ),
        ).toBe(true);
    });

    it("rejects min_matches outside 0..100 or non-integer", () => {
        for (const value of ["-1", "101", "1.5"]) {
            expect(() =>
                parseFiles(`
version_patterns:
    - path: VERSION
      mode: literal
      pattern: "1.0.0"
      min_matches: ${value}
`),
            ).toThrowError();
        }
    });

    it("reports invalid regexp flags distinctly from an invalid regexp", () => {
        const source = `
version_patterns:
    - path: package.json
      mode: regexp
      pattern: "a"
      replacement: "{version}"
      flags: "x"
`;
        expect(() => parseFiles(source)).toThrowError(
            /invalid regexp flags 'x' in 'package\.json'/,
        );

        let thrown: unknown;
        try {
            parseFiles(source);
        } catch (error) {
            thrown = error;
        }
        const issues = (
            thrown as { issues?: Array<{ path: (string | number)[]; message: string }> }
        )?.issues;
        expect(
            issues?.some(
                (issue) => issue.path.join(".") === "workflow.files.version_patterns.0.flags",
            ),
        ).toBe(true);
        expect(issues?.map((issue) => issue.message)).not.toContain(
            "invalid regexp in 'package.json'",
        );
    });

    it("reports duplicate regexp flags as invalid flags", () => {
        expect(() =>
            parseFiles(`
version_patterns:
    - path: package.json
      mode: regexp
      pattern: "a"
      replacement: "{version}"
      flags: "ii"
`),
        ).toThrowError(/invalid regexp flags 'ii' in 'package\.json'/);
    });

    it("reports an uncompilable pattern as invalid regexp when flags are valid", () => {
        const source = `
version_patterns:
    - path: package.json
      mode: regexp
      pattern: "("
      replacement: "{version}"
      flags: "i"
`;
        expect(() => parseFiles(source)).toThrowError(/invalid regexp in 'package\.json'/);

        let thrown: unknown;
        try {
            parseFiles(source);
        } catch (error) {
            thrown = error;
        }
        const issues = (thrown as { issues?: Array<{ message: string }> })?.issues;
        expect(issues?.some((issue) => issue.message.startsWith("invalid regexp flags"))).toBe(
            false,
        );
    });

    it("rejects non-empty flags in literal mode", () => {
        const source = `
version_patterns:
    - path: VERSION
      mode: literal
      pattern: "1.0.0"
      flags: "i"
`;
        expect(() => parseFiles(source)).toThrowError(/flags are only valid when mode is regexp/);

        let thrown: unknown;
        try {
            parseFiles(source);
        } catch (error) {
            thrown = error;
        }
        const issues = (thrown as { issues?: Array<{ path: (string | number)[] }> })?.issues;
        expect(
            issues?.some(
                (issue) => issue.path.join(".") === "workflow.files.version_patterns.0.flags",
            ),
        ).toBe(true);
    });

    it("accepts empty flags in literal mode and valid flags in regexp mode", () => {
        const literal = parseFiles(`
version_patterns:
    - path: VERSION
      mode: literal
      pattern: "1.0.0"
      flags: ""
`);
        expect(literal.workflow.files.version_patterns[0].flags).toBe("");

        const regexp = parseFiles(`
version_patterns:
    - path: package.json
      mode: regexp
      pattern: "a"
      replacement: "{version}"
      flags: "im"
`);
        expect(regexp.workflow.files.version_patterns[0].flags).toBe("im");
    });
});

describe("files.apply_changes", () => {
    it("parses false and defaults to true when omitted", () => {
        expect(parseFiles("apply_changes: false").workflow.files.apply_changes).toBe(false);
        expect(parseFiles("{}").workflow.files.apply_changes).toBe(true);
    });
});

describe("publish validation", () => {
    it("rejects create_release: true when create_tag: false", () => {
        expect(() =>
            parsePublish(`
create_tag: false
create_release: true
`),
        ).toThrowError(/create_release requires create_tag: true/);

        let thrown: unknown;
        try {
            parsePublish(`
create_tag: false
create_release: true
`);
        } catch (error) {
            thrown = error;
        }
        const issues = (thrown as { issues?: Array<{ path: (string | number)[] }> })?.issues;
        expect(
            issues?.some((issue) => issue.path.join(".") === "workflow.publish.create_release"),
        ).toBe(true);
    });

    it("accepts create_release: false when create_tag: false", () => {
        const config = parsePublish(`
create_tag: false
create_release: false
`);
        expect(config.workflow.publish.create_tag).toBe(false);
        expect(config.workflow.publish.create_release).toBe(false);
    });

    it("rejects an empty pr_comment_marker", () => {
        expect(() => parsePublish('pr_comment_marker: ""')).toThrowError();
    });

    it("rejects a pr_comment_marker containing only whitespace", () => {
        expect(() => parsePublish('pr_comment_marker: "   "')).toThrowError(
            /pr_comment_marker must not be only whitespace/,
        );
    });

    it("rejects a pr_comment_marker containing a newline", () => {
        expect(() => parsePublish('pr_comment_marker: "first\\nsecond"')).toThrowError(
            /pr_comment_marker must not contain a newline/,
        );
        expect(() => parsePublish('pr_comment_marker: "first\\rsecond"')).toThrowError(
            /pr_comment_marker must not contain a newline/,
        );
    });

    it("accepts a single-line pr_comment_marker", () => {
        const config = parsePublish('pr_comment_marker: "<!-- custom -->"');
        expect(config.workflow.publish.pr_comment_marker).toBe("<!-- custom -->");
    });
});

describe("policies.sources", () => {
    it("normalizes legacy aliases pr/issues to canonical names", () => {
        expect(parseSources("[pr, issues]").workflow.policies.sources).toEqual([
            "pr_labels",
            "issues_labels",
        ]);
    });

    it("accepts canonical pr_title/pr_labels/issues_labels unchanged", () => {
        const sources: Source[] = parseSources("[pr_title, pr_labels, issues_labels]").workflow
            .policies.sources;
        expect(sources).toEqual(["pr_title", "pr_labels", "issues_labels"]);
    });

    it("rejects unknown sources", () => {
        expect(() => parseSources("[unknown]")).toThrowError();
    });

    it("rejects duplicate sources after alias normalization (pr + pr_labels)", () => {
        expect(() => parseSources("[pr, pr_labels]")).toThrowError(/duplicate source 'pr_labels'/);

        let thrown: unknown;
        try {
            parseSources("[pr, pr_labels]");
        } catch (error) {
            thrown = error;
        }
        const issues = (thrown as { issues?: Array<{ path: (string | number)[] }> })?.issues;
        expect(
            issues?.some((issue) => issue.path.join(".") === "workflow.policies.sources.1"),
        ).toBe(true);
    });

    it("rejects duplicate sources after alias normalization (issues + issues_labels)", () => {
        expect(() => parseSources("[issues, issues_labels]")).toThrowError(
            /duplicate source 'issues_labels'/,
        );
    });

    it("rejects exact duplicate sources", () => {
        expect(() => parseSources("[pr_labels, pr_labels]")).toThrowError(/duplicate source/);
    });

    it("rejects the removed pr-name source value", () => {
        const removed = ["pr", "name"].join("_");
        expect(() => parseSources(`[${removed}]`)).toThrowError();
        expect(() => parseSources(`[${removed}, pr_title]`)).toThrowError();
    });

    it("accepts distinct sources including aliases", () => {
        expect(parseSources("[pr_title, pr, issues]").workflow.policies.sources).toEqual([
            "pr_title",
            "pr_labels",
            "issues_labels",
        ]);
    });
});

describe("policies.tag_prefix", () => {
    it("defaults to v when omitted", () => {
        expect(parseSources("[pr]").workflow.policies.tag_prefix).toBe("v");
    });

    it("accepts a non-empty tag_prefix", () => {
        expect(parseTagPrefix('"rel-"').workflow.policies.tag_prefix).toBe("rel-");
    });

    it("rejects an empty tag_prefix", () => {
        expect(() => parseTagPrefix('""')).toThrowError();
    });
});

describe("pr_title", () => {
    it("defaults to empty arrays when omitted", () => {
        expect(parseSources("[pr]").workflow.pr_title).toEqual({
            major: [],
            minor: [],
            patch: [],
        });
    });

    it("defaults missing impacts to empty arrays", () => {
        expect(parsePrTitle("major: ['^breaking']").workflow.pr_title).toEqual({
            major: ["^breaking"],
            minor: [],
            patch: [],
        });
    });

    it("accepts valid regex patterns per impact via the canonical pr_title key", () => {
        const config = parsePrTitle(`
major: ["^feat!:", "^breaking"]
minor: ["^feat", "^feature"]
patch: ["^fix"]
`);
        expect(config.workflow.pr_title).toEqual({
            major: ["^feat!:", "^breaking"],
            minor: ["^feat", "^feature"],
            patch: ["^fix"],
        });
    });

    it("rejects the removed pr-name workflow key", () => {
        const removed = ["pr", "name"].join("_");
        expect(() =>
            parseConfigDocument(
                `workflow:\n${baseWorkflow}    ${removed}: { major: ["^breaking"] }\n`,
            ),
        ).toThrowError();
    });

    it("rejects the removed pr-name key alongside pr_title", () => {
        const removed = ["pr", "name"].join("_");
        expect(() =>
            parseConfigDocument(
                `workflow:\n${baseWorkflow}    ${removed}: { major: ["^a"] }\n    pr_title: { patch: ["^b"] }\n`,
            ),
        ).toThrowError();
    });

    it("rejects invalid regex patterns with a contextual issue path", () => {
        expect(() => parsePrTitle('major: ["("]')).toThrowError(/invalid pr_title regex/);

        let thrown: unknown;
        try {
            parsePrTitle('major: ["("]');
        } catch (error) {
            thrown = error;
        }
        const issues = (thrown as { issues?: Array<{ path: (string | number)[] }> })?.issues;
        expect(issues?.some((issue) => issue.path.join(".") === "workflow.pr_title.major.0")).toBe(
            true,
        );
    });

    it("rejects nested quantifiers such as (a+){2,}", () => {
        expect(() => parsePrTitle('patch: ["(a+){2,}"]')).toThrowError(
            /nested quantifiers are not allowed/,
        );
    });

    it("accepts a quantified group with a safe optional outer quantifier", () => {
        expect(parsePrTitle('patch: ["(a+)?"]').workflow.pr_title.patch).toEqual(["(a+)?"]);
        expect(parsePrTitle('patch: ["(a+){0,1}"]').workflow.pr_title.patch).toEqual(["(a+){0,1}"]);
        expect(parsePrTitle('patch: ["(a+){1}"]').workflow.pr_title.patch).toEqual(["(a+){1}"]);
    });
});

describe("pr_title plain prefixes", () => {
    it("expands plain prefixes into Conventional Commits regexes", () => {
        const config = parseConfigDocument(`
workflow:
    label: { major: breaking, minor: feature, patch: fix }
    release: { release_at: patch }
    policies: { sources: [pr_title] }
    pr_title:
        major: ["!", "breaking"]
        minor: ["feat"]
        patch: ["fix"]
version: {}
`);
        expect(config.workflow.pr_title.major).toEqual([
            "^(?:[a-z]+(?:\\([^)]*\\))?)?!:",
            "^breaking(?:\\([^)]*\\))?:",
        ]);
        expect(config.workflow.pr_title.minor).toEqual(["^feat(?:\\([^)]*\\))?:"]);
        expect(config.workflow.pr_title.patch).toEqual(["^fix(?:\\([^)]*\\))?:"]);
    });

    it("keeps regex strings unchanged", () => {
        const raw = "^feat(\\([^)]*\\))?:";
        expect(expandPrTitlePattern(raw)).toBe(raw);
    });
});

describe("docs/etiquetar.yml sample", () => {
    it("parses the documented sample", () => {
        const sample = readFileSync(new URL("../docs/etiquetar.yml", import.meta.url), "utf8");
        const config = parseConfigDocument(sample);
        expect(config.workflow.policies.sources).toEqual(["pr_labels"]);
        expect(config.workflow.pr_title).toEqual({ major: [], minor: [], patch: [] });
    });
});
