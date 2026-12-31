import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { packDist, repositorySlug, runDistCommands } from "../adapters/gh.js";
import type { Config } from "../config.js";
import { doctor } from "./doctor.js";
import {
    applyVersionPatterns,
    type ChangelogContext,
    managedOutputs,
    planSummary,
    prCommentBody,
    writeOutputs,
} from "./files.js";
import {
    collectIssues,
    DEFAULT_SKIP_LABEL,
    planRelease,
    type ReleasePlan,
    type Signals,
    VersionChangeError,
} from "./plan.js";
import type { PlatformAdapter, PullRequest } from "./types.js";

export type SkipReason = "doctor" | "skip-label" | "dry-run" | "already-released";

export interface ApplyResult {
    plan?: ReleasePlan;
    diagnostics: ReturnType<typeof doctor>;
    skipped: boolean;
    skipReason?: SkipReason;
    /** Why no plan was produced, when the decision was missing (dry-run only). */
    reason?: string;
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

function currentVersion(latestName: string | undefined, prefix: string): string {
    if (!latestName) {
        return "0.0.0";
    }
    if (!latestName.startsWith(prefix)) {
        throw new Error(`latest tag '${latestName}' does not start with tag_prefix '${prefix}'`);
    }
    return latestName.slice(prefix.length);
}

/** Snapshot every file apply may write before commit; absent files map to null. */
function snapshotFiles(files: Config["workflow"]["files"]): Map<string, string | null> {
    const paths = new Set<string>([
        ...files.version_patterns.map((pattern) => pattern.path),
        ...managedOutputs(files),
    ]);
    const snapshot = new Map<string, string | null>();
    for (const path of paths) {
        try {
            snapshot.set(path, readFileSync(path, "utf8"));
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === "ENOENT") {
                snapshot.set(path, null);
            } else {
                throw error;
            }
        }
    }
    return snapshot;
}

/** Best-effort restore of a snapshot; never masks the error that triggered it. */
function restoreSnapshot(snapshot: Map<string, string | null>): void {
    for (const [path, content] of snapshot) {
        try {
            if (content === null) {
                rmSync(path, { force: true });
            } else {
                mkdirSync(dirname(path), { recursive: true });
                writeFileSync(path, content, "utf8");
            }
        } catch {
            // Keep restoring the remaining files; the original error wins.
        }
    }
}

/** Release link and deterministic dist asset name for the changelog footer. */
async function changelogContext(
    config: Config,
    plan: ReleasePlan,
    pr: PullRequest,
    adapter: PlatformAdapter,
): Promise<ChangelogContext> {
    const slug = repositorySlug();
    const releaseUrl = slug
        ? `https://github.com/${slug}/releases/tag/${encodeURIComponent(plan.tag)}`
        : undefined;
    const distDir = config.workflow.dist.dir;
    const assets = distDir ? [`dist-${plan.version}-${basename(distDir)}.tar.gz`] : [];
    const commits = plan.sources.includes("release_at")
        ? []
        : ((await adapter.getPrCommits?.(pr.number)) ?? []);
    // On a squash merge the PR's single commit has no messageBody in
    // `gh pr view --json commits`; the PR body is the squash commit's message.
    const squashBody = commits.length === 1 ? pr.body?.trim() || undefined : undefined;
    const entries = commits.map((commit) => ({
        commitTitle: commit.messageHeadline,
        commitUrl: slug ? `https://github.com/${slug}/commit/${commit.sha}` : undefined,
        commitMsg: commit.messageBody?.trim() || squashBody,
        prNumber: pr.number,
    }));
    if (entries.length === 0 && !plan.sources.includes("release_at") && pr.title) {
        entries.push({
            commitTitle: pr.title,
            commitUrl: slug ? `https://github.com/${slug}/pull/${pr.number}` : undefined,
            commitMsg: undefined,
            prNumber: pr.number,
        });
    }
    return { releaseUrl, assets, entries };
}

/** Read-only diagnostics for an open PR; posts the generic checklist comment. */
export async function checkPr(
    config: Config,
    adapter: PlatformAdapter,
    prNumber: number,
    options: { doctor?: boolean; prComment?: boolean } = {},
): Promise<ApplyResult> {
    const diagnostics = doctor(config);
    if (options.doctor && diagnostics.some((d) => d.level === "error")) {
        return { diagnostics, skipped: true, skipReason: "doctor" };
    }
    if (options.prComment ?? config.workflow.publish.pr_comment) {
        const preview = await previewLines(config, adapter, prNumber);
        await adapter.postPrComment(
            prNumber,
            config.workflow.publish.pr_comment_marker,
            prCommentBody(config.workflow.publish.pr_comment_marker, config.workflow, preview),
        );
    }
    return { diagnostics, skipped: false };
}

/** Read-only preview of the release decision for an open PR; never throws. */
async function previewLines(
    config: Config,
    adapter: PlatformAdapter,
    prNumber: number,
): Promise<string[]> {
    const { policies } = config.workflow;
    try {
        const pr = await adapter.getPullRequest(prNumber);
        const issues = policies.sources.includes("issues_labels")
            ? await collectIssues(pr, (number) => adapter.getIssue(number))
            : [];
        const prefix = policies.tag_prefix;
        const latest = await adapter.getLatestTag(prefix);
        const current = currentVersion(latest?.name, prefix);
        const skipLabel = policies.skip_version_label ?? DEFAULT_SKIP_LABEL;
        const skipAuthorized = await adapter.isSkipAuthorized(prNumber, skipLabel);
        const plan = planRelease(config, { pr, issues }, current, skipAuthorized);
        if (!plan) {
            return ["Preview: authorized skip-version, no release would be created."];
        }
        const change = "bump" in plan.change ? plan.change.bump : plan.change.format;
        return [
            `Preview (not a promise): would release \`${plan.tag}\` (${change}) decided by ${plan.sources.join(", ")}.`,
        ];
    } catch (error) {
        if (error instanceof VersionChangeError) {
            return [`Preview: no release decision yet. ${error.message}`];
        }
        const message = error instanceof Error ? error.message : String(error);
        return [`Preview unavailable: ${message}`];
    }
}

