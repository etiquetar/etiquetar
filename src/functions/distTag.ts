const SEMVER =
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

/** Derive the npm dist-tag from a semver version: `latest` or the prerelease channel. */
export function distTag(version: string): string {
    const match = SEMVER.exec(version);
    if (!match) {
        throw new Error(`unsupported version '${version}'`);
    }
    const channel = match[4];
    if (channel === undefined) {
        return "latest";
    }
    const parts = channel.split(".");
    // `<channel>.<number>` is the normal prerelease counter (rc.1, beta.2);
    // a purely numeric channel or extra numeric segments cannot be inferred.
    if (/^\d+$/.test(parts[0]) || parts.slice(2).some((part) => /^\d+$/.test(part))) {
        throw new Error(`cannot infer a dist-tag from prerelease '${version}'`);
    }
    return parts[0];
}
