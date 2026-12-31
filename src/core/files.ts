import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { WorkflowConfig } from "../config.js";
import type { ReleasePlan } from "./plan.js";

function writeText(path: string, content: string): void {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content, "utf8");
}

function expand(template: string, version: string): string {
    return template.replaceAll("{version}", version);
}

/** Apply configured version patterns to workspace files. Returns changed paths. */
export function applyVersionPatterns(files: WorkflowConfig["files"], version: string): string[] {
    const managed = [files.decision_trace_file, files.release_notes_file, files.changelog_file];
    const changed: string[] = [];

    for (const pattern of files.version_patterns) {
        if (managed.includes(pattern.path)) {
            throw new Error(`version_patterns path '${pattern.path}' overlaps a managed output`);
        }
        const source = readFileSync(pattern.path, "utf8");
        const replacement = expand(pattern.replacement ?? pattern.pattern, version);
        let result: string;
        let matches = 0;

        if (pattern.mode === "literal") {
            result = source.replaceAll(expand(pattern.pattern, version), replacement);
            matches = source.split(expand(pattern.pattern, version)).length - 1;
        } else {
            const flags = `${pattern.flags}${pattern.replace_all ? "g" : ""}`;
            const regex = new RegExp(expand(pattern.pattern, version), flags);
            result = source.replace(regex, () => {
                matches++;
                return replacement;
            });
        }

        if (matches > pattern.max_matches) {
            throw new Error(
                `pattern for '${pattern.path}' matched ${matches} times (max ${pattern.max_matches})`,
            );
        }
        if (result !== source) {
            writeFileSync(pattern.path, result, "utf8");
            changed.push(pattern.path);
        }
    }
    return changed;
}

/** Write optional trace, notes and changelog files; return their paths. */
export function writeOutputs(files: WorkflowConfig["files"], plan: ReleasePlan): string[] {
    const written: string[] = [];
    if (files.decision_trace_file) {
        writeText(
            files.decision_trace_file,
            `${JSON.stringify(
                {
                    sources: plan.sources,
                    labels: plan.labels,
                    change: plan.change,
                    current: plan.current,
                    version: plan.version,
                    released: plan.released,
                },
                null,
                4,
            )}\n`,
        );
        written.push(files.decision_trace_file);
    }
    if (files.release_notes_file) {
        writeText(files.release_notes_file, `${plan.notes}\n`);
        written.push(files.release_notes_file);
    }
    if (files.changelog_file) {
        const previous = (() => {
            try {
                return readFileSync(files.changelog_file as string, "utf8");
            } catch {
                return "# Changelog\n";
            }
        })();
        const entry = `## ${plan.version}\n\n${plan.notes}\n`;
        const heading = /^# Changelog\s*\n/;
        const updated = heading.test(previous)
            ? previous.replace(heading, (match) => `${match}\n${entry}\n`)
            : `${entry}\n${previous}`;
        writeText(files.changelog_file, updated);
        written.push(files.changelog_file);
    }
    return written;
}

/** Generic checklist body for a PR comment. Never includes a version number. */
export function prCommentBody(marker: string, config: ConfigLike): string {
    const { label, policies } = config;
    return [
        marker,
        "## Etiquetar release summary",
        "",
        `Sources checked in order: ${policies.sources.map((s) => `\`${s}\``).join(", ")}.`,
        `Impact labels: \`${label.major}\` (major), \`${label.minor}\` (minor), \`${label.patch}\` (patch).`,
        "",
        "- [ ] Impact label on the PR or its referenced issues",
        "- [ ] Release authorized by `release_at` or a release label",
        "- [ ] Tag, Release and files will be created on merge",
    ].join("\n");
}

interface ConfigLike {
    label: WorkflowConfig["label"];
    policies: WorkflowConfig["policies"];
}
