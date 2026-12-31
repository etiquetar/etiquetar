import { nextVersion, type VersionChange } from "@etiquetar/etiquetar-semver";
import type { Config } from "../config.js";
import type { Change, Impact, Issue, PullRequest } from "./types.js";

const IMPACT_ORDER: readonly Impact[] = ["patch", "minor", "major"];
const ISSUE_FETCH_CONCURRENCY = 5;

/** Default label an owner/maintainer may apply to bypass a version change. */
export const DEFAULT_SKIP_LABEL = "skip-version";

/**
 * Why a version decision failed: no decision label was found (`missing`),
 * conflicting decision labels were found (`ambiguous`), or the deciding
 * label is below the `release_at` minimum (`below-minimum`).
 */
export type VersionChangeErrorReason = "missing" | "ambiguous" | "below-minimum";

export class VersionChangeError extends Error {
    override readonly name = "VersionChangeError";
    readonly reason: VersionChangeErrorReason;

    constructor(message: string, reason: VersionChangeErrorReason = "missing") {
        super(message);
        this.reason = reason;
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

function normalize(labels: string[]): string[] {
    return [...new Set(labels.map((label) => label.toLowerCase()))];
}

function sourceLabels(source: "pr" | "issues", signals: Signals): string[] {
    return source === "pr"
        ? normalize(signals.pr.labels)
        : normalize(signals.issues.flatMap((issue) => issue.labels));
}

/**
 * Decide a single change from the first source (in policy order) that has at
 * least one impact or release label. A source with more than one impact label,
 * more than one release format label, or both an impact and a format label is
 * ambiguous and throws VersionChangeError with reason `"ambiguous"` (before
 * `release_at` gating, without fallthrough, and regardless of an authorized
 * skip label) listing the source and all conflicting labels. Distinct matched
 * formats are counted (`formats.length`), so two formats sharing one label
 * value are still ambiguous. Otherwise the single impact or format label must
 * meet the `release_at` minimum impact (no impact label counts as `patch`).
 *
 * The first source with any decision label is terminal: if its single label
 * is below `release_at`, this throws VersionChangeError with reason
 * `"below-minimum"` naming the source, label and minimum instead of falling
 * through to later sources. Only a source with no decision label is skipped.
 * When `release_at` is `null`, an impact label never authorizes a release
 * (reason `"below-minimum"`; only release format labels authorize a release),
 * while a format label still decides.
 *
 * With no decision and an authorized skip label, returns `skip`. Otherwise
 * throws VersionChangeError with reason `"missing"` so the owner/maintainer
 * must decide explicitly.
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
    const minimum =
        release.release_at === null ? null : IMPACT_ORDER.indexOf(release.release_at);

    for (const source of policies.sources) {
        const labels = sourceLabels(source, signals);
        if (labels.length === 0) {
            continue;
        }
        const impacts = IMPACT_ORDER.filter((impact) => labels.includes(impactLabels[impact]));
        const formats = Object.keys(releaseLabels).filter((format) =>
            labels.includes(releaseLabels[format]),
        );
        if (impacts.length + formats.length === 0) {
            continue;
        }
        const impactHits = impacts.map((impact) => impactLabels[impact]);
        const formatHits = formats.map((format) => releaseLabels[format]);
        if (impacts.length + formats.length > 1) {
            const conflicts = [...new Set([...impactHits, ...formatHits])];
            throw new VersionChangeError(
                `ambiguous version labels in source '${source}': ${conflicts.join(", ")}`,
                "ambiguous",
            );
        }
        const impact = impacts[0];
        if (impact) {
            const hit = impactLabels[impact];
            if (release.release_at === null) {
                throw new VersionChangeError(
                    `version label in source '${source}': '${hit}' is below the release_at minimum 'null': ` +
                        `when release_at is null, only release format labels authorize a release`,
                    "below-minimum",
                );
            }
            if (minimum !== null && IMPACT_ORDER.indexOf(impact) < minimum) {
                throw new VersionChangeError(
                    `version label in source '${source}': '${hit}' is below the release_at minimum '${release.release_at}'`,
                    "below-minimum",
                );
            }
            return { kind: "change", change: { bump: impact }, sources: [source], labels };
        }
        const format = formats[0];
        if (format) {
            const hit = releaseLabels[format];
            if (minimum !== null && IMPACT_ORDER.indexOf("patch") < minimum) {
                throw new VersionChangeError(
                    `version label in source '${source}': '${hit}' is below the release_at minimum '${release.release_at}'`,
                    "below-minimum",
                );
            }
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
        "missing",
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
