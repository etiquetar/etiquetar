import type { BaseTag } from "@etiquetar/etiquetar-semver";

/** A version change requested by a label: a component bump. */
export interface VersionLabel {
    kind: "version";
    /** Component to increment. */
    key: BaseTag;
}

/** A release requested by a label: a stable or prerelease channel. */
export interface ReleaseLabel {
    kind: "release";
    /** Named format from the semver `version.formats`. */
    key: string;
}

/** The single change a label can request. `kind` narrows `key`. */
export type LabelValue = VersionLabel | ReleaseLabel;
