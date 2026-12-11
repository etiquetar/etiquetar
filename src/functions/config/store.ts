import type { WorkflowConfig } from "../../types/config/index.js";

let current: WorkflowConfig | undefined;

/** Replace the active configuration. */
export function setConfig(config: WorkflowConfig): void {
    current = config;
}

/** Return the loaded configuration, or undefined when none was loaded. */
export function getStoredConfig(): WorkflowConfig | undefined {
    return current;
}

/** Forget the loaded configuration. */
export function clearConfig(): void {
    current = undefined;
}
