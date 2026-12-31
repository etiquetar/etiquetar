import { describe, expect, it, vi } from "vitest";
import { parseConfigDocument } from "../config.js";
import {
    collectIssues,
    DEFAULT_SKIP_LABEL,
    decideChange,
    planRelease,
    VersionChangeError,
} from "./plan.js";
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
    it("picks a single impact label", () => {
        expect(decideChange(config, { pr: pr(["breaking"]), issues: [] }, false)).toEqual({
            kind: "change",
            change: { bump: "major" },
            sources: ["pr"],
            labels: ["breaking"],
        });
    });

    it("picks a prerelease format label", () => {
        expect(decideChange(config, { pr: pr(["release:rc"]), issues: [] }, false)).toMatchObject({
            kind: "change",
            change: { format: "rc" },
        });
    });

    it("rejects multiple impact labels in one source", () => {
        expect(() =>
            decideChange(config, { pr: pr(["fix", "feature", "breaking"]), issues: [] }, false),
        ).toThrow(VersionChangeError);
        expect(() =>
            decideChange(config, { pr: pr(["fix", "feature", "breaking"]), issues: [] }, false),
        ).toThrow(/source 'pr': fix, feature, breaking/);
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
        expect(decideChange(config, { pr: pr([DEFAULT_SKIP_LABEL]), issues: [] }, true)).toEqual({
            kind: "skip",
        });
    });

    it("rejects the default skip label when a custom skip label is configured", () => {
        const custom = parseConfigDocument(
            `workflow:
    label: { major: breaking, minor: feature, patch: fix }
    release: { release_at: patch, labels: {} }
    policies: { sources: [pr], tag_prefix: v, skip_version_label: no-bump }
version: {}
`,
        );
        expect(decideChange(custom, { pr: pr(["no-bump"]), issues: [] }, true)).toEqual({
            kind: "skip",
        });
        expect(() =>
            decideChange(custom, { pr: pr([DEFAULT_SKIP_LABEL]), issues: [] }, true),
        ).toThrow(VersionChangeError);
    });

    it("rejects an impact label combined with a format label in the same source", () => {
        expect(() =>
            decideChange(config, { pr: pr(["release:rc", "breaking"]), issues: [] }, false),
        ).toThrow(/ambiguous version labels in source 'pr': breaking, release:rc/);
    });

    it("rejects multiple format labels in the same source", () => {
        const multipleFormats = parseConfigDocument(`
workflow:
    label: { major: breaking, minor: feature, patch: fix }
    release: { release_at: patch, labels: { rc: release:rc, beta: release:beta } }
    policies: { sources: [pr], tag_prefix: v }
    files: { version_patterns: [] }
    dist: { command: null, dir: null }
    publish: { create_tag: true, create_release: true }
version:
    format: "{major}.{minor}.{patch}"
    formats:
        rc: "{version}-rc.{code}"
        beta: "{version}-beta.{code}"
`);
        expect(() =>
            decideChange(
                multipleFormats,
                { pr: pr(["release:beta", "release:rc"]), issues: [] },
                false,
            ),
        ).toThrow(/ambiguous version labels in source 'pr': release:rc, release:beta/);
    });

    it("deduplicates repeated identical labels case-insensitively", () => {
        expect(
            decideChange(
                config,
                { pr: pr(["Breaking", "breaking", "BREAKING"]), issues: [] },
                false,
            ),
        ).toEqual({
            kind: "change",
            change: { bump: "major" },
            sources: ["pr"],
            labels: ["breaking"],
        });
        expect(
            decideChange(config, { pr: pr(["feature", "Feature", "FEATURE"]), issues: [] }, false),
        ).toEqual({
            kind: "change",
            change: { bump: "minor" },
            sources: ["pr"],
            labels: ["feature"],
        });
        expect(
            decideChange(
                config,
                { pr: pr(["release:rc", "Release:RC", "RELEASE:RC"]), issues: [] },
                false,
            ),
        ).toEqual({
            kind: "change",
            change: { format: "rc" },
            sources: ["pr"],
            labels: ["release:rc"],
        });
    });

    it("reports the source and conflicting labels with no skip hint", () => {
        let message = "";
        try {
            decideChange(config, { pr: pr(["fix", "feature"]), issues: [] }, false);
        } catch (error) {
            message = (error as Error).message;
        }
        expect(message).toContain("source 'pr'");
        expect(message).toContain("fix");
        expect(message).toContain("feature");
        expect(message).not.toContain(DEFAULT_SKIP_LABEL);
    });

    it("checks ambiguity before release_at gating and does not fall through", () => {
        const minorOnly = parseConfigDocument(`
workflow:
    label: { major: breaking, minor: feature, patch: fix }
    release: { release_at: minor, labels: { rc: release:rc } }
    policies: { sources: [issues, pr], tag_prefix: v }
    files: { version_patterns: [] }
    dist: { command: null, dir: null }
    publish: { create_tag: true, create_release: true }
version:
    format: "{major}.{minor}.{patch}"
    formats:
        rc: "{version}-rc.{code}"
`);
        // Both impact labels are below release_at: minor -> ambiguity wins over gating.
        expect(() =>
            decideChange(minorOnly, { pr: pr(["fix", "feature"]), issues: [] }, false),
        ).toThrow(/ambiguous version labels in source 'pr': fix, feature/);
        expect(() =>
            decideChange(minorOnly, { pr: pr(["fix", "release:rc"]), issues: [] }, false),
        ).toThrow(/ambiguous version labels in source 'pr': fix, release:rc/);
        expect(() =>
            decideChange(
                minorOnly,
                {
                    pr: pr(["feature"]),
                    issues: [{ number: 7, title: "Issue", labels: ["fix", "feature"] }],
                },
                false,
            ),
        ).toThrow(/ambiguous version labels in source 'issues': fix, feature/);
    });

    it("does not allow an authorized skip label to bypass ambiguity", () => {
        expect(() =>
            decideChange(
                config,
                { pr: pr(["fix", "feature", DEFAULT_SKIP_LABEL]), issues: [] },
                true,
            ),
        ).toThrow(VersionChangeError);
    });

    it("respects policies.sources priority over label magnitude", () => {
        const issuesFirst = parseConfigDocument(`
workflow:
    label: { major: breaking, minor: feature, patch: fix }
    release: { release_at: patch, labels: {} }
    policies: { sources: [issues, pr], tag_prefix: v }
    files: { version_patterns: [] }
    dist: { command: null, dir: null }
    publish: { create_tag: true, create_release: true }
version: { format: "{major}.{minor}.{patch}" }
`);
        expect(
            decideChange(
                issuesFirst,
                {
                    pr: pr(["fix"]),
                    issues: [{ number: 7, title: "Issue", labels: ["breaking"] }],
                },
                false,
            ),
        ).toEqual({
            kind: "change",
            change: { bump: "major" },
            sources: ["issues"],
            labels: ["breaking"],
        });
    });

    it("applies release_at to both impact and format labels", () => {
        const minorOnly = parseConfigDocument(`
workflow:
    label: { major: breaking, minor: feature, patch: fix }
    release: { release_at: minor, labels: { rc: release:rc } }
    policies: { sources: [pr], tag_prefix: v }
    files: { version_patterns: [] }
    dist: { command: null, dir: null }
    publish: { create_tag: true, create_release: true }
version:
    format: "{major}.{minor}.{patch}"
    formats:
        rc: "{version}-rc.{code}"
`);
        expect(() => decideChange(minorOnly, { pr: pr(["fix"]), issues: [] }, false)).toThrow(
            VersionChangeError,
        );
        expect(() =>
            decideChange(minorOnly, { pr: pr(["release:rc"]), issues: [] }, false),
        ).toThrow(VersionChangeError);
        expect(decideChange(minorOnly, { pr: pr(["feature"]), issues: [] }, false)).toMatchObject({
            change: { bump: "minor" },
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

describe("collectIssues", () => {
    it("deduplicates closesIssues, uses only PR metadata, and tolerates failures", async () => {
        const failing = pr(["feature"]);
        failing.closesIssues = [7, 8, 7, -1];
        failing.body = "Should not parse Closes #99 from body";
        const readIssue = vi.fn(async (number: number) => {
            if (number === 8) {
                throw new Error("not found");
            }
            return { number, title: `Issue ${number}`, labels: [] };
        });
        expect(await collectIssues(failing, readIssue)).toEqual([
            { number: 7, title: "Issue 7", labels: [] },
        ]);
        expect(readIssue.mock.calls.map(([n]) => n)).toEqual([7, 8]);
    });
});
