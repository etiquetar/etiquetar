import { existsSync } from "node:fs";
import type { Config } from "../config.js";

export interface Diagnostic {
    level: "error" | "warning";
    message: string;
}

/** Read-only validation of config against the workspace. */
export function doctor(config: Config): Diagnostic[] {
    const issues: Diagnostic[] = [];
    const files = config.workflow.files;
    const releaseFormats = Object.keys(config.workflow.release.labels);
    const definedFormats = Object.keys(config.version.formats ?? {});

    for (const format of releaseFormats) {
        if (!definedFormats.includes(format)) {
            issues.push({
                level: "error",
                message: `release label references format '${format}' not defined in version.formats`,
            });
        }
    }
    const managed = [files.decision_trace_file, files.release_notes_file, files.changelog_file];
    for (const pattern of files.version_patterns) {
        if (managed.includes(pattern.path)) {
            issues.push({
                level: "error",
                message: `version_patterns path '${pattern.path}' overlaps a managed output`,
            });
        }
        if (!existsSync(pattern.path)) {
            issues.push({ level: "warning", message: `pattern path '${pattern.path}' not found` });
        }
    }
    if (config.workflow.publish.create_release && !config.workflow.publish.create_tag) {
        issues.push({
            level: "error",
            message: "create_release requires create_tag: true",
        });
    }
    if (config.workflow.dist.dir && existsSync(config.workflow.dist.dir)) {
        issues.push({
            level: "warning",
            message: `dist.dir '${config.workflow.dist.dir}' already exists in the workspace`,
        });
    }
    return issues;
}
