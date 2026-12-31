import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { Source, WorkflowConfig } from "../config.js";
import { DEFAULT_SKIP_LABEL, type ReleasePlan } from "./plan.js";

function writeText(path: string, content: string): void {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content, "utf8");
}

function expand(template: string, version: string): string {
    return template.replaceAll("{version}", version);
}

function escapeRegExp(value: string): string {
    return value.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function expandRegexp(template: string, version: string): string {
    return expand(template, escapeRegExp(version));
}

/** Paths owned by writeOutputs, which version_patterns must not touch. */
export function managedOutputs(files: WorkflowConfig["files"]): string[] {
    return [files.decision_trace_file, files.release_notes_file, files.changelog_file].filter(
        (path): path is string => Boolean(path),
    );
}

/** Return errors for version_patterns that overlap managed outputs or have invalid flags. */
export function validateVersionPatterns(files: WorkflowConfig["files"]): string[] {
    const resolvedManaged = managedOutputs(files).map((path) => resolve(path));
    const errors: string[] = [];
    if (new Set(resolvedManaged).size !== resolvedManaged.length) {
        errors.push("managed outputs must be distinct");
    }
    for (const pattern of files.version_patterns) {
        if (resolvedManaged.includes(resolve(pattern.path))) {
            errors.push(`version_patterns path '${pattern.path}' overlaps a managed output`);
        }
        if (pattern.mode === "regexp") {
            const flags = patternFlags(pattern.replace_all, pattern.flags);
            try {
                new RegExp(expandRegexp(pattern.pattern, "0.0.0"), flags);
            } catch {
                errors.push(`invalid regexp in '${pattern.path}'`);
            }
        }
    }
    return errors;
}

function patternFlags(replaceAll: boolean, flags: string): string {
    const unique = new Set(flags.replaceAll("g", "").split(""));
    if (replaceAll) {
        unique.add("g");
    }
    return [...unique].join("");
}

/** Shared JSON summary of a release plan for traces and local tooling. */
export function planSummary(plan: ReleasePlan): Record<string, unknown> {
    return {
        sources: plan.sources,
        labels: plan.labels,
        change: plan.change,
        current: plan.current,
        version: plan.version,
        released: plan.released,
    };
}

/** Apply configured version patterns to workspace files. Returns changed paths. */
export function applyVersionPatterns(files: WorkflowConfig["files"], version: string): string[] {
    const managed = new Set(managedOutputs(files).map((path) => resolve(path)));
    // First-seen spelling per resolved path, in order of first intermediate
    // edit; filtered against the originals at the end so a pattern chain
    // that cancels itself out is neither written nor reported.
    const changedPaths = new Map<string, string>();
    // Staged by resolved path so equivalent spellings (`package.json`,
    // `./package.json`, `sub/../package.json`) share one buffer: later
    // patterns chain on earlier edits instead of re-reading the file.
    const staged = new Map<string, string>();
    const originals = new Map<string, string>();

    for (const pattern of files.version_patterns) {
        const key = resolve(pattern.path);
        if (managed.has(key)) {
            throw new Error(`version_patterns path '${pattern.path}' overlaps a managed output`);
        }
        let source = staged.get(key);
        if (source === undefined) {
            source = readFileSync(key, "utf8");
            originals.set(key, source);
        }
        const template =
            pattern.replacement ?? (pattern.mode === "literal" ? "{version}" : pattern.pattern);
        const replacement = expand(template, version);
        let result: string;
        let matches = 0;

        if (pattern.mode === "literal") {
            const needle = expand(pattern.pattern, version);
            if (needle.length === 0) {
                matches = 0;
                result = source;
            } else if (pattern.replace_all) {
                matches = source.split(needle).length - 1;
                result = source.replaceAll(needle, () => replacement);
            } else {
                matches = source.includes(needle) ? 1 : 0;
                result = source.replace(needle, () => replacement);
            }
        } else {
            const flags = patternFlags(pattern.replace_all, pattern.flags);
            const regex = new RegExp(expandRegexp(pattern.pattern, version), flags);
            result = source.replace(regex, () => {
                matches++;
                return replacement;
            });
        }

        if (matches < pattern.min_matches) {
            throw new Error(
                `pattern for '${pattern.path}' matched ${matches} times (min ${pattern.min_matches})`,
            );
        }
        if (matches > pattern.max_matches) {
            throw new Error(
                `pattern for '${pattern.path}' matched ${matches} times (max ${pattern.max_matches})`,
            );
        }
        if (result !== source) {
            staged.set(key, result);
            if (!changedPaths.has(key)) {
                changedPaths.set(key, pattern.path);
            }
        }
    }

    for (const [path, content] of staged) {
        if (originals.get(path) !== content) {
            writeFileSync(path, content, "utf8");
        }
    }
    return [...changedPaths]
        .filter(([key]) => staged.get(key) !== originals.get(key))
        .map(([, path]) => path);
}

function readChangelog(path: string): string {
    try {
        return readFileSync(path, "utf8");
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            return "# Changelog\n";
        }
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`failed to read changelog '${path}': ${message}`, { cause: error });
    }
}

