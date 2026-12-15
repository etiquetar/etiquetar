import type { VersionConfig } from "@etiquetar/etiquetar-semver";
import type { Platform } from "../../types/platform/index.js";
import { applyBump } from "./applyBump.js";
import { applyRelease } from "./applyRelease.js";
import { collectLabels } from "./collectLabels.js";
import { resolveChange } from "./resolveChange.js";

/**
 * Calculate the new version from the platform's labels and the current
 * version. No change leaves the current version untouched.
 */
export async function calculateVersion(
    platform: Platform,
    version: string,
    config?: VersionConfig,
): Promise<string> {
    const change = resolveChange(await collectLabels(platform));
    if (!change) {
        return version;
    }
    return change.kind === "version"
        ? applyBump(version, change.key, config)
        : applyRelease(version, change.key, config);
}
