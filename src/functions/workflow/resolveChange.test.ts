import { beforeEach, describe, expect, it } from "vitest";
import type { Label } from "../../types/platform/index.js";
import { loadConfig, resetConfig } from "../config/index.js";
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

describe("resolveChange", () => {
    beforeEach(() => resetConfig());

    it("returns the single change", () => {
        expect(resolveChange([patch])).toEqual({ kind: "version", key: "patch" });
        expect(resolveChange([release])).toEqual({ kind: "release", key: "alpha" });
    });

    it("errors on no change unless the policy allows it", () => {
        expect(() => resolveChange([])).toThrow(/no version change/);
        loadConfig({ policies: { allow_no_version_change: true } });
        expect(resolveChange([])).toBeUndefined();
    });

    it("errors on more than one change", () => {
        expect(() => resolveChange([patch, release])).toThrow(/only one version change/);
        loadConfig({ policies: { allow_no_version_change: true } });
        expect(() => resolveChange([patch, release])).toThrow(/only one version change/);
    });
});
