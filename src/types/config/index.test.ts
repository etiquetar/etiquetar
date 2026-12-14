import { describe, expect, it } from "vitest";
import {
    DEFAULT_LABELS,
    DEFAULT_POLICIES,
    DEFAULT_RELEASE,
    workflowConfigSchema,
} from "./index.js";

/** The `workflow` section of `docs/etiquetar.yml` after YAML unwrapping. */
const docsConfig = {
    label: DEFAULT_LABELS,
    release: DEFAULT_RELEASE,
    policies: DEFAULT_POLICIES,
};

describe("workflowConfigSchema", () => {
    it("accepts the documented configuration", () => {
        expect(workflowConfigSchema.safeParse(docsConfig).success).toBe(true);
    });

    it("provides every default when the section is empty", () => {
        expect(workflowConfigSchema.parse({})).toEqual(docsConfig);
    });

    it("falls back per field when values are omitted", () => {
        const parsed = workflowConfigSchema.parse({
            label: { minor: "enhancement" },
            release: { formats: { alpha: "release:alpha" } },
            policies: { sources: ["issue"] },
        });

        expect(parsed).toEqual({
            label: { ...DEFAULT_LABELS, minor: "enhancement" },
            release: { ...DEFAULT_RELEASE, formats: { alpha: "release:alpha" } },
            policies: { ...DEFAULT_POLICIES, sources: ["issue"] },
        });
    });

    it("keeps named formats optional", () => {
        expect("formats" in workflowConfigSchema.parse({})).toBe(false);
        expect(
            workflowConfigSchema.parse({
                release: { formats: { alpha: "release:alpha", rc: "release:rc" } },
            }).release.formats,
        ).toEqual({ alpha: "release:alpha", rc: "release:rc" });
    });

    it("rejects empty labels and non-string values", () => {
        expect(workflowConfigSchema.safeParse({ label: { patch: "" } }).success).toBe(false);
        expect(workflowConfigSchema.safeParse({ label: { major: 1 } }).success).toBe(false);
        expect(workflowConfigSchema.safeParse({ release: { release_label: "" } }).success).toBe(
            false,
        );
    });

    it("rejects unknown keys in every section", () => {
        expect(workflowConfigSchema.safeParse({ unknown: true }).success).toBe(false);
        expect(workflowConfigSchema.safeParse({ label: { hotfix: "urgent" } }).success).toBe(false);
        expect(workflowConfigSchema.safeParse({ release: { trigger: [] } }).success).toBe(false);
        expect(workflowConfigSchema.safeParse({ policies: { prefix_v: [] } }).success).toBe(false);
    });

    it("rejects invalid strategies, sources and empty lists", () => {
        expect(workflowConfigSchema.safeParse({ release: { strategy: ["blocker"] } }).success).toBe(
            false,
        );
        expect(workflowConfigSchema.safeParse({ release: { strategy: [] } }).success).toBe(false);
        expect(
            workflowConfigSchema.safeParse({ policies: { sources: ["issue_label"] } }).success,
        ).toBe(false);
        expect(workflowConfigSchema.safeParse({ policies: { sources: [] } }).success).toBe(false);
    });

    it("rejects non-boolean allow_no_version_change and invalid format entries", () => {
        expect(
            workflowConfigSchema.safeParse({ policies: { allow_no_version_change: "no" } }).success,
        ).toBe(false);
        expect(
            workflowConfigSchema.safeParse({ release: { formats: { "bad name": "label" } } })
                .success,
        ).toBe(false);
        expect(
            workflowConfigSchema.safeParse({ release: { formats: { alpha: "" } } }).success,
        ).toBe(false);
    });
});
