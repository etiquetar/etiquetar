import type { WorkflowConfig } from "../../types/config/index.js";
import type { LabelValue } from "../../types/platform/index.js";

/** Compare a raw label name with a configured label, ignoring case. */
function matches(name: string, configured: string): boolean {
    return name.toLowerCase() === configured.toLowerCase();
}

/**
 * Map a raw label name to the configured change it requests.
 * Conflicting matches are an error: a PR carries a single version change.
 */
export function matchConfigLabel(name: string, config: WorkflowConfig): LabelValue | undefined {
    const found: LabelValue[] = [];

    for (const key of ["major", "minor", "patch"] as const) {
        if (matches(name, config.label[key])) {
            found.push({ kind: "version", key });
        }
    }
    if (matches(name, config.release.label)) {
        found.push({ kind: "release", key: "release" });
    }
    for (const [key, label] of Object.entries(config.release.formats ?? {})) {
        if (matches(name, label)) {
            found.push({ kind: "release", key });
        }
    }

    if (found.length > 1) {
        throw new Error(`label '${name}' matches more than one version change in the config`);
    }
    return found[0];
}
