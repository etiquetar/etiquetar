/** Inputs collected from a platform adapter (GitHub, GitLab, local, ...). */
export interface PullRequest {
    number: number;
    title: string;
    labels: string[];
    /** Issue numbers closed by this PR, from platform metadata. */
    closesIssues: number[];
    merged: boolean;
    body: string;
    /** Merge commit sha, when the platform exposes it. */
    mergeSha?: string;
}

export interface Issue {
    number: number;
    title: string;
    labels: string[];
}

export interface Commit {
    sha: string;
    messageHeadline: string;
    messageBody: string;
}

export interface Tag {
    name: string;
    sha: string;
}

export type Impact = "major" | "minor" | "patch";
export type Change = { bump: Impact } | { format: string };

/** Read side of the platform boundary. */
export interface PlatformReader {
    getPullRequest(number: number): Promise<PullRequest>;
    getIssue(number: number): Promise<Issue>;
    getLatestTag(prefix: string): Promise<Tag | undefined>;
    getHeadSha(): Promise<string>;
    /** Whether an owner/maintainer applied the configured skip label. */
    isSkipAuthorized(number: number, label: string): Promise<boolean>;
    /** Whether `ancestor` is an ancestor of `descendant`; optional for adapters without the check. */
    isAncestor?(ancestor: string, descendant: string): Promise<boolean>;
    /** Commits of a pull request; optional for adapters without commit lookup. */
    getPrCommits?(number: number): Promise<Commit[]>;
}

/** Write side of the platform boundary (never called in dry-run). */
export interface PlatformWriter {
    commitFiles(paths: string[], message: string): Promise<void>;
    createTag(name: string, sha: string): Promise<void>;
    createRelease(input: {
        tag: string;
        name: string;
        notes: string;
        assets: string[];
        prerelease: boolean;
    }): Promise<void>;
    postPrComment(number: number, marker: string, body: string): Promise<void>;
}

export interface PlatformAdapter extends PlatformReader, PlatformWriter {}
