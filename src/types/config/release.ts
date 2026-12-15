import { formatNameSchema } from "@etiquetar/etiquetar-semver";
import { z } from "zod";
import { labelSchema } from "./labelSchema.js";

/** Conditions that authorize a release; any of them is enough. */
export const RELEASE_STRATEGIES = ["label", "major", "minor", "patch"] as const;
export type ReleaseStrategy = (typeof RELEASE_STRATEGIES)[number];

/** Built-in release settings from `docs/etiquetar.yml`. */
export const DEFAULT_RELEASE: { strategy: ReleaseStrategy[]; release_label: string } = {
    strategy: ["patch"],
    release_label: "release",
};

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
