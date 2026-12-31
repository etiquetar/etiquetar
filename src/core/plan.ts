import { nextVersion, type VersionChange } from "@etiquetar/etiquetar-semver";
import type { Config, Source } from "../config.js";
import type { Change, Impact, Issue, PullRequest } from "./types.js";

const IMPACT_ORDER: readonly Impact[] = ["patch", "minor", "major"];
const ISSUE_FETCH_CONCURRENCY = 5;

/**
 * Only the first 500 characters of the PR title are matched against
 * `pr_title` patterns (`title.slice(0, 500)`), bounding regex match cost on
 * arbitrarily long titles; matches beyond that prefix are ignored.
 */
export const PR_TITLE_MATCH_LIMIT = 500;

/** Default label an owner/maintainer may apply to bypass a version change. */
export const DEFAULT_SKIP_LABEL = "skip-version";

/**
 * Why a version decision failed: no decision hit was found in any source
 * (`missing`), conflicting decision hits were found in one source
 * (`ambiguous`), or the deciding hit is below the `release_at` minimum
 * (`below-minimum`).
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

interface SourceMatch {
    /** Evidence for the decision: normalized labels, or matched `pr_title` patterns (deduped). */
    labels: string[];
    impacts: Impact[];
    formats: string[];
    /** Conflict descriptions for an ambiguous match in this source. */
    conflicts: string[];
}

/**
 * Collect decision hits from one source. `pr_labels`/`issues_labels` match
 * impact and release-format label names against normalized labels (PR labels,
 * or flattened labels collected from the issues closed by the PR).
 * `pr_title` matches the PR title case-insensitively against the configured
 * per-impact patterns; its evidence labels are the matched pattern strings
 * (deduped) and it never yields release formats. Only the first
 * `PR_TITLE_MATCH_LIMIT` (500) characters of the title are tested.
 */
function matchSource(
    source: Source,
    signals: Signals,
    impactLabels: Record<Impact, string>,
    releaseLabels: Record<string, string>,
    prTitle: Record<Impact, string[]>,
): SourceMatch {
    if (source === "pr_title") {
        const impacts: Impact[] = [];
        const labels: string[] = [];
        const conflicts: string[] = [];
        const title = signals.pr.title.slice(0, PR_TITLE_MATCH_LIMIT);
        for (const impact of IMPACT_ORDER) {
            const matched = [...new Set(prTitle[impact] ?? [])].filter((pattern) =>
                new RegExp(pattern, "i").test(title),
            );
            if (matched.length > 0) {
                impacts.push(impact);
                for (const pattern of matched) {
                    if (!labels.includes(pattern)) {
                        labels.push(pattern);
                    }
                }
                conflicts.push(`${impact} (${matched.join(", ")})`);
            }
        }
        return { labels, impacts, formats: [], conflicts };
    }
    const labels =
        source === "pr_labels"
            ? normalize(signals.pr.labels)
            : normalize(signals.issues.flatMap((issue) => issue.labels));
    const impacts = IMPACT_ORDER.filter((impact) => labels.includes(impactLabels[impact]));
    const formats = Object.keys(releaseLabels).filter((format) =>
        labels.includes(releaseLabels[format]),
    );
    const conflicts = [
        ...new Set([
            ...impacts.map((impact) => impactLabels[impact]),
            ...formats.map((format) => releaseLabels[format]),
        ]),
    ];
    return { labels, impacts, formats, conflicts };
}

/**
 * Decide a single change from the first source (in policy order) that has at
 * least one decision hit: an impact or release-format label for
 * `pr_labels`/`issues_labels`, or a matching title pattern for `pr_title`
 * (see `matchSource`). A source with more than one distinct impact category,
 * more than one release format, or both an impact and a format hit is
 * ambiguous and throws VersionChangeError with reason `"ambiguous"` (before
 * `release_at` gating, without fallthrough, and regardless of an authorized
 * skip label) listing the source and all conflicts (label names, or for
 * `pr_title` each matched impact with its pattern(s)). Distinct matched
 * formats are counted (`formats.length`), so two formats sharing one label
 * value are still ambiguous. Otherwise the single impact or format hit must
 * meet the `release_at` minimum impact (no impact hit counts as `patch`).
 *
 * The first source with any decision hit is terminal: if its single hit is
 * below `release_at`, this throws VersionChangeError with reason
 * `"below-minimum"` naming the source, hit and minimum instead of falling
 * through to later sources. Only a source with no hit is skipped. When
 * `release_at` is `null`, an impact hit (label or `pr_title` pattern) never
 * authorizes a release (reason `"below-minimum"`; only release format labels
 * authorize a release), while a format label still decides.
 *
 * For `pr_title`, `Decision.labels` are the matched pattern strings
 * (evidence, deduped) and `Decision.sources` is `["pr_title"]`.
 *
 * With no decision and an authorized skip label, returns `skip`. With no
 * decision and `release_at: patch`, every merge releases a patch: returns a
 * patch change with `sources: ["release_at"]` and no labels. Otherwise throws
 * VersionChangeError with reason `"missing"`. An unauthorized skip label never
 * skips; it falls through to the rules above.
 */
export function decideChange(config: Config, signals: Signals, skipAuthorized: boolean): Decision {
    const { label, pr_title: prTitle, release, policies } = config.workflow;
    const impactLabels: Record<Impact, string> = {
        major: label.major.toLowerCase(),
        minor: label.minor.toLowerCase(),
        patch: label.patch.toLowerCase(),
    };
    const releaseLabels = Object.fromEntries(
        Object.entries(release.labels).map(([format, name]) => [format, name.toLowerCase()]),
    );
    const minimum = release.release_at === null ? null : IMPACT_ORDER.indexOf(release.release_at);

    for (const source of policies.sources) {
        const match = matchSource(source, signals, impactLabels, releaseLabels, prTitle);
        const { labels, impacts, formats } = match;
        if (impacts.length + formats.length === 0) {
            continue;
        }
        if (impacts.length + formats.length > 1) {
            throw new VersionChangeError(
                `ambiguous version labels in source '${source}': ${match.conflicts.join(", ")}`,
                "ambiguous",
            );
        }
        const impact = impacts[0];
        if (impact) {
            // For pr_title the evidence labels are the matched patterns for this impact.
            const hit = source === "pr_title" ? labels.join(", ") : impactLabels[impact];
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
    if (release.release_at === "patch") {
        return { kind: "change", change: { bump: "patch" }, sources: ["release_at"], labels: [] };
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
 * not-found issue is skipped rather than failing the whole plan; any other
 * failure (rate limit, auth, network, ...) is rethrown.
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
            } else {
                const message =
                    result.reason instanceof Error ? result.reason.message : String(result.reason);
                if (!/not found|HTTP 404|Could not resolve/i.test(message)) {
                    throw result.reason;
                }
            }
        }
    }
    return results;
}
