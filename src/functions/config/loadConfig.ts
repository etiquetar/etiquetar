import { type WorkflowConfig, workflowConfigSchema } from "../../types/config/index.js";
import { setConfig } from "./store.js";

/**
 * Validate the `workflow` section of the configuration, apply the schema
 * defaults and make it active. The same value is returned so callers may pass
 * it around explicitly. Calling this is optional: reads fall back to the
 * built-in default.
 */
export function loadConfig(input: unknown = {}): WorkflowConfig {
    const config = workflowConfigSchema.parse(input);
    setConfig(config);
    return config;
}
