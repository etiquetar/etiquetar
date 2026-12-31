import { existsSync } from "node:fs";
import type { Config } from "../config.js";
import { validateVersionPatterns } from "./files.js";

export interface Diagnostic {
    level: "error" | "warning";
    message: string;
}

/** Read-only validation of config against the workspace. */
export function doctor(config: Config): Diagnostic[] {
    const issues: Diagnostic[] = [];
    const { files, label, release, policies, dist, publish } = config.workflow;
    const releaseFormats = Object.keys(release.labels);
    const definedFormats = Object.keys(config.version.formats ?? {});

    for (const format of releaseFormats) {
        if (!definedFormats.includes(format)) {
            issues.push({
                level: "error",
                message: `release label references format '${format}' not defined in version.formats`,
            });
        }
    }
    for (const error of validateVersionPatterns(files)) {
        issues.push({ level: "error", message: error });
    }
    for (const pattern of files.version_patterns) {
        if (!existsSync(pattern.path)) {
            issues.push({ level: "warning", message: `pattern path '${pattern.path}' not found` });
        }
    }

    const impactLabels: Array<[string, string]> = [
        ["major", label.major],
        ["minor", label.minor],
        ["patch", label.patch],
    ];
    for (let i = 0; i < impactLabels.length; i++) {
        for (let j = i + 1; j < impactLabels.length; j++) {
            const [firstKind, firstValue] = impactLabels[i];
            const [secondKind, secondValue] = impactLabels[j];
            if (firstValue.toLowerCase() === secondValue.toLowerCase()) {
                issues.push({
                    level: "error",
                    message: `duplicate impact label '${firstValue}' ('${firstKind}') collides with '${secondValue}' ('${secondKind}')`,
                });
            }
        }
    }
    const releaseLabelEntries = Object.entries(release.labels);
    for (const [impactKind, impactValue] of impactLabels) {
        for (const [format, releaseValue] of releaseLabelEntries) {
            if (impactValue.toLowerCase() === releaseValue.toLowerCase()) {
                issues.push({
                    level: "error",
                    message: `impact label '${impactValue}' ('${impactKind}') collides with release label '${releaseValue}' for format '${format}'`,
                });
            }
        }
    }
    for (let i = 0; i < releaseLabelEntries.length; i++) {
        for (let j = i + 1; j < releaseLabelEntries.length; j++) {
            const [firstFormat, firstValue] = releaseLabelEntries[i];
            const [secondFormat, secondValue] = releaseLabelEntries[j];
            if (firstValue.toLowerCase() === secondValue.toLowerCase()) {
                issues.push({
                    level: "error",
                    message: `duplicate release label '${firstValue}' for format '${firstFormat}' collides with '${secondValue}' for format '${secondFormat}'`,
                });
            }
        }
    }

    const skipLabel = policies.skip_version_label.toLowerCase();
    const reserved = [label.major, label.minor, label.patch, ...Object.values(release.labels)];
    if (reserved.some((name) => name.toLowerCase() === skipLabel)) {
        issues.push({
            level: "error",
            message: `skip_version_label '${policies.skip_version_label}' collides with an impact or release label`,
        });
    }
    const tagPrefix = policies.tag_prefix;
    if (tagPrefix && /\s/.test(tagPrefix)) {
        issues.push({
            level: "error",
            message: `tag_prefix '${tagPrefix}' contains whitespace`,
        });
    } else if (tagPrefix) {
        const reasons: string[] = [];
        const globChars = [...new Set(tagPrefix.match(/[*?[]/g) ?? [])].join("");
        if (globChars) {
            reasons.push(`contains glob character(s) '${globChars}'`);
        }
        if (tagPrefix.includes("\\")) {
            reasons.push("contains backslash '\\'");
        }
        const forbiddenChars = [...new Set(tagPrefix.match(/[~^:]/g) ?? [])].join("");
        if (forbiddenChars) {
            reasons.push(`contains forbidden character(s) '${forbiddenChars}'`);
        }
        if (tagPrefix.includes("..")) {
            reasons.push("contains '..'");
        }
        if (tagPrefix.startsWith("-")) {
            reasons.push("starts with '-' (leading '-')");
        }
        if (tagPrefix.startsWith("/")) {
            reasons.push("starts with '/' (leading '/')");
        }
        if (tagPrefix.endsWith("/")) {
            reasons.push("ends with '/' (trailing '/')");
        }
        if (tagPrefix.includes("@{")) {
            reasons.push("contains '@{'");
        }
        if (reasons.length > 0) {
            issues.push({
                level: "error",
                message: `tag_prefix '${tagPrefix}' is invalid: ${reasons.join(", ")}`,
            });
        }
    }
    if (publish.create_release && !publish.create_tag) {
        issues.push({
            level: "error",
            message: "create_release requires create_tag: true",
        });
    }
    if (dist.dir && !dist.command) {
        issues.push({
            level: "warning",
            message: "dist.dir without dist.command may pack a stale directory",
        });
    }
    if (dist.dir && existsSync(dist.dir)) {
        issues.push({
            level: "warning",
            message: `dist.dir '${dist.dir}' already exists in the workspace`,
        });
    }
    return issues;
}
