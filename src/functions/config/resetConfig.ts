import { clearConfig } from "./store.js";

/** Forget overrides; subsequent reads use the built-in default again. */
export function resetConfig(): void {
    clearConfig();
}
