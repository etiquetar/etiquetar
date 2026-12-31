#!/usr/bin/env node
import { createGhAdapter } from "./adapters/gh.js";
import { loadConfig } from "./config.js";
import { applyRelease, formatPlan } from "./core/apply.js";
import { doctor } from "./core/doctor.js";

type Command = "doctor" | "plan" | "apply";

function parse(argv: string[]): { command: Command; configPath: string; pr: number } {
    const [command, ...rest] = argv;
    if (command !== "doctor" && command !== "plan" && command !== "apply") {
        throw new Error("usage: etiquetar <doctor|plan|apply> --pr <number> [--config <path>]");
    }
    let configPath = "docs/etiquetar.yml";
    let pr = 0;
    for (let i = 0; i < rest.length; i++) {
        if (rest[i] === "--config") {
            configPath = rest[++i];
        } else if (rest[i] === "--pr") {
            pr = Number(rest[++i]);
        } else {
            throw new Error(`unexpected argument '${rest[i]}'`);
        }
    }
    if (command !== "doctor" && (!pr || !Number.isInteger(pr))) {
        throw new Error("--pr <number> is required");
    }
    return { command, configPath, pr };
}

async function main(): Promise<void> {
    const { command, configPath, pr } = parse(process.argv.slice(2));
    const config = loadConfig(configPath);

    if (command === "doctor") {
        for (const diagnostic of doctor(config)) {
            process.stdout.write(`${diagnostic.level}: ${diagnostic.message}\n`);
        }
        return;
    }
    const adapter = createGhAdapter();
    if (command === "plan") {
        const result = await applyRelease(config, adapter, pr, {
            dry_run: true,
            doctor: true,
        });
        if (result.plan) {
            process.stdout.write(`${formatPlan(result.plan)}\n`);
        }
        return;
    }
    const result = await applyRelease(config, adapter, pr, { doctor: true });
    if (result.plan) {
        process.stdout.write(`${formatPlan(result.plan)}\n`);
    }
}

main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
});
