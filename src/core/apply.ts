import { packDist, runDistCommands } from "../adapters/gh.js";
import type { Config } from "../config.js";
import { doctor } from "./doctor.js";
import { applyVersionPatterns, prCommentBody, writeOutputs } from "./files.js";
import {
    collectIssues,
    DEFAULT_SKIP_LABEL,
    planRelease,
    type ReleasePlan,
    type Signals,
    VersionChangeError,
} from "./plan.js";
import type { PlatformAdapter } from "./types.js";

export interface ApplyResult {
    plan?: ReleasePlan;
    diagnostics: ReturnType<typeof doctor>;
    skipped: boolean;
}

/** Injectable side effects; defaults call the real filesystem/process helpers. */
export interface ApplyDeps {
    runDistCommands: typeof runDistCommands;
    packDist: typeof packDist;
    applyVersionPatterns: typeof applyVersionPatterns;
    writeOutputs: typeof writeOutputs;
}

const defaultDeps: ApplyDeps = {
    runDistCommands,
    packDist,
    applyVersionPatterns,
    writeOutputs,
};

/** Read-only diagnostics for an open PR; posts the generic checklist comment. */
export async function checkPr(
    config: Config,
    adapter: PlatformAdapter,
    prNumber: number,
    options: { doctor?: boolean; prComment?: boolean } = {},
): Promise<ApplyResult> {
    const diagnostics = doctor(config);
    if (options.doctor && diagnostics.some((d) => d.level === "error")) {
        return { diagnostics, skipped: true };
    }
    if (options.prComment ?? config.workflow.publish.pr_comment) {
        await adapter.postPrComment(
            prNumber,
            config.workflow.publish.pr_comment_marker,
            prCommentBody(config.workflow.publish.pr_comment_marker, config.workflow),
        );
    }
    return { diagnostics, skipped: false };
}

/** Full release flow for a merged PR. */
export async function applyRelease(
    config: Config,
    adapter: PlatformAdapter,
    prNumber: number,
    overrides: { dry_run?: boolean; doctor?: boolean; skipRelease?: boolean } = {},
    deps: ApplyDeps = defaultDeps,
): Promise<ApplyResult> {
    const diagnostics = doctor(config);
    if (overrides.doctor && diagnostics.some((d) => d.level === "error")) {
        return { diagnostics, skipped: true };
    }

    const pr = await adapter.getPullRequest(prNumber);
    const issues = await collectIssues(pr, (number) => adapter.getIssue(number));
    const signals: Signals = { pr, issues };

    const prefix = config.workflow.policies.tag_prefix;
    const latest = await adapter.getLatestTag(prefix);
    const current = latest?.name.slice(prefix.length) ?? "0.0.0";
    const skipLabel = config.workflow.policies.skip_version_label ?? DEFAULT_SKIP_LABEL;
    const skipAuthorized = (await adapter.isSkipAuthorized?.(prNumber, skipLabel)) ?? false;
    const { files, dist, publish } = config.workflow;
    const dryRun = overrides.dry_run ?? publish.dry_run;
    let plan: ReleasePlan | undefined;
    try {
        plan = planRelease(config, signals, current, skipAuthorized);
    } catch (error) {
        // In dry-run a missing version decision is informational, not fatal.
        if (!(dryRun && error instanceof VersionChangeError)) {
            throw error;
        }
    }

    if (!plan) {
        return { diagnostics, skipped: true };
    }

    const trace = deps.writeOutputs(files, plan);
    if (dryRun) {
        return { plan, diagnostics, skipped: true };
    }

    const changed = deps.applyVersionPatterns(files, plan.version);
    const toCommit = new Set([...changed, ...trace]);
    if (files.commit_changes && toCommit.size > 0) {
        await adapter.commitFiles([...toCommit], `chore: release ${plan.tag}`);
    }

    if (dist.command) {
        deps.runDistCommands(dist.command);
    }
    const assets: string[] = [];
    if (dist.dir) {
        assets.push(deps.packDist(dist.dir, plan.version));
    }

    const sha = await adapter.getHeadSha();
    if (publish.create_tag) {
        await adapter.createTag(plan.tag, sha);
    }
    if (publish.create_release && publish.create_tag && !overrides.skipRelease) {
        await adapter.createRelease({
            tag: plan.tag,
            name: plan.tag,
            notes: plan.notes,
            assets,
        });
    }
    return { plan, diagnostics, skipped: false };
}

/** Helper exposed for local tooling: prints the version decision as JSON. */
export function formatPlan(plan: ReleasePlan): string {
    return JSON.stringify(
        {
            current: plan.current,
            version: plan.version,
            tag: plan.tag,
            change: plan.change,
            sources: plan.sources,
            labels: plan.labels,
            released: plan.released,
        },
        null,
        4,
    );
}
