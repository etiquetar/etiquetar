import type { WorkflowConfig } from "../../types/config/index.js";
import { readConfig } from "./readConfig.js";

/** The active configuration. Treat the result as read-only. */
export function getConfig(): WorkflowConfig {
    return readConfig();
}
