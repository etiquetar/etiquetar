import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_LABELS, DEFAULT_POLICIES, DEFAULT_RELEASE } from "../../types/config/index.js";
import { getConfig, loadConfig, resetConfig } from "./index.js";

const defaults = {
    label: DEFAULT_LABELS,
    release: DEFAULT_RELEASE,
    policies: DEFAULT_POLICIES,
};

const rawConfig = {
    label: { major: "BREAKING CHANGE", minor: "feature", patch: "fix" },
    release: {
        strategy: ["label", "major"],
        release_label: "approve",
        formats: { alpha: "release:alpha" },
    },
    policies: { sources: ["issue"], allow_no_version_change: true },
};

describe("loadConfig and getConfig", () => {
    beforeEach(() => resetConfig());

    it("stores the value it returns and exposes it through getConfig", () => {
        const config = loadConfig(rawConfig);

        expect(config).toEqual(rawConfig);
        expect(getConfig()).toBe(config);
    });

    it("applies the defaults when no input is given", () => {
        expect(loadConfig()).toEqual(defaults);
    });

    it("applies defaults only to the omitted fields", () => {
        expect(loadConfig({ release: { formats: { beta: "release:beta" } } })).toEqual({
            label: DEFAULT_LABELS,
            release: { ...DEFAULT_RELEASE, formats: { beta: "release:beta" } },
            policies: DEFAULT_POLICIES,
        });
    });

    it("uses the built-in default before loading and after a reset", () => {
        expect(getConfig()).toEqual(defaults);

        loadConfig(rawConfig);
        resetConfig();
        expect(getConfig()).toEqual(defaults);
    });

    it("rejects invalid input", () => {
        expect(() => loadConfig({ label: { patch: "" } })).toThrow();
        expect(() => loadConfig({ release: { strategy: [] } })).toThrow();
        expect(() => loadConfig({ unknown: true })).toThrow();
    });
});
