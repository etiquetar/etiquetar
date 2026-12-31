import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
import { createGhAdapter } from "./adapters/gh.js";
import { loadConfig } from "./config.js";
import { applyRelease, checkPr, formatPlan } from "./core/apply.js";
import type { Diagnostic } from "./core/doctor.js";

function input(name: string): string | undefined {
    return process.env[`INPUT_${name}`] || undefined;
}

function boolInput(name: string): boolean | undefined {
    const value = input(name);
    if (value === undefined) {
        return undefined;
    }
    const normalized = value.trim().toLowerCase();
    if (normalized === "true") {
        return true;
    }
    if (normalized === "false") {
        return false;
    }
    throw new Error(`invalid INPUT_${name} '${value}'; expected 'true' or 'false'`);
}

function output(name: string, value: string): void {
    const file = process.env.GITHUB_OUTPUT;
    if (!file) {
        return;
    }
    const delimiter = `EOF_${randomUUID()}`;
    if (value.includes(`\n${delimiter}\n`)) {
        throw new Error(`output '${name}' contains the generated delimiter`);
    }
    appendFileSync(file, `${name}<<${delimiter}\n${value}\n${delimiter}\n`, "utf8");
}

function printDiagnostics(diagnostics: Diagnostic[]): void {
    for (const diagnostic of diagnostics) {
        process.stdout.write(`${diagnostic.level}: ${diagnostic.message}\n`);
    }
}

function eventName(): string {
    return process.env.GITHUB_EVENT_NAME ?? "";
}

function isReleaseEvent(name: string, event: Record<string, unknown>): boolean {
    if (name === "push" || name === "workflow_dispatch") {
        return true;
    }
    // Local runs may omit GITHUB_EVENT_NAME; fall back to the event payload.
    return name === "" && event.ref === "refs/heads/main";
}

function isPullRequestEvent(name: string, event: Record<string, unknown>): boolean {
    if (name === "pull_request" || name === "pull_request_target") {
        return true;
    }
    return name === "" && Boolean(event.pull_request);
}

function findMergedPrBySha(): number {
    const sha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    try {
        return Number(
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
        return 0;
    }
}

function parsePrNumber(value: string | undefined): number {
    if (value === undefined) {
        return 0;
    }
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 0;
}

function resolvePrNumber(
    event: Record<string, unknown>,
    explicitPr: string | undefined,
    name: string,
): number {
    if (explicitPr !== undefined) {
        const parsed = Number(explicitPr);
        if (!Number.isSafeInteger(parsed) || parsed <= 0) {
            throw new Error(`invalid INPUT_PR '${explicitPr}'; expected a positive integer`);
        }
        return parsed;
    }
    const pr = event.pull_request as Record<string, unknown> | undefined;
    const fromEvent = parsePrNumber((pr?.number ?? event.number)?.toString());
    if (fromEvent > 0) {
        return fromEvent;
    }
    // workflow_dispatch is a release event without a PR payload; fall back
    // to the merged PR for HEAD, as push to main does.
    if (
        name === "workflow_dispatch" ||
        ((name === "push" || name === "") && event.ref === "refs/heads/main")
    ) {
        return findMergedPrBySha();
    }
    return 0;
}

async function main(): Promise<void> {
    const config = loadConfig(input("CONFIG") ?? "docs/etiquetar.yml");
    const adapter = createGhAdapter();
    const eventPath = process.env.GITHUB_EVENT_PATH;
    const event = eventPath
        ? (JSON.parse(readFileSync(eventPath, "utf8")) as Record<string, unknown>)
        : {};
    const name = eventName();
    const pr = event.pull_request as Record<string, unknown> | undefined;
    const releaseEvent = isReleaseEvent(name, event);
    const prEvent = isPullRequestEvent(name, event);
    if (!releaseEvent && !prEvent) {
        throw new Error(`unsupported GITHUB_EVENT_NAME '${name}'`);
    }

    const action = String(event.action ?? (prEvent ? "opened" : "apply"));
    if (prEvent && action === "closed" && pr?.merged !== true) {
        process.stdout.write("PR closed without merge; skipping\n");
        return;
    }

    const prNumber = resolvePrNumber(event, input("PR"), name);
    if (prNumber === 0) {
        throw new Error(
            releaseEvent
                ? "no merged pull request found for this event; set INPUT_PR or GH_TOKEN"
                : "no pull request found for this event; set INPUT_PR or GH_TOKEN",
        );
    }

    const doctorFlag = boolInput("DOCTOR");
    const dryRun = boolInput("DRY_RUN");
    const prComment = boolInput("PR_COMMENT");

    if (releaseEvent || (prEvent && action === "closed" && pr?.merged === true)) {
        const result = await applyRelease(config, adapter, prNumber, {
            doctor: doctorFlag,
            dry_run: dryRun,
            skipRelease: boolInput("SKIP_RELEASE"),
        });
        printDiagnostics(result.diagnostics);
        if (result.plan) {
            output("version", result.plan.version);
            output("tag", result.plan.tag);
            output("change", JSON.stringify(result.plan.change));
            output("released", String(result.plan.released && !result.skipped));
            process.stdout.write(`${formatPlan(result.plan)}\n`);
        }
        if (doctorFlag && result.diagnostics.some((d) => d.level === "error")) {
            process.exitCode = 1;
        }
        return;
    }

    const result = await checkPr(config, adapter, prNumber, {
        doctor: doctorFlag,
        prComment,
    });
    printDiagnostics(result.diagnostics);
    if (doctorFlag && result.diagnostics.some((d) => d.level === "error")) {
        process.exitCode = 1;
    }
}

main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
});
