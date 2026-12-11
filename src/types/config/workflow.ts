import { formatNameSchema } from "@etiquetar/etiquetar-semver";
import { z } from "zod";

/** Version bumps the workflow can request from the configuration. */
export const BUMP_TYPES = ["major", "minor", "patch"] as const;
export type Bump = (typeof BUMP_TYPES)[number];

/** Built-in labels: the impact labels used by issues in this organization. */
export const DEFAULT_LABELS: Record<Bump, string> = {
    major: "breaking",
    minor: "feature",
    patch: "fix",
};

/** Conditions that authorize a release; any of them is enough. */
export const RELEASE_STRATEGIES = ["label", "major", "minor", "patch"] as const;
export type ReleaseStrategy = (typeof RELEASE_STRATEGIES)[number];

/** Built-in release settings from `docs/etiquetar.yml`. */
export const DEFAULT_RELEASE: { strategy: ReleaseStrategy[]; release_label: string } = {
    strategy: ["patch"],
    release_label: "release",
};

/** Places the workflow reads version labels from, in evaluation order. */
export const LABEL_SOURCES = ["pr", "issue"] as const;
export type LabelSource = (typeof LABEL_SOURCES)[number];

/** Built-in policies from `docs/etiquetar.yml`. */
export const DEFAULT_POLICIES: { sources: LabelSource[]; allow_no_version_change: boolean } = {
    sources: ["pr"],
    allow_no_version_change: false,
};

const labelSchema = z.string().min(1, "a version label must not be empty");

/**
 * The `workflow.label` map. Each bump may be omitted and then falls back to
 * the matching built-in label; unknown keys are rejected.
 */
export const workflowLabelSchema = z.strictObject({
    major: labelSchema.default(DEFAULT_LABELS.major),
    minor: labelSchema.default(DEFAULT_LABELS.minor),
    patch: labelSchema.default(DEFAULT_LABELS.patch),
});

/**
 * The `workflow.release` section. `formats` is optional and has no default:
 * its keys are naming formats from `etiquetar-semver` and its values are the
 * GitHub labels that select those prerelease channels.
 */
export const releaseConfigSchema = z.strictObject({
    strategy: z
        .array(z.enum(RELEASE_STRATEGIES))
        .min(1)
        .default(() => [...DEFAULT_RELEASE.strategy]),
    release_label: labelSchema.default(DEFAULT_RELEASE.release_label),
    formats: z.record(formatNameSchema, labelSchema).optional(),
});

/** The `workflow.policies` section. Unknown keys are rejected. */
export const policiesConfigSchema = z.strictObject({
    sources: z
        .array(z.enum(LABEL_SOURCES))
        .min(1)
        .default(() => [...DEFAULT_POLICIES.sources]),
    allow_no_version_change: z.boolean().default(DEFAULT_POLICIES.allow_no_version_change),
});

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

export type WorkflowConfig = z.infer<typeof workflowConfigSchema>;
export type WorkflowLabels = WorkflowConfig["label"];
export type ReleaseConfig = WorkflowConfig["release"];
export type PoliciesConfig = WorkflowConfig["policies"];