/** One PR/commit line rendered by `changelog_entry_template`. */
export interface ChangelogEntry {
    commitTitle: string;
    commitUrl?: string;
    commitMsg?: string;
    prNumber?: number;
}

/** Optional release context for a changelog entry. */
export interface ChangelogContext {
    /** Link to the GitHub Release for this version, when known. */
    releaseUrl?: string;
    /** Filenames of the assets attached to the Release. */
    assets?: string[];
    /** PR/commit entries; falls back to the release notes when empty. */
    entries?: ChangelogEntry[];
    /** Templates from `files`, with the schema defaults as fallback. */
    titleTemplate?: string;
    entryTemplate?: string;
}

function renderTemplate(template: string, values: Record<string, string | undefined>): string {
    // Replace placeholders in one pass over the template and store values in a
    // side table, so a commit body containing `{commit_title}` is never
    // re-expanded. Multiline values are indented to the placeholder's column.
    const parts: string[] = [];
    let cursor = 0;
    for (const match of template.matchAll(/\{([a-z_]+)\}/g)) {
        const key = match[1];
        const start = match.index ?? 0;
        const lineStart = template.lastIndexOf("\n", start - 1) + 1;
        const prefix = template.slice(lineStart, start);
        parts.push(template.slice(cursor, start));
        const value = values[key] ?? "";
        if (value.includes("\n")) {
            // Markdown parsers and formatters expect 4 spaces for a nested block.
            parts.push(`    ${value.split("\n").join("\n    ")}`);
        } else {
            parts.push(value);
        }
        cursor = start + match[0].length;
    }
    parts.push(template.slice(cursor));
    return parts
        .join("")
        .split("\n")
        .filter((line) => line.trim().length > 0)
        .join("\n");
}

