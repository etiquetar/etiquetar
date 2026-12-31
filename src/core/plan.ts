import { nextVersion, type VersionChange } from "@etiquetar/etiquetar-semver";
import type { Config } from "../config.js";
import type { Change, Impact, Issue, PullRequest } from "./types.js";

const IMPACT_ORDER: readonly Impact[] = ["patch", "minor", "major"];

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
    { kind: "change"; change: Change; sources: string[]; labels: string[] } | { kind: "skip" };

function closedIssueNumbers(pr: PullRequest): number[] {
    const found = new Set<number>();
    for (const match of pr.body.matchAll(
        /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d+)/gi,
    )) {
        found.add(Number(match[1]));
    }
    return [...found];
}

function normalize(labels: string[]): string[] {
    return labels.map((label) => label.toLowerCase());
}

/**
 * Decide a single change from the first source (in policy order) that has at
 * least one impact or release label. Priority within a source:
 * major > minor > patch, then release format labels.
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
    const sources: Record<(typeof policies.sources)[number], string[]> = {
        pr: normalize(signals.pr.labels),
        issues: signals.issues.flatMap((issue) => normalize(issue.labels)),
    };

    for (const source of policies.sources) {
        const labels = sources[source];
        if (labels.length === 0) {
            continue;
        }
        const impacts = IMPACT_ORDER.filter((impact) => labels.includes(impactLabels[impact]));
        const format = Object.keys(releaseLabels).find((name) =>
            labels.includes(releaseLabels[name]),
        );
        const highest = impacts.at(-1);
        const minimum = IMPACT_ORDER.indexOf(release.release_at ?? "patch");

        if (format) {
            return { kind: "change", change: { format }, sources: [source], labels };
        }
        if (highest && IMPACT_ORDER.indexOf(highest) >= minimum) {
            return { kind: "change", change: { bump: highest }, sources: [source], labels };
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

/** Collect issue signals referenced by the PR, using the platform reader. */
export async function collectIssues(
    pr: PullRequest,
    readIssue: (number: number) => Promise<Issue>,
): Promise<Issue[]> {
    const numbers = [...new Set([...closedIssueNumbers(pr), ...pr.closesIssues])];
    return Promise.all(numbers.map(readIssue));
}
