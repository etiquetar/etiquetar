import { z } from "zod";
import { DEFAULT_LABELS, workflowLabelSchema } from "./label.js";
import { DEFAULT_POLICIES, policiesConfigSchema } from "./policies.js";
import { DEFAULT_RELEASE, releaseConfigSchema } from "./release.js";

export * from "./label.js";
export * from "./policies.js";
export * from "./release.js";

/**
 * The `workflow` section of `docs/etiquetar.yml` after YAML unwrapping.
 * Every section has built-in defaults, so parsing an empty object is valid.
 */
export const workflowConfigSchema = z.strictObject({
    label: workflowLabelSchema.default(DEFAULT_LABELS),
    release: releaseConfigSchema.default(() => ({
        strategy: [...DEFAULT_RELEASE.strategy],
        release_label: DEFAULT_RELEASE.release_label,
    })),
    policies: policiesConfigSchema.default(() => ({
        sources: [...DEFAULT_POLICIES.sources],
        allow_no_version_change: DEFAULT_POLICIES.allow_no_version_change,
    })),
});

/** The configuration object assembled from the parts of this scope. */
export type WorkflowConfig = z.infer<typeof workflowConfigSchema>;
export type WorkflowLabels = WorkflowConfig["label"];
export type ReleaseConfig = WorkflowConfig["release"];
export type PoliciesConfig = WorkflowConfig["policies"];
