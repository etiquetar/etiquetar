import { z } from "zod";
import { labelSchema } from "./labelSchema.js";

/** Version bumps the workflow can request from the configuration. */
export const BUMP_TYPES = ["major", "minor", "patch"] as const;
export type Bump = (typeof BUMP_TYPES)[number];

/** Built-in labels: the impact labels used by issues in this organization. */
export const DEFAULT_LABELS: Record<Bump, string> = {
    major: "breaking",
    minor: "feature",
    patch: "fix",
};

/**
 * The `workflow.label` map. Each bump may be omitted and then falls back to
 * the matching built-in label; unknown keys are rejected.
 */
export const workflowLabelSchema = z.strictObject({
    major: labelSchema.default(DEFAULT_LABELS.major),
    minor: labelSchema.default(DEFAULT_LABELS.minor),
    patch: labelSchema.default(DEFAULT_LABELS.patch),
});
