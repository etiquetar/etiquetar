import { readFileSync } from "node:fs";
import { type VersionConfig, writeConfig } from "@etiquetar/etiquetar-semver";
import { parse as parseYaml } from "yaml";
import { z } from "zod";

const impact = z.enum(["major", "minor", "patch"]);

export type Source = "pr_title" | "pr_labels" | "issues_labels";

/** Decision source; legacy `pr`/`issues` aliases normalize to canonical names. */
const source = z
    .enum(["pr_title", "pr_labels", "issues_labels", "pr", "issues"])
    .transform(
        (value): Source =>
            value === "pr" ? "pr_labels" : value === "issues" ? "issues_labels" : value,
    );

/**
 * Reject quantifiers applied to a quantified group (e.g. `(a+)+`, `(a+){2,}`),
 * which can backtrack exponentially. Skips escaped parens and character classes.
 * An outer quantifier that repeats the group at most once (`?`, `{0,1}`, `{1}`)
 * is safe and does not count as nested.
 */
const QUANTIFIER = /^[+*?]|\{\d*(?:,\d*)?\}/;

function isSafeOuterQuantifier(rest: string): boolean {
    if (rest.startsWith("?")) {
        return true;
    }
    const match = /^\{(\d*)(?:,(\d*))?\}/.exec(rest);
    if (match === null) {
        return false;
    }
    if (match[2] === undefined) {
        return match[1] !== "" && Number(match[1]) <= 1;
    }
    return match[2] !== "" && Number(match[2]) <= 1;
}

function hasNestedQuantifiers(pattern: string): boolean {
    let depth = 0;
    const quantified: boolean[] = [];
    for (let i = 0; i < pattern.length; i++) {
        const char = pattern[i];
        if (char === "\\") {
            i++;
            continue;
        }
        if (char === "[") {
            const end = pattern.indexOf("]", i + 1);
            i = end === -1 ? pattern.length : end;
            continue;
        }
        if (char === "(") {
            quantified.push(false);
            depth++;
            // Skip non-capturing group and lookaround/name prefixes.
            if (pattern[i + 1] === "?") {
                i += 2;
                if (pattern[i] === "<") {
                    i++;
                }
            }
            continue;
        }
        if (char === ")" && depth > 0) {
            const inner = quantified.pop() ?? false;
            depth--;
            const rest = pattern.slice(i + 1);
            const outer = QUANTIFIER.test(rest);
            if (inner && outer && !isSafeOuterQuantifier(rest)) {
                return true;
            }
            if (depth > 0) {
                quantified[depth - 1] = quantified[depth - 1] || inner || outer;
            }
            continue;
        }
        if (depth > 0 && QUANTIFIER.test(pattern.slice(i))) {
            quantified[depth - 1] = true;
        }
    }
    return false;
}

const versionPattern = z
    .strictObject({
        path: z.string().min(1),
        mode: z.enum(["literal", "regexp"]),
        pattern: z.string().min(1).max(500),
        replacement: z.string().optional(),
        replace_all: z.boolean().default(false),
        max_matches: z.number().int().min(1).max(100).default(1),
        min_matches: z.number().int().min(0).max(100).default(1),
        flags: z.string().default(""),
    })
    .superRefine((value, ctx) => {
        if (value.min_matches > value.max_matches) {
            ctx.addIssue({
                code: "custom",
                message: `min_matches (${value.min_matches}) must not exceed max_matches (${value.max_matches}) in '${value.path}'`,
                path: ["min_matches"],
            });
        }
        if (value.mode === "literal") {
            if (value.flags !== "") {
                ctx.addIssue({
                    code: "custom",
                    message: "flags are only valid when mode is regexp",
                    path: ["flags"],
                });
            }
            return;
        }
        if (value.replacement === undefined) {
            ctx.addIssue({
                code: "custom",
                message: `replacement is required when mode is regexp in '${value.path}'`,
                path: ["replacement"],
            });
        }
        if (!isValidFlags(value.flags)) {
            ctx.addIssue({
                code: "custom",
                message: `invalid regexp flags '${value.flags}' in '${value.path}'`,
                path: ["flags"],
            });
        } else {
            try {
                new RegExp(value.pattern, value.flags);
            } catch {
                ctx.addIssue({ code: "custom", message: `invalid regexp in '${value.path}'` });
            }
        }
        if (hasNestedQuantifiers(value.pattern)) {
            ctx.addIssue({ code: "custom", message: "nested quantifiers are not allowed" });
        }
    });

function isValidFlags(flags: string): boolean {
    return /^[gimsuy]*$/.test(flags) && new Set(flags).size === flags.length;
}

const labelSchema = z.strictObject({
    major: z.string().min(1),
    minor: z.string().min(1),
    patch: z.string().min(1),
});

/** Expand a plain prefix (`feat`, `fix`, `!`) into a Conventional Commits regex. */
export function expandPrTitlePattern(value: string): string {
    if (value === "!") {
        return "^(?:[a-z]+(?:\\([^)]*\\))?)?!:";
    }
    if (/^[A-Za-z0-9_-]+$/.test(value)) {
        return `^${value}(?:\\([^)]*\\))?:`;
    }
    return value;
}

