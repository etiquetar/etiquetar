import type { Label, Platform } from "../../types/platform/index.js";
import { getConfig } from "../config/index.js";

/**
 * Read labels from the first configured source that yields matches.
 * Sources are alternatives: results from different sources are never merged.
 */
export async function collectLabels(platform: Platform): Promise<Label[]> {
    for (const source of getConfig().policies.sources) {
        const labels =
            source === "pr" ? await platform.getPrLabels() : await platform.getClosingIssueLabels();
        if (labels.length > 0) {
            return labels;
        }
    }
    return [];
}
