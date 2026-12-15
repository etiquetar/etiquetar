import { readConfigFile, type VersionConfig } from "@etiquetar/etiquetar-semver";

/**
 * Read the semver `version` config by file extension without changing
 * the package's global configuration.
 */
export function readSemverConfig(path: string): VersionConfig {
    return readConfigFile(path);
}