/** Insert a version entry once, right after the `# Changelog` heading if present. */
function prependChangelogEntry(
    previous: string,
    version: string,
    notes: string,
    context: ChangelogContext = {},
): string {
    const bom = previous.startsWith("\uFEFF") ? "\uFEFF" : "";
    const body = bom ? previous.slice(bom.length) : previous;
    const eol = body.includes("\r\n") ? "\r\n" : "\n";
    const existing = new RegExp(
        `^## (?:\\[)?${escapeRegExp(version)}(?:\\])?(?:\\(|$|\\r?\\n)`,
        "m",
    );
    if (existing.test(body)) {
        return previous;
    }
    const titleTemplate = context.titleTemplate ?? "## [{version}]({release_url})";
    const title = context.releaseUrl
        ? renderTemplate(titleTemplate, { version, release_url: context.releaseUrl })
        : `## ${version}`;
    const entryTemplate = context.entryTemplate ?? "- [{commit_title}]({commit_url})\n{commit_msg}";
    const bodyText =
        context.entries && context.entries.length > 0
            ? context.entries
                  .map((entry) =>
                      renderTemplate(entryTemplate, {
                          commit_title: entry.commitTitle,
                          commit_url: entry.commitUrl,
                          commit_msg: entry.commitMsg,
                          pr_number: entry.prNumber?.toString(),
                      }),
                  )
                  .join(`${eol}${eol}`)
            : notes
                  .replace(/\r\n|\r/g, "\n")
                  .split("\n")
                  .join(eol)
                  .replace(/^## (.+)$/gm, "- $1");
    const footer = [
        context.releaseUrl ? `- Release: [${version}](${context.releaseUrl})` : "",
        ...(context.assets ?? []).map((asset) => `- Dist: ${asset}`),
    ].filter(Boolean);
    const entryLines = [title, "", bodyText, ...(footer.length > 0 ? ["", ...footer] : [])];
    const entry = `${entryLines.join(eol)}${eol}`;
    const heading = /^# Changelog[ \t]*(?:\r\n|\n|$)/;
    const match = body.match(heading);
    if (match) {
        const rest = body.slice(match[0].length).replace(/^(?:\r\n|\n)+/, "");
        return `${bom}${match[0].trimEnd()}${eol}${eol}${entry}${rest ? `${eol}${rest}` : ""}`;
    }
    return `${bom}${entry}${eol}${body}`;
}

/** Write optional trace, notes and changelog files; return their paths. */
export function writeOutputs(
    files: WorkflowConfig["files"],
    plan: ReleasePlan,
    context: ChangelogContext = {},
): string[] {
    const written: string[] = [];
    if (files.decision_trace_file) {
        writeText(files.decision_trace_file, `${JSON.stringify(planSummary(plan), null, 4)}\n`);
        written.push(files.decision_trace_file);
    }
    if (files.release_notes_file) {
        writeText(files.release_notes_file, `${plan.notes}\n`);
        written.push(files.release_notes_file);
    }
    if (files.changelog_file) {
        const previous = readChangelog(files.changelog_file);
        const updated = prependChangelogEntry(previous, plan.version, plan.notes, {
            ...context,
            titleTemplate: files.changelog_title_template,
            entryTemplate: files.changelog_entry_template,
        });
        writeText(files.changelog_file, updated);
        written.push(files.changelog_file);
    }
    return written;
}

function sourceChecklistItem(source: Source, impactLabels: string): string {
    if (source === "pr_title") {
        return "- [ ] PR title matches a `pr_title` pattern for the intended impact (major, minor or patch)";
    }
    if (source === "pr_labels") {
        return `- [ ] Impact or release label on the PR itself (\`pr_labels\`): ${impactLabels}`;
    }
    return `- [ ] Impact or release label on a referenced issue closed by this PR (\`issues_labels\`): ${impactLabels}`;
}

/** Source-aware checklist body for a PR comment. Never includes a version number. */
export function prCommentBody(marker: string, config: ConfigLike, preview: string[] = []): string {
    const { label, policies } = config;
    const skipLabel = policies.skip_version_label ?? DEFAULT_SKIP_LABEL;
    const impactLabels = `\`${label.major}\` (major), \`${label.minor}\` (minor), \`${label.patch}\` (patch)`;
    return [
        marker,
        "## Etiquetar release summary",
        "",
        `Sources checked in order: ${policies.sources.map((s) => `\`${s}\``).join(", ")}.`,
        `Impact labels: ${impactLabels}.`,
        ...(preview.length > 0 ? ["", ...preview] : []),
        "",
        ...policies.sources.map((source) => sourceChecklistItem(source, impactLabels)),
        "- [ ] Release authorized by `release_at` or a release label",
        "- [ ] Tag, Release and files will be created on merge",
        `- [ ] Authorized skip: the \`${skipLabel}\` label on the PR, applied by an owner or maintainer, bypasses versioning when no source decides`,
    ].join("\n");
}

interface ConfigLike {
    label: WorkflowConfig["label"];
    policies: WorkflowConfig["policies"];
}
