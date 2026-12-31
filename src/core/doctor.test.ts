import { describe, expect, it } from "vitest";
import { parseConfigDocument } from "../config.js";
import { doctor } from "./doctor.js";

interface DoctorFixture {
    major?: string;
    minor?: string;
    patch?: string;
    releaseLabels?: string;
    skipVersionLabel?: string;
    tagPrefix?: string;
}

function doctorIssues({
    major = "breaking",
    minor = "feature",
    patch = "fix",
    releaseLabels = "{}",
    skipVersionLabel = "skip-version",
    tagPrefix = "v",
}: DoctorFixture = {}) {
    const config = parseConfigDocument(`
workflow:
    label: { major: ${major}, minor: ${minor}, patch: ${patch} }
    release: { release_at: patch, labels: ${releaseLabels} }
    policies:
        sources: [pr]
        skip_version_label: ${skipVersionLabel}
        tag_prefix: ${JSON.stringify(tagPrefix)}
version:
    format: "{major}.{minor}.{patch}"
    formats:
        stable: "{version}-stable.{code}"
        beta: "{version}-beta.{code}"
        rc: "{version}-rc.{code}"
`);
    return doctor(config);
}

describe("doctor label collisions", () => {
    it("reports no issues for a collision-free config", () => {
        expect(doctorIssues()).toEqual([]);
    });

    it("reports duplicate impact labels case-insensitively", () => {
        expect(doctorIssues({ major: "Breaking", minor: "breaking" })).toContainEqual({
            level: "error",
            message:
                "duplicate impact label 'Breaking' ('major') collides with 'breaking' ('minor')",
        });
    });

    it("reports an impact label colliding with a release label case-insensitively", () => {
        expect(doctorIssues({ releaseLabels: "{ stable: FEATURE }" })).toContainEqual({
            level: "error",
            message:
                "impact label 'feature' ('minor') collides with release label 'FEATURE' for format 'stable'",
        });
    });

    it("reports skip_version_label colliding with an impact label case-insensitively", () => {
        expect(doctorIssues({ skipVersionLabel: "Fix" })).toContainEqual({
            level: "error",
            message: "skip_version_label 'Fix' collides with an impact or release label",
        });
    });

    it("reports skip_version_label colliding with a release label case-insensitively", () => {
        expect(
            doctorIssues({
                releaseLabels: "{ stable: release-stable }",
                skipVersionLabel: "Release-Stable",
            }),
        ).toContainEqual({
            level: "error",
            message: "skip_version_label 'Release-Stable' collides with an impact or release label",
        });
    });

    it("reports duplicate release label values across different formats case-insensitively", () => {
        expect(doctorIssues({ releaseLabels: "{ stable: Ship, beta: ship }" })).toContainEqual({
            level: "error",
            message:
                "duplicate release label 'Ship' for format 'stable' collides with 'ship' for format 'beta'",
        });
    });
});

describe("doctor tag_prefix validation", () => {
    it("accepts the valid default 'v' prefix", () => {
        expect(doctorIssues({ tagPrefix: "v" })).toEqual([]);
        expect(doctorIssues()).toEqual([]);
    });

    it("rejects an empty tag_prefix at parse", () => {
        expect(() => doctorIssues({ tagPrefix: "" })).toThrow();
    });

    it("keeps the exact whitespace message for prefixes with whitespace", () => {
        expect(doctorIssues({ tagPrefix: "v 1" })).toContainEqual({
            level: "error",
            message: "tag_prefix 'v 1' contains whitespace",
        });
    });

    it("rejects 'v*' as a glob character hazard", () => {
        expect(doctorIssues({ tagPrefix: "v*" })).toContainEqual({
            level: "error",
            message: "tag_prefix 'v*' is invalid: contains glob character(s) '*'",
        });
    });

    it("rejects '-v' for starting with '-'", () => {
        expect(doctorIssues({ tagPrefix: "-v" })).toContainEqual({
            level: "error",
            message: "tag_prefix '-v' is invalid: starts with '-' (leading '-')",
        });
    });

    it("rejects 'a..b' for containing '..'", () => {
        expect(doctorIssues({ tagPrefix: "a..b" })).toContainEqual({
            level: "error",
            message: "tag_prefix 'a..b' is invalid: contains '..'",
        });
    });

    it("rejects 'v^1' for containing '^'", () => {
        expect(doctorIssues({ tagPrefix: "v^1" })).toContainEqual({
            level: "error",
            message: "tag_prefix 'v^1' is invalid: contains forbidden character(s) '^'",
        });
    });

    it("rejects the remaining git-ref/glob hazards naming tag_prefix and the reason", () => {
        const invalidPrefixes: Array<[string, string]> = [
            ["v?1", "glob"],
            ["v[1", "glob"],
            ["v\\1", "backslash"],
            ["v~1", "'~'"],
            ["v:1", "':'"],
            ["/v", "starts with '/'"],
            ["v/", "ends with '/'"],
            ["v@{1}", "'@{'"],
        ];
        for (const [tagPrefix, reason] of invalidPrefixes) {
            const issues = doctorIssues({ tagPrefix }).filter((issue) =>
                issue.message.includes("tag_prefix"),
            );
            expect(issues).toHaveLength(1);
            expect(issues[0].level).toBe("error");
            expect(issues[0].message).toContain(`tag_prefix '${tagPrefix}' is invalid:`);
            expect(issues[0].message).toContain(reason);
        }
    });
});
