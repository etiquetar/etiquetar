import { existsSync, readFileSync, unlinkSync } from "node:fs";
import type { PlatformAdapter } from "../core/types.js";
import { commitFiles } from "./commitFiles.js";

export const DEFAULT_MESSAGE_FILE = ".etiquetar-autocommit";

export interface AutocommitOptions {
    /** File holding the commit message; absent means nothing to commit. */
    messageFile?: string;
    /** File holding one path per line; defaults to all staged paths. */
    pathsFile?: string;
    /** Explicit paths, used instead of `pathsFile`. */
    paths?: string[];
    adapter?: PlatformAdapter;
}

export interface AutocommitResult {
    committed: boolean;
    message?: string;
    paths: string[];
}

function readLines(path: string): string[] {
    return readFileSync(path, "utf8")
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0 && !line.startsWith("#"));
}

/** Commit prepared files using a message from disk, then remove the message file. */
export async function autocommit(options: AutocommitOptions = {}): Promise<AutocommitResult> {
    const messageFile = options.messageFile ?? DEFAULT_MESSAGE_FILE;
    if (!existsSync(messageFile)) {
        return { committed: false, paths: [] };
    }
    const message = readFileSync(messageFile, "utf8").trim();
    if (!message) {
        throw new Error(`autocommit message file '${messageFile}' is empty`);
    }
    const paths = options.paths ?? (options.pathsFile ? readLines(options.pathsFile) : undefined);
    await commitFiles({ paths: paths ?? [], message, adapter: options.adapter });
    // Only remove the message file after a successful commit and push, so a
    // failed run can be retried.
    unlinkSync(messageFile);
    return { committed: true, message, paths: paths ?? [] };
}
