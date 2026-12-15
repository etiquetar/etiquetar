import type { Label, LabelValue } from "../../types/platform/index.js";
import { getConfig } from "../config/index.js";

/**
 * Reduce collected labels to the single allowed version change.
 * `undefined` means the current version must be returned unchanged.
 */
export function resolveChange(labels: Label[]): LabelValue | undefined {
    if (labels.length > 1) {
        throw new Error("only one version change is allowed per pull request");
    }
    if (labels.length === 0) {
        if (getConfig().policies.allow_no_version_change) {
            return undefined;
        }
        throw new Error("no version change was found");
    }
    return labels[0].value;
}
