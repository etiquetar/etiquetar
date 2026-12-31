import { describe, expect, it } from "vitest";
import { parseConfigDocument } from "../config.js";
import { doctor } from "./doctor.js";

interface DoctorFixture {
    major?: string;
    minor?: string;
    patch?: string;
    releaseLabels?: string;
    skipVersionLabel?: string;
}

function doctorIssues({
    major = "breaking",
    minor = "feature",
    patch = "fix",
    releaseLabels = "{}",
    skipVersionLabel = "skip-version",
}: DoctorFixture = {}) {
    const config = parseConfigDocument(`
workflow:
    label: { major: ${major}, minor: ${minor}, patch: ${patch} }
    release: { release_at: patch, labels: ${releaseLabels} }
    policies: { sources: [pr], skip_version_label: ${skipVersionLabel} }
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
        expect(
            doctorIssues({ releaseLabels: "{ stable: FEATURE }" }),
        ).toContainEqual({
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
            message:
                "skip_version_label 'Release-Stable' collides with an impact or release label",
        });
    });

    it("reports duplicate release label values across different formats case-insensitively", () => {
        expect(
            doctorIssues({ releaseLabels: "{ stable: Ship, beta: ship }" }),
        ).toContainEqual({
            level: "error",
            message:
                "duplicate release label 'Ship' for format 'stable' collides with 'ship' for format 'beta'",
        });
    });
});