const prTitlePattern = z
    .string()
    .min(1)
    .max(500)
    .transform(expandPrTitlePattern)
    .superRefine((value, ctx) => {
        try {
            new RegExp(value, "i");
        } catch {
            ctx.addIssue({
                code: "custom",
                message: `invalid pr_title regex '${value}'`,
            });
        }
        if (hasNestedQuantifiers(value)) {
            ctx.addIssue({
                code: "custom",
                message: `nested quantifiers are not allowed in pr_title regex '${value}'`,
            });
        }
    });

const prTitleSchema = z
    .strictObject({
        major: z.array(prTitlePattern).default([]),
        minor: z.array(prTitlePattern).default([]),
        patch: z.array(prTitlePattern).default([]),
    })
    .prefault({});

const releaseSchema = z.strictObject({
    release_at: impact.nullable(),
    labels: z.record(z.string(), z.string()).default({}),
});

const policiesSchema = z.strictObject({
    sources: z
        .array(source)
        .min(1)
        .superRefine((values, ctx) => {
            const seen = new Set<Source>();
            const reported = new Set<Source>();
            values.forEach((value, index) => {
                if (seen.has(value)) {
                    if (!reported.has(value)) {
                        reported.add(value);
                        ctx.addIssue({
                            code: "custom",
                            message: `duplicate source '${value}' in policies.sources`,
                            path: [index],
                        });
                    }
                } else {
                    seen.add(value);
                }
            });
        }),
    tag_prefix: z.string().min(1).default("v"),
    // Owner/maintainer label that explicitly bypasses versioning and release.
    skip_version_label: z.string().min(1).default("skip-version"),
});

const filesSchema = z
    .strictObject({
        version_patterns: z.array(versionPattern).default([]),
        decision_trace_file: z.string().nullable().default(null),
        release_notes_file: z.string().nullable().default(null),
        changelog_file: z.string().nullable().default(null),
        /** Template for the version heading. Supports {version} and {release_url}. */
        changelog_title_template: z.string().min(1).default("## [{version}]({release_url})"),
        /** Template for each PR/commit entry. Supports {commit_title}, {commit_url}, {commit_msg}, {pr_number}. */
        changelog_entry_template: z
            .string()
            .min(1)
            .default("- [{commit_title}]({commit_url})\n{commit_msg}"),
        apply_changes: z.boolean().default(true),
    })
    .prefault({});

const distSchema = z
    .strictObject({
        command: z
            .union([z.string(), z.array(z.string())])
            .nullable()
            .default(null),
        dir: z.string().nullable().default(null),
    })
    .prefault({});

const publishSchema = z
    .strictObject({
        create_tag: z.boolean().default(true),
        create_release: z.boolean().default(true),
        dry_run: z.boolean().default(false),
        pr_comment: z.boolean().default(true),
        pr_comment_marker: z.string().min(1).default("<!-- etiquetar:release-summary -->"),
    })
    .superRefine((value, ctx) => {
        if (value.create_release && !value.create_tag) {
            ctx.addIssue({
                code: "custom",
                message: "create_release requires create_tag: true",
                path: ["create_release"],
            });
        }
        if (value.pr_comment_marker.includes("\n") || value.pr_comment_marker.includes("\r")) {
            ctx.addIssue({
                code: "custom",
                message: "pr_comment_marker must not contain a newline",
                path: ["pr_comment_marker"],
            });
        }
        if (value.pr_comment_marker.trim() === "") {
            ctx.addIssue({
                code: "custom",
                message: "pr_comment_marker must not be only whitespace",
                path: ["pr_comment_marker"],
            });
        }
    })
    .prefault({});

export const workflowConfigSchema = z.strictObject({
    label: labelSchema,
    release: releaseSchema,
    policies: policiesSchema,
    pr_title: prTitleSchema,
    files: filesSchema,
    dist: distSchema,
    publish: publishSchema,
});

export type WorkflowConfig = z.infer<typeof workflowConfigSchema>;

export interface Config {
    workflow: WorkflowConfig;
    version: VersionConfig;
}

const configSchema = z.strictObject({
    workflow: workflowConfigSchema,
    version: z.unknown().default({}),
});

/** Parse and validate a YAML configuration document. */
export function parseConfigDocument(source: string): Config {
    const document = parseYaml(source);
    if (typeof document !== "object" || document === null || Array.isArray(document)) {
        throw new Error("config must be a YAML object with a `workflow` key");
    }
    const parsed = configSchema.parse(document);
    try {
        return {
            workflow: parsed.workflow,
            version: writeConfig(parsed.version),
        };
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`invalid 'version' configuration: ${message}`, { cause: error });
    }
}

/** Read a YAML configuration from an explicit path. */
export function loadConfig(path: string): Config {
    return parseConfigDocument(readFileSync(path, "utf8"));
}
