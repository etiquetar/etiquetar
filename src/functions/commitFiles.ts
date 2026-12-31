import { createGhAdapter } from "../adapters/gh.js";
import type { PlatformAdapter } from "../core/types.js";

export interface CommitFilesOptions {
    paths: string[];
    message: string;
    adapter?: PlatformAdapter;
}

/** Commit and push the given paths with the given message. */
export async function commitFiles(options: CommitFilesOptions): Promise<void> {
    const message = options.message.trim();
    if (!message) {
        throw new Error("commit message must not be empty");
    }
    if (options.paths.length === 0) {
        return;
    }
    await (options.adapter ?? createGhAdapter()).commitFiles(options.paths, message);
}
