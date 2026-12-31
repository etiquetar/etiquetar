import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseConfigDocument, type Source } from "./config.js";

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

function parsePrTitle(body: string) {
    const indented = body
        .trim()
        .split("\n")
        .map((line) => `        ${line}`)
        .join("\n");
    return parseConfigDocument(`workflow:\n${baseWorkflow}    pr_title:\n${indented}\n`);
}

function parseLegacyPrName(body: string) {
    const indented = body
        .trim()
        .split("\n")
        .map((line) => `        ${line}`)
        .join("\n");
    return parseConfigDocument(`workflow:\n${baseWorkflow}    pr_name:\n${indented}\n`);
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
    it("normalizes legacy aliases pr_name/pr/issues to canonical names", () => {
        expect(parseSources("[pr_name, pr, issues]").workflow.policies.sources).toEqual([
            "pr_title",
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

    it("rejects duplicate sources after alias normalization (pr_name + pr_title)", () => {
        expect(() => parseSources("[pr_name, pr_title]")).toThrowError(
            /duplicate source 'pr_title'/,
        );

        let thrown: unknown;
        try {
            parseSources("[pr_name, pr_title]");
        } catch (error) {
            thrown = error;
        }
        const issues = (thrown as { issues?: Array<{ path: (string | number)[] }> })?.issues;
        expect(
            issues?.some((issue) => issue.path.join(".") === "workflow.policies.sources.1"),
        ).toBe(true);
    });

    it("accepts distinct sources including aliases", () => {
        expect(parseSources("[pr_title, pr, issues]").workflow.policies.sources).toEqual([
            "pr_title",
            "pr_labels",
            "issues_labels",
        ]);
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

    it("accepts the legacy workflow.pr_name key and normalizes it to pr_title", () => {
        const config = parseLegacyPrName(`
major: ["^breaking"]
patch: ["^fix"]
`);
        expect(config.workflow.pr_title).toEqual({
            major: ["^breaking"],
            minor: [],
            patch: ["^fix"],
        });
        expect("pr_name" in config.workflow).toBe(false);
    });

    it("rejects both workflow.pr_name and workflow.pr_title together", () => {
        expect(() =>
            parseConfigDocument(
                `workflow:\n${baseWorkflow}    pr_name: { major: ["^a"] }\n    pr_title: { patch: ["^b"] }\n`,
            ),
        ).toThrowError(/both 'workflow\.pr_name' and 'workflow\.pr_title'/);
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
        expect(
            issues?.some((issue) => issue.path.join(".") === "workflow.pr_title.major.0"),
        ).toBe(true);
    });

    it("rejects nested quantifiers such as (a+){2,}", () => {
        expect(() => parsePrTitle('patch: ["(a+){2,}"]')).toThrowError(
            /nested quantifiers are not allowed/,
        );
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
