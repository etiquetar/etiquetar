import { nextVersion, type VersionConfig } from "@etiquetar/etiquetar-semver";
import type { BaseTag } from "@etiquetar/etiquetar-semver";

/** Apply a component bump to a version string. */
export function applyBump(version: string, key: BaseTag, config?: VersionConfig): string {
    return nextVersion(version, { bump: key }, { config });
}
