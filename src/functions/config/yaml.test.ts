import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_LABELS, DEFAULT_POLICIES, DEFAULT_RELEASE } from "../../types/config/index.js";
import { getConfig, loadYamlConfig, resetConfig } from "./index.js";

const source = `
workflow:
    label:
        major: "semver:major"
        minor: "semver:minor"
        patch: "semver:patch"
    release:
        strategy: [label, patch]
        release_label: "approve"
        formats:
            alpha: "release:alpha"
    policies:
        sources: [pr, issue]
        allow_no_version_change: true
`;

describe("loadYamlConfig", () => {
    beforeEach(() => resetConfig());

    it("loads the workflow section of a YAML document", () => {
        const config = loadYamlConfig(source);

        expect(config).toEqual({
            label: {
                major: "semver:major",
                minor: "semver:minor",
                patch: "semver:patch",
            },
            release: {
                strategy: ["label", "patch"],
                release_label: "approve",
                formats: { alpha: "release:alpha" },
            },
            policies: { sources: ["pr", "issue"], allow_no_version_change: true },
        });
        expect(getConfig()).toBe(config);
    });

    it("uses the built-in default when the document has no workflow key", () => {
        const config = loadYamlConfig("other: value\n");

        expect(config).toEqual({
            label: DEFAULT_LABELS,
            release: DEFAULT_RELEASE,
            policies: DEFAULT_POLICIES,
        });
        expect(getConfig()).toBe(config);
    });

    it("rejects invalid YAML", () => {
        expect(() => loadYamlConfig("workflow: [unclosed\n")).toThrow();
    });

    it("rejects a document that is not an object", () => {
        expect(() => loadYamlConfig("- one\n- two\n")).toThrow(/must be an object/);
        expect(() => loadYamlConfig("null\n")).toThrow(/must be an object/);
    });

    it("rejects invalid config inside the workflow key", () => {
        expect(() => loadYamlConfig("workflow:\n    label:\n        patch: ''\n")).toThrow();
        expect(() => loadYamlConfig("workflow:\n    release:\n        strategy: []\n")).toThrow();
    });
});
