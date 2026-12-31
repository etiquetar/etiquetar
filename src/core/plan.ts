import { nextVersion, type VersionChange } from "@etiquetar/etiquetar-semver";
import type { Config } from "../config.js";
import type { Change, Impact, Issue, PullRequest } from "./types.js";

const IMPACT_ORDER: readonly Impact[] = ["patch", "minor", "major"];
const ISSUE_FETCH_CONCURRENCY = 5;

/** Default label an owner/maintainer may apply to bypass a version change. */
export const DEFAULT_SKIP_LABEL = "skip-version";

export class VersionChangeError extends Error {
    override readonly name = "VersionChangeError";

    constructor(message: string) {
        super(message);
    }
}

export interface Signals {
    pr: PullRequest;
    issues: Issue[];
}

export interface ReleasePlan {
    current: string;
    version: string;
    tag: string;
    change: Change;
    sources: string[];
    labels: string[];
    released: boolean;
    notes: string;
}

export type Decision =
    | { kind: "change"; change: Change; sources: string[]; labels: string[] }
    | { kind: "skip" };

function normalize(labels: string[]): string[] {
    return labels.map((label) => label.toLowerCase());
}

function sourceLabels(source: "pr" | "issues", signals: Signals): string[] {
    return source === "pr"
        ? normalize(signals.pr.labels)
        : signals.issues.flatMap((issue) => normalize(issue.labels));
}

/**
 * Decide a single change from the first source (in policy order) that has at
 * least one impact or release label. Priority within a source:
 * major > minor > patch, then release format labels. Both require the
 * `release_at` minimum impact (no impact label counts as `patch`).
 *
 * With no decision and an authorized skip label, returns `skip`. Otherwise
 * throws VersionChangeError so the owner/maintainer must decide explicitly.
 */
export function decideChange(config: Config, signals: Signals, skipAuthorized: boolean): Decision {
    const { label, release, policies } = config.workflow;
    const impactLabels: Record<Impact, string> = {
        major: label.major.toLowerCase(),
        minor: label.minor.toLowerCase(),
        patch: label.patch.toLowerCase(),
    };
    const releaseLabels = Object.fromEntries(
        Object.entries(release.labels).map(([format, name]) => [format, name.toLowerCase()]),
    );
    const minimum = IMPACT_ORDER.indexOf(release.release_at ?? "patch");

    for (const source of policies.sources) {
        const labels = sourceLabels(source, signals);
        if (labels.length === 0) {
            continue;
        }
        let highest: Impact | undefined;
        for (const impact of IMPACT_ORDER) {
            if (labels.includes(impactLabels[impact])) {
                highest = impact;
            }
        }
        const impactRank = IMPACT_ORDER.indexOf(highest ?? "patch");
        if (impactRank < minimum) {
            continue;
        }
        if (highest) {
            return { kind: "change", change: { bump: highest }, sources: [source], labels };
        }
        const format = Object.keys(releaseLabels).find((name) =>
            labels.includes(releaseLabels[name]),
        );
        if (format) {
            return { kind: "change", change: { format }, sources: [source], labels };
        }
    }

    const skipLabel = policies.skip_version_label ?? DEFAULT_SKIP_LABEL;
    if (skipAuthorized && normalize(signals.pr.labels).includes(skipLabel.toLowerCase())) {
        return { kind: "skip" };
    }
    throw new VersionChangeError(
        `no impact or release label found in sources: ${policies.sources.join(", ")}. ` +
            `An owner or maintainer may add the '${skipLabel}' label to bypass versioning.`,
    );
}

/** Compute the full release plan, or undefined when the bypass was authorized. */
export function planRelease(
    config: Config,
    signals: Signals,
    current: string,
    skipAuthorized: boolean,
): ReleasePlan | undefined {
    const decision = decideChange(config, signals, skipAuthorized);
    if (decision.kind === "skip") {
        return undefined;
    }
    const change: VersionChange = decision.change as VersionChange;
    const version = nextVersion(current, change, config.version);
    const tag = `${config.workflow.policies.tag_prefix}${version}`;
    const lines = [`## ${signals.pr.title} (#${signals.pr.number})`];
    for (const issue of signals.issues) {
        lines.push(`- Closes #${issue.number}: ${issue.title}`);
    }
    return {
        current,
        version,
        tag,
        change: decision.change,
        sources: decision.sources,
        labels: decision.labels,
        released: true,
        notes: lines.join("\n"),
    };
}

/**
 * Collect issue signals closed by the PR, with bounded concurrency. A single
 * inaccessible or deleted issue is skipped rather than failing the whole plan.
 */
export async function collectIssues(
    pr: PullRequest,
    readIssue: (number: number) => Promise<Issue>,
): Promise<Issue[]> {
    const numbers = [...new Set(pr.closesIssues.filter((n) => Number.isInteger(n) && n > 0))];
    const results: Issue[] = [];
    for (let i = 0; i < numbers.length; i += ISSUE_FETCH_CONCURRENCY) {
        const batch = await Promise.allSettled(
            numbers.slice(i, i + ISSUE_FETCH_CONCURRENCY).map(readIssue),
        );
        for (const result of batch) {
            if (result.status === "fulfilled") {
                results.push(result.value);
            }
        }
    }
    return results;
}
