import { parseConfig } from "@etiquetar/etiquetar-semver";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Label, Platform } from "../../types/platform/index.js";
import { loadConfig, resetConfig } from "../config/index.js";
import { applyBump } from "./applyBump.js";
import { applyRelease } from "./applyRelease.js";
import { calculateVersion } from "./calculateVersion.js";
import { collectLabels } from "./collectLabels.js";
import { resolveChange } from "./resolveChange.js";

const patch: Label = {
    value: { kind: "version", key: "patch" },
    origin: "pr",
    id: "fix",
};
const release: Label = {
    value: { kind: "release", key: "alpha" },
    origin: "pr",
    id: "release:alpha",
};
const config = parseConfig({ formats: { alpha: "{version}-alpha.{code}" } });

describe("workflow scope", () => {
    beforeEach(() => resetConfig());

    it("exports every part", () => {
        expect(typeof applyBump).toBe("function");
        expect(typeof applyRelease).toBe("function");
        expect(typeof collectLabels).toBe("function");
        expect(typeof resolveChange).toBe("function");
    });

    it("returns the current version when no change is allowed", async () => {
        loadConfig({ policies: { allow_no_version_change: true } });
        const platform: Platform = {
            getPrLabels: vi.fn(async () => []),
            getClosingIssueLabels: vi.fn(async () => []),
        };
        expect(await calculateVersion(platform, "1.2.3", config)).toBe("1.2.3");
    });

    it("applies a bump or a release end to end", async () => {
        for (const [labels, expected] of [
            [[patch], "1.2.4"],
            [[release], "1.2.3-alpha.1"],
        ] as const) {
            loadConfig({});
            const platform: Platform = {
                getPrLabels: vi.fn(async () => [...labels]),
                getClosingIssueLabels: vi.fn(async () => []),
            };
            expect(await calculateVersion(platform, "1.2.3", config)).toBe(expected);
        }
    });

    it("rejects two changes and a missing change", async () => {
        loadConfig({});
        const platform = (labels: Label[]): Platform => ({
            getPrLabels: vi.fn(async () => labels),
            getClosingIssueLabels: vi.fn(async () => []),
        });
        await expect(calculateVersion(platform([patch, release]), "1.2.3", config)).rejects.toThrow(
            /only one version change/,
        );
        await expect(calculateVersion(platform([]), "1.2.3", config)).rejects.toThrow(
            /no version change/,
        );
    });
});
