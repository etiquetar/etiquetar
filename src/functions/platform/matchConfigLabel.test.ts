import { describe, expect, it } from "vitest";
import { defaultConfig } from "../config/index.js";
import { matchConfigLabel } from "./matchConfigLabel.js";

describe("matchConfigLabel", () => {
    const config = defaultConfig();

    it("matches bump labels case-insensitively", () => {
        expect(matchConfigLabel("BREAKING", config)).toEqual({ kind: "version", key: "major" });
        expect(matchConfigLabel("Feature", config)).toEqual({ kind: "version", key: "minor" });
        expect(matchConfigLabel("fix", config)).toEqual({ kind: "version", key: "patch" });
    });

    it("matches the release label case-insensitively", () => {
        expect(matchConfigLabel("RELEASE", config)).toEqual({ kind: "release", key: "release" });
    });

    it("matches configured prerelease channels", () => {
        const withFormats = {
            ...config,
            release: { ...config.release, formats: { alpha: "release:alpha" } },
        };
        expect(matchConfigLabel("Release:ALPHA", withFormats)).toEqual({
            kind: "release",
            key: "alpha",
        });
    });

    it("ignores unrelated labels", () => {
        expect(matchConfigLabel("documentation", config)).toBeUndefined();
    });

    it("rejects a name that matches two configured values", () => {
        const ambiguous = {
            ...config,
            release: { ...config.release, label: "fix" },
        };
        expect(() => matchConfigLabel("FIX", ambiguous)).toThrow(/more than one version change/);
    });
});
