import { parse } from "yaml";
import type { WorkflowConfig } from "../../types/config/index.js";
import { loadConfig } from "./loadConfig.js";

/**
 * Parse a YAML document and load its `workflow` section as the active config.
 * A missing `workflow` key loads the built-in default.
 */
export function loadYamlConfig(source: string): WorkflowConfig {
    const content: unknown = parse(source);
    if (content === null || typeof content !== "object" || Array.isArray(content)) {
        throw new Error("YAML config must be an object with an optional 'workflow' key");
    }
    return loadConfig((content as Record<string, unknown>).workflow);
}
