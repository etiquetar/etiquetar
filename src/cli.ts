#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createGhAdapter } from "./adapters/gh.js";
import { loadConfig } from "./config.js";
import { applyRelease, formatPlan } from "./core/apply.js";
import { type Diagnostic, doctor } from "./core/doctor.js";

export type Command = "doctor" | "plan" | "apply";

export interface CliArgs {
    command: Command;
    configPath: string;
    pr: number;
    yes: boolean;
}

export function parseArgs(argv: string[]): CliArgs {
    const [command, ...rest] = argv;
    if (command !== "doctor" && command !== "plan" && command !== "apply") {
        throw new Error(
            "usage: etiquetar <doctor|plan|apply> --pr <number> [--config <path>] [--yes]",
        );
    }
    let configPath = "docs/etiquetar.yml";
    let pr = 0;
    let hasConfig = false;
    let hasPr = false;
    let yes = false;
    let hasYes = false;
    for (let i = 0; i < rest.length; i++) {
        const flag = rest[i];
        if (flag === "--yes") {
            if (hasYes) {
                throw new Error("duplicate '--yes' argument");
            }
            hasYes = true;
            yes = true;
            continue;
        }
        if (flag !== "--config" && flag !== "--pr") {
            throw new Error(`unexpected argument '${flag}'`);
        }
        const value = rest[i + 1];
        if (value === undefined || value.startsWith("--")) {
            throw new Error(`missing value for '${flag}'`);
        }
        if (flag === "--config") {
            if (hasConfig) {
                throw new Error("duplicate '--config' argument");
            }
            hasConfig = true;
            configPath = value;
        } else {
            if (hasPr) {
                throw new Error("duplicate '--pr' argument");
            }
            hasPr = true;
            pr = Number(value);
        }
        i++;
    }
    if (yes && command !== "apply") {
        throw new Error("--yes is only allowed for 'apply'");
    }
    if (command === "apply" && !yes) {
        throw new Error(
            "apply requires --yes: apply performs commits/tags/releases; pass --yes to confirm or use plan",
        );
    }
    if (command !== "doctor" && (!Number.isSafeInteger(pr) || pr <= 0)) {
        throw new Error("--pr <number> is required");
    }
    return { command, configPath, pr, yes };
}

function printDiagnostics(diagnostics: Diagnostic[]): void {
    for (const diagnostic of diagnostics) {
        process.stdout.write(`${diagnostic.level}: ${diagnostic.message}\n`);
    }
}

export async function run(argv: string[] = process.argv.slice(2)): Promise<void> {
    const { command, configPath, pr } = parseArgs(argv);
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
    const result = await applyRelease(config, adapter, pr, {
        doctor: true,
        dry_run: command === "plan",
    });
    printDiagnostics(result.diagnostics);
    if (result.plan) {
        process.stdout.write(`${formatPlan(result.plan)}\n`);
    } else if (result.reason) {
        process.stdout.write(`no plan: ${result.reason}\n`);
    }
    if (result.diagnostics.some((d) => d.level === "error")) {
        process.exitCode = 1;
    }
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
