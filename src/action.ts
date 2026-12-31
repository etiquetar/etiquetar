import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { createGhAdapter } from "./adapters/gh.js";
import { loadConfig } from "./config.js";
import { applyRelease, checkPr, formatPlan } from "./core/apply.js";

function input(name: string): string | undefined {
    return process.env[`INPUT_${name}`] || undefined;
}

function output(name: string, value: string): void {
    const file = process.env.GITHUB_OUTPUT;
    if (!file) {
        return;
    }
    const delimiter = `EOF_${Math.random().toString(36).slice(2)}`;
    appendFileSync(file, `${name}<<${delimiter}\n${value}\n${delimiter}\n`, "utf8");
}

async function main(): Promise<void> {
    const config = loadConfig(input("CONFIG") ?? "docs/etiquetar.yml");
    const adapter = createGhAdapter();
    const eventPath = process.env.GITHUB_EVENT_PATH;
    const event = eventPath
        ? (JSON.parse(readFileSync(eventPath, "utf8")) as Record<string, unknown>)
        : {};
    const pr = event.pull_request as Record<string, unknown> | undefined;
    const explicitPr = input("PR");
    let prNumber = explicitPr ? Number(explicitPr) : Number(pr?.number ?? event.number ?? 0);
    if (prNumber === 0 && event.ref === "refs/heads/main") {
        const sha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
        try {
            prNumber = Number(
                execFileSync(
                    "gh",
                    [
                        "pr",
                        "list",
                        "--state",
                        "merged",
                        "--search",
                        sha,
                        "--limit",
                        "1",
                        "--json",
                        "number",
                        "--jq",
                        ".[0].number // 0",
                    ],
                    { encoding: "utf8" },
                ).trim(),
            );
        } catch {
            prNumber = 0;
        }
    }
    const action = String(event.action ?? "apply");
    if (action === "closed" && pr?.merged !== true) {
        return;
    }
    const doctorFlag = input("DOCTOR") === "true";
    const dryRun = input("DRY_RUN") ? input("DRY_RUN") === "true" : undefined;
    const prComment = input("PR_COMMENT") ? input("PR_COMMENT") === "true" : undefined;

    if (prNumber === 0) {
        throw new Error("no pull request found for this event; set INPUT_PR or GH_TOKEN");
    }

    if ((action === "closed" && pr?.merged === true) || event.ref === "refs/heads/main") {
        const result = await applyRelease(config, adapter, prNumber, {
            doctor: doctorFlag,
            dry_run: dryRun,
            skipRelease: input("SKIP_RELEASE") === "true",
        });
        if (result.plan) {
            output("version", result.plan.version);
            output("tag", result.plan.tag);
            output("change", JSON.stringify(result.plan.change));
            output("released", String(result.plan.released && !result.skipped));
            process.stdout.write(`${formatPlan(result.plan)}\n`);
        }
        return;
    }

    const result = await checkPr(config, adapter, prNumber, {
        doctor: doctorFlag,
        prComment,
    });
    for (const diagnostic of result.diagnostics) {
        process.stdout.write(`${diagnostic.level}: ${diagnostic.message}\n`);
    }
    if (doctorFlag && result.diagnostics.some((d) => d.level === "error")) {
        process.exitCode = 1;
    }
}

main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
});
