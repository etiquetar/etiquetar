import { type WorkflowConfig, workflowConfigSchema } from "../../types/config/index.js";

/** The built-in configuration produced by the schema's own fallbacks. */
export function defaultConfig(): WorkflowConfig {
    return workflowConfigSchema.parse({});
}
