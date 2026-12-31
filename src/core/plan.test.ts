import { describe, expect, it } from "vitest";
import { parseConfigDocument } from "../config.js";
import { DEFAULT_SKIP_LABEL, decideChange, planRelease, VersionChangeError } from "./plan.js";
import type { PullRequest } from "./types.js";

const config = parseConfigDocument(`
workflow:
    label:
        major: breaking
        minor: feature
        patch: fix
    release:
        release_at: patch
        labels:
            rc: release:rc
    policies:
        sources: [pr]
        tag_prefix: v
    files:
        version_patterns: []
    dist:
        command: null
        dir: null
    publish:
        create_tag: true
        create_release: true
version:
    format: "{major}.{minor}.{patch}"
    formats:
        rc: "{version}-rc.{code}"
`);

function pr(labels: string[]): PullRequest {
    return {
        number: 41,
        title: "Example change",
        labels,
        body: "",
        merged: true,
        closesIssues: [],
    };
}

describe("decideChange", () => {
    it("picks major over minor over patch", () => {
        expect(
            decideChange(config, { pr: pr(["fix", "feature", "breaking"]), issues: [] }, false),
        ).toEqual({
            kind: "change",
            change: { bump: "major" },
            sources: ["pr"],
            labels: ["fix", "feature", "breaking"],
        });
    });

    it("picks a prerelease format label", () => {
        expect(decideChange(config, { pr: pr(["release:rc"]), issues: [] }, false)).toMatchObject({
            kind: "change",
            change: { format: "rc" },
        });
    });

    it("fails without a label and without an authorized bypass", () => {
        expect(() => decideChange(config, { pr: pr(["chore"]), issues: [] }, false)).toThrow(
            VersionChangeError,
        );
        expect(() =>
            decideChange(config, { pr: pr([DEFAULT_SKIP_LABEL]), issues: [] }, false),
        ).toThrow(VersionChangeError);
    });

    it("skips when the owner/maintainer applied the configured skip label", () => {
        const custom = parseConfigDocument(
            `workflow:
    label: { major: breaking, minor: feature, patch: fix }
    release: { release_at: patch, labels: {} }
    policies: { sources: [pr], tag_prefix: v, skip_version_label: no-bump }
version: {}
`,
        );
        expect(decideChange(config, { pr: pr([DEFAULT_SKIP_LABEL]), issues: [] }, true)).toEqual({
            kind: "skip",
        });
        expect(decideChange(custom, { pr: pr(["no-bump"]), issues: [] }, true)).toEqual({
            kind: "skip",
        });
    });
});

describe("planRelease", () => {
    it("computes the version and tag from the current version", () => {
        const plan = planRelease(config, { pr: pr(["feature"]), issues: [] }, "1.2.3", false);
        expect(plan?.version).toBe("1.3.0");
        expect(plan?.tag).toBe("v1.3.0");
        expect(plan?.released).toBe(true);
    });

    it("applies prerelease formats", () => {
        const plan = planRelease(config, { pr: pr(["release:rc"]), issues: [] }, "1.2.3", false);
        expect(plan?.version).toBe("1.2.3-rc.1");
        expect(plan?.tag).toBe("v1.2.3-rc.1");
    });

    it("returns undefined on an authorized bypass", () => {
        expect(
            planRelease(config, { pr: pr([DEFAULT_SKIP_LABEL]), issues: [] }, "1.2.3", true),
        ).toBeUndefined();
    });
});
