import type { WorkflowConfig } from "../../types/config/index.js";
import { defaultConfig } from "./defaultConfig.js";
import { getStoredConfig } from "./store.js";

/** Read the active configuration, or the built-in default when none was loaded. */
export function readConfig(): WorkflowConfig {
    return getStoredConfig() ?? defaultConfig();
}
