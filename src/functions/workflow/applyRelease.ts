import { nextVersion, type VersionConfig } from "@etiquetar/etiquetar-semver";

/** Apply a stable or prerelease named format to a version string. */
export function applyRelease(version: string, key: string, config?: VersionConfig): string {
    return nextVersion(version, { format: key }, { config });
}
