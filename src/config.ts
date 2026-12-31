import { readFileSync } from "node:fs";
import { type VersionConfig, writeConfig } from "@etiquetar/etiquetar-semver";
import { parse as parseYaml } from "yaml";
import { z } from "zod";

const impact = z.enum(["major", "minor", "patch"]);
const source = z.enum(["pr", "issues"]);
const versionPattern = z
    .strictObject({
        path: z.string().min(1),
        mode: z.enum(["literal", "regexp"]),
        pattern: z.string().min(1).max(500),
        replacement: z.string().optional(),
        replace_all: z.boolean().default(false),
        max_matches: z.number().int().min(1).max(100).default(1),
        flags: z.string().default(""),
    })
    .superRefine((value, ctx) => {
        if (value.mode === "regexp") {
            try {
                new RegExp(value.pattern, safeFlags(value.flags));
            } catch {
                ctx.addIssue({ code: "custom", message: `invalid regexp in '${value.path}'` });
            }
            if (/(?:\([^)]*[+*][^)]*\)[+*])/.test(value.pattern)) {
                ctx.addIssue({ code: "custom", message: "nested quantifiers are not allowed" });
            }
        }
    });

function safeFlags(flags: string): string {
    if (!/^[gimsuy]*$/.test(flags)) {
        throw new Error(`invalid regexp flags '${flags}'`);
    }
    return flags;
}

export const workflowConfigSchema = z.strictObject({
    label: z.strictObject({
        major: z.string().min(1),
        minor: z.string().min(1),
        patch: z.string().min(1),
    }),
    release: z.strictObject({
        release_at: impact.nullable(),
        labels: z.record(z.string(), z.string()).default({}),
    }),
    policies: z.strictObject({
        sources: z.array(source).min(1),
        tag_prefix: z.string().default("v"),
        // Owner/maintainer label that explicitly bypasses versioning and release.
        skip_version_label: z.string().min(1).default("skip-version"),
    }),
    files: z
        .strictObject({
            version_patterns: z.array(versionPattern).default([]),
            decision_trace_file: z.string().nullable().default(null),
            release_notes_file: z.string().nullable().default(null),
            changelog_file: z.string().nullable().default(null),
            commit_changes: z.boolean().default(true),
        })
        .prefault({}),
    dist: z
        .strictObject({
            command: z
                .union([z.string(), z.array(z.string())])
                .nullable()
                .default(null),
            dir: z.string().nullable().default(null),
        })
        .prefault({}),
    publish: z
        .strictObject({
            create_tag: z.boolean().default(true),
            create_release: z.boolean().default(true),
            dry_run: z.boolean().default(false),
            pr_comment: z.boolean().default(true),
            pr_comment_marker: z.string().default("<!-- etiquetar:release-summary -->"),
        })
        .prefault({}),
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
    return {
        workflow: parsed.workflow,
        version: writeConfig(parsed.version),
    };
}

/** Read a YAML configuration from an explicit path. */
export function loadConfig(path: string): Config {
    return parseConfigDocument(readFileSync(path, "utf8"));
}