/** Full release flow for a merged PR (or any PR when `dry_run` is set). */
export async function applyRelease(
    config: Config,
    adapter: PlatformAdapter,
    prNumber: number,
    overrides: { dry_run?: boolean; doctor?: boolean; skipRelease?: boolean } = {},
    deps: ApplyDeps = defaultDeps,
): Promise<ApplyResult> {
    const { files, dist, publish, policies } = config.workflow;
    const dryRun = overrides.dry_run ?? publish.dry_run;
    const diagnostics = doctor(config);
    const releaseInvariantBroken = publish.create_release && !publish.create_tag;
    if (releaseInvariantBroken || diagnostics.some((d) => d.level === "error")) {
        return { diagnostics, skipped: true, skipReason: "doctor" };
    }

    const pr = await adapter.getPullRequest(prNumber);
    if (!pr.merged && !dryRun) {
        throw new Error(`PR #${prNumber} is not merged; applyRelease requires a merged PR`);
    }
    const issues = policies.sources.includes("issues_labels")
        ? await collectIssues(pr, (number) => adapter.getIssue(number))
        : [];
    const signals: Signals = { pr, issues };

    const prefix = policies.tag_prefix;
    const latest = await adapter.getLatestTag(prefix);
    // Reused for the tag below unless a bump commit moves HEAD.
    let headSha = latest ? await adapter.getHeadSha() : undefined;
    if (
        latest &&
        (latest.sha === headSha ||
            (pr.mergeSha !== undefined &&
                (await adapter.isAncestor?.(pr.mergeSha, latest.sha)) === true))
    ) {
        return { diagnostics, skipped: true, skipReason: "already-released" };
    }
    const current = currentVersion(latest?.name, prefix);
    const skipLabel = policies.skip_version_label ?? DEFAULT_SKIP_LABEL;
    const skipAuthorized = await adapter.isSkipAuthorized(prNumber, skipLabel);
    let plan: ReleasePlan | undefined;
    let missingReason: string | undefined;
    try {
        plan = planRelease(config, signals, current, skipAuthorized);
    } catch (error) {
        if (error instanceof VersionChangeError) {
            if (!dryRun || error.reason !== "missing") {
                throw error;
            }
            missingReason = error.message;
        } else {
            if (latest) {
                const detail = error instanceof Error ? error.message : String(error);
                throw new Error(
                    `invalid latest tag '${latest.name}' for tag_prefix '${prefix}': ${detail}`,
                );
            }
            throw error;
        }
    }

    if (!plan) {
        return {
            diagnostics,
            skipped: true,
            skipReason: missingReason ? "dry-run" : "skip-label",
            reason: missingReason,
        };
    }

    const willRelease = publish.create_release && publish.create_tag && !overrides.skipRelease;
    const effectivePlan: ReleasePlan = { ...plan, released: willRelease };

    // Managed outputs follow the same write policy as version patterns: only
    // written when changes are actually committed (never in dry-run, which
    // also skips the rollback snapshot).
    const write = files.apply_changes && !dryRun;
    const assets: string[] = [];
    let changed: string[] = [];
    let trace: string[] = [];
    let snapshot: Map<string, string | null> | undefined;
    try {
        snapshot = write ? snapshotFiles(files) : undefined;
        changed = write ? deps.applyVersionPatterns(files, plan.version) : [];
        trace = write
            ? deps.writeOutputs(
                  files,
                  effectivePlan,
                  await changelogContext(config, effectivePlan, pr, adapter),
              )
            : [];
        if (dryRun) {
            return { plan: effectivePlan, diagnostics, skipped: true, skipReason: "dry-run" };
        }

        // Build and pack dist assets before committing, so a dist failure does not
        // leave a pushed version-bump commit without its tag/release.
        if (willRelease) {
            if (dist.command) {
                deps.runDistCommands(dist.command);
            }
            if (dist.dir) {
                assets.push(deps.packDist(dist.dir, plan.version));
            }
        }
    } catch (error) {
        // Any failure before commitFiles rolls the written files back and
        // deletes newly created ones; the original error is rethrown.
        if (snapshot) {
            restoreSnapshot(snapshot);
        }
        throw error;
    }

    const toCommit = new Set([...changed, ...trace]);
    if (files.apply_changes && toCommit.size > 0) {
        try {
            await adapter.commitFiles([...toCommit], `chore: release ${plan.tag}`);
            headSha = undefined;
        } catch (error) {
            // A commit/push failure must not leave the bumped files on disk:
            // restore the pre-write snapshot (best-effort) and rethrow.
            if (snapshot) {
                restoreSnapshot(snapshot);
            }
            throw error;
        }
    }

    if (publish.create_tag) {
        await adapter.createTag(plan.tag, headSha ?? (await adapter.getHeadSha()));
    }
    if (willRelease) {
        await adapter.createRelease({
            tag: plan.tag,
            name: plan.tag,
            notes: plan.notes,
            assets,
            prerelease: plan.version.includes("-"),
        });
    }
    return { plan: effectivePlan, diagnostics, skipped: false };
}

/** Helper exposed for local tooling: prints the version decision as JSON. */
export function formatPlan(plan: ReleasePlan): string {
    return JSON.stringify(planSummary(plan), null, 4);
}
