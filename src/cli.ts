#!/usr/bin/env node
import { createGhAdapter } from "./adapters/gh.js";
import { loadConfig } from "./config.js";
import { applyRelease, formatPlan } from "./core/apply.js";
import { doctor, type Diagnostic } from "./core/doctor.js";

type Command = "doctor" | "plan" | "apply";

function parse(argv: string[]): { command: Command; configPath: string; pr: number } {
    const [command, ...rest] = argv;
    if (command !== "doctor" && command !== "plan" && command !== "apply") {
        throw new Error("usage: etiquetar <doctor|plan|apply> --pr <number> [--config <path>]");
    }
    let configPath = "docs/etiquetar.yml";
    let pr = 0;
    let hasConfig = false;
    let hasPr = false;
    for (let i = 0; i < rest.length; i++) {
        const flag = rest[i];
        if (flag !== "--config" && flag !== "--pr") {
            throw new Error(`unexpected argument '${flag}'`);
        }
        const value = rest[i + 1];
        if (value === undefined) {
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
    if (command !== "doctor" && (!Number.isSafeInteger(pr) || pr <= 0)) {
        throw new Error("--pr <number> is required");
    }
    return { command, configPath, pr };
}

function printDiagnostics(diagnostics: Diagnostic[]): void {
    for (const diagnostic of diagnostics) {
        process.stdout.write(`${diagnostic.level}: ${diagnostic.message}\n`);
    }
}

async function main(): Promise<void> {
    const { command, configPath, pr } = parse(process.argv.slice(2));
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
    }
    if (result.diagnostics.some((d) => d.level === "error")) {
        process.exitCode = 1;
    }
}

main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
});
