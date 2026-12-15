import { parseConfig } from "@etiquetar/etiquetar-semver";
import { describe, expect, it } from "vitest";
import { applyBump } from "./applyBump.js";
import { applyRelease } from "./applyRelease.js";

const config = parseConfig({
    formats: { release: "v{version}", alpha: "{version}-alpha.{code}" },
});

describe("applyBump", () => {
    it("bumps each component with an explicit config", () => {
        expect(applyBump("1.2.3", "patch", config)).toBe("1.2.4");
        expect(applyBump("1.2.3", "minor", config)).toBe("1.3.0");
        expect(applyBump("1.2.3", "major", config)).toBe("2.0.0");
    });

    it("bumps a prerelease into a plain core version", () => {
        expect(applyBump("1.2.3-alpha.4", "patch", config)).toBe("1.2.4");
    });
});

describe("applyRelease", () => {
    it("renders stable and prerelease formats", () => {
        expect(applyRelease("1.2.3", "release", config)).toBe("v1.2.3");
        expect(applyRelease("1.2.3", "alpha", config)).toBe("1.2.3-alpha.1");
    });

    it("continues the code of the same channel", () => {
        expect(applyRelease("1.2.3-alpha.4", "alpha", config)).toBe("1.2.3-alpha.5");
    });

    it("errors on an undefined format", () => {
        expect(() => applyRelease("1.2.3", "beta", config)).toThrow(/unknown format 'beta'/);
    });
});
