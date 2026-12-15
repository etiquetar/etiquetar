import type { BaseTag } from "@etiquetar/etiquetar-semver";
import { describe, expect, it } from "vitest";
import type { Label } from "./index.js";
import type { LabelValue } from "./labelValue.js";

/** A label value narrows its key from its kind. */
function keyOf(value: LabelValue): string {
    return value.kind === "version" ? (value.key satisfies BaseTag) : value.key;
}

describe("platform types", () => {
    it("describes a bump and a release with one discriminated union", () => {
        expect(keyOf({ kind: "version", key: "minor" })).toBe("minor");
        expect(keyOf({ kind: "release", key: "alpha" })).toBe("alpha");
    });

    it("attaches an origin and the raw name to a matched label", () => {
        const label: Label = {
            value: { kind: "version", key: "patch" },
            origin: "pr",
            id: "Fix",
        };
        expect(label).toEqual({
            value: { kind: "version", key: "patch" },
            origin: "pr",
            id: "Fix",
        });
    });
});
