import { describe, expect, it } from "vitest";
import { parseConfigDocument } from "./config.js";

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
