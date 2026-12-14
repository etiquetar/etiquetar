import { z } from "zod";

/** Places the workflow reads version labels from, in evaluation order. */
export const LABEL_SOURCES = ["pr", "issue"] as const;
export type LabelSource = (typeof LABEL_SOURCES)[number];

/** Built-in policies from `docs/etiquetar.yml`. */
export const DEFAULT_POLICIES: { sources: LabelSource[]; allow_no_version_change: boolean } = {
    sources: ["pr"],
    allow_no_version_change: false,
};

/** The `workflow.policies` section. Unknown keys are rejected. */
export const policiesConfigSchema = z.strictObject({
    sources: z
        .array(z.enum(LABEL_SOURCES))
        .min(1)
        .default(() => [...DEFAULT_POLICIES.sources]),
    allow_no_version_change: z.boolean().default(DEFAULT_POLICIES.allow_no_version_change),
});
