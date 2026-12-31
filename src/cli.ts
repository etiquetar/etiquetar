#!/usr/bin/env node
import { readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createGhAdapter } from "./adapters/gh.js";
import { loadConfig } from "./config.js";
import { applyRelease, checkPr, formatPlan } from "./core/apply.js";
import { type Diagnostic, doctor } from "./core/doctor.js";
import { autocommit, DEFAULT_MESSAGE_FILE } from "./functions/autocommit.js";
import { distTag } from "./functions/distTag.js";

export type Command = "doctor" | "check" | "plan" | "apply" | "autocommit" | "dist-tag";

export interface CliArgs {
    command: Command;
    configPath: string;
    pr: number;
    yes: boolean;
    comment: boolean;
    messageFile: string;
    pathsFile?: string;
    paths: string[];
    version?: string;
}

export function parseArgs(argv: string[]): CliArgs {
    const [command, ...rest] = argv;
    if (
        command !== "doctor" &&
        command !== "check" &&
        command !== "plan" &&
        command !== "apply" &&
        command !== "autocommit" &&
        command !== "dist-tag"
    ) {
        throw new Error(
            "usage: etiquetar <doctor|check|plan|apply|autocommit|dist-tag> [--pr <number>] [--config <path>] [--yes] [--comment]",
        );
    }
    let configPath = "docs/etiquetar.yml";
    let pr = 0;
    let hasConfig = false;
    let hasPr = false;
    let yes = false;
    let hasYes = false;
    let comment = false;
    let hasComment = false;
    let messageFile = DEFAULT_MESSAGE_FILE;
    let hasMessageFile = false;
    let pathsFile: string | undefined;
    let hasPathsFile = false;
    const paths: string[] = [];
    let version: string | undefined;
    let positional = false;
    for (let i = 0; i < rest.length; i++) {
        const flag = rest[i];
        if (flag === "--yes" || flag === "--comment") {
            const seen = flag === "--yes" ? hasYes : hasComment;
            if (seen) {
                throw new Error(`duplicate '${flag}' argument`);
            }
            if (flag === "--yes") {
                hasYes = true;
                yes = true;
            } else {
                hasComment = true;
                comment = true;
            }
            continue;
        }
        if (flag === "--") {
            positional = true;
            continue;
        }
        if (!positional && flag.startsWith("--")) {
            if (
                flag !== "--config" &&
                flag !== "--pr" &&
                flag !== "--message-file" &&
                flag !== "--paths-file" &&
                flag !== "--paths"
            ) {
                throw new Error(`unexpected argument '${flag}'`);
            }
            const value = rest[i + 1];
            if (value === undefined || value.startsWith("--")) {
                throw new Error(`missing value for '${flag}'`);
            }
            i++;
            if (flag === "--config") {
                if (hasConfig) throw new Error("duplicate '--config' argument");
                hasConfig = true;
                configPath = value;
            } else if (flag === "--pr") {
                if (hasPr) throw new Error("duplicate '--pr' argument");
                hasPr = true;
                pr = Number(value);
            } else if (flag === "--message-file") {
                if (hasMessageFile) throw new Error("duplicate '--message-file' argument");
                hasMessageFile = true;
                messageFile = value;
            } else if (flag === "--paths-file") {
                if (hasPathsFile) throw new Error("duplicate '--paths-file' argument");
                hasPathsFile = true;
                pathsFile = value;
            } else {
                paths.push(value);
            }
            continue;
        }
        if (command === "dist-tag" && version === undefined) {
            version = flag;
            continue;
        }
        paths.push(flag);
    }
    if (yes && command !== "apply" && command !== "autocommit") {
        throw new Error("--yes is only allowed for 'apply' and 'autocommit'");
    }
    if (comment && command !== "check") {
        throw new Error("--comment is only allowed for 'check'");
    }
    if (command === "apply" && !yes) {
        throw new Error(
            "apply requires --yes: apply performs commits/tags/releases; pass --yes to confirm or use plan",
        );
    }
    if (command === "autocommit" && !yes) {
        throw new Error(
            "autocommit requires --yes: autocommit pushes a commit; pass --yes to confirm",
        );
    }
    if (["check", "plan", "apply"].includes(command) && (!Number.isSafeInteger(pr) || pr <= 0)) {
        throw new Error("--pr <number> is required");
    }
    return { command, configPath, pr, yes, comment, messageFile, pathsFile, paths, version };
}

function printDiagnostics(diagnostics: Diagnostic[]): void {
    for (const diagnostic of diagnostics) {
        process.stdout.write(`${diagnostic.level}: ${diagnostic.message}\n`);
    }
}

export async function run(argv: string[] = process.argv.slice(2)): Promise<void> {
    const { command, configPath, pr, comment, messageFile, pathsFile, paths, version } =
        parseArgs(argv);

    if (command === "dist-tag") {
        process.stdout.write(`${distTag(version ?? readPackageVersion())}\n`);
        return;
    }
    if (command === "autocommit") {
        const result = await autocommit({
            messageFile,
            pathsFile,
            paths: paths.length > 0 ? paths : undefined,
        });
        process.stdout.write(
            result.committed ? `committed: ${result.message}\n` : "nothing to commit\n",
        );
        return;
    }

    const config = loadConfig(configPath);
    if (command === "doctor") {
        const diagnostics = doctor(config);
        printDiagnostics(diagnostics);
        if (diagnostics.some((d) => d.level === "error")) {
            process.exitCode = 1;
        }
        return;
    }
    const adapter = createGhAdapter();
    if (command === "check") {
        const result = await checkPr(config, adapter, pr, { doctor: false, prComment: comment });
        printDiagnostics(result.diagnostics);
        if (result.diagnostics.some((d) => d.level === "error")) {
            process.exitCode = 1;
        }
        return;
    }
    const result = await applyRelease(config, adapter, pr, {
        doctor: true,
        dry_run: command === "plan",
    });
    printDiagnostics(result.diagnostics);
    if (result.plan) {
        process.stdout.write(`${formatPlan(result.plan)}\n`);
    } else if (result.reason) {
        process.stdout.write(`no plan: ${result.reason}\n`);
    } else if (result.skipReason === "skip-label") {
        process.stdout.write("skip-version authorized: no version, tag or release was created\n");
    } else if (result.skipReason === "already-released") {
        process.stdout.write("already released: no version, tag or release was created\n");
    }
    if (result.diagnostics.some((d) => d.level === "error")) {
        process.exitCode = 1;
    }
}

function readPackageVersion(): string {
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { version?: string };
    if (typeof pkg.version !== "string") {
        throw new Error("package.json has no version");
    }
    return pkg.version;
}

// Run only when invoked as the CLI entrypoint, so tests can import parseArgs/run.
if (process.argv[1] !== undefined) {
    try {
        if (import.meta.url === pathToFileURL(realpathSync(resolve(process.argv[1]))).href) {
            run().catch((error) => {
                console.error(error instanceof Error ? error.message : String(error));
                process.exitCode = 1;
            });
        }
    } catch {
        // argv[1] is not a real file (e.g. a test runner); not the CLI entrypoint.
    }
}
