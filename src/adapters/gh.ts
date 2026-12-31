import { execFile, execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import type { Commit, Issue, PlatformAdapter, PullRequest, Tag } from "../core/types.js";

const execFileAsync = promisify(execFile);
const GITHUB_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const VERSION_SUFFIX =
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

const MAX_GH_OUTPUT_BYTES = 10 * 1024 * 1024;

/** Parse newline-delimited JSON output from `gh api --paginate --jq`. */
export function parseJsonLines(output: string): unknown[] {
    const values: unknown[] = [];
    for (const line of output.split("\n")) {
        const trimmed = line.trim();
        if (trimmed.length === 0) {
            continue;
        }
        try {
            values.push(JSON.parse(trimmed) as unknown);
        } catch {
            // Ignore malformed non-JSON lines (e.g. `gh` warning lines on stdout).
        }
    }
    return values;
}

function commandError(action: string, error: unknown): Error {
    const detail = error instanceof Error ? error.message : String(error);
    return new Error(`${action} failed: ${detail}`, { cause: error });
}

function gh(args: string[], input?: string): Promise<string> {
    const action = `gh ${args.slice(0, 2).join(" ")}`;
    return new Promise((resolve, reject) => {
        const child = spawn("gh", args);
        let stdout = "";
        let stderr = "";
        let outputBytes = 0;
        let settled = false;
        const onChunk = (chunk: string, isStdout: boolean): void => {
            if (settled) {
                return;
            }
            outputBytes += Buffer.byteLength(chunk, "utf8");
            if (outputBytes > MAX_GH_OUTPUT_BYTES) {
                settled = true;
                child.kill?.();
                reject(commandError(action, new Error("gh output exceeded 10 MiB limit")));
                return;
            }
            if (isStdout) {
                stdout += chunk;
            } else {
                stderr += chunk;
            }
        };
        child.stdout.setEncoding("utf8").on("data", (chunk: string) => onChunk(chunk, true));
        child.stderr.setEncoding("utf8").on("data", (chunk: string) => onChunk(chunk, false));
        child.on("error", (error) => {
            if (settled) {
                return;
            }
            settled = true;
            reject(commandError(action, error));
        });
        child.on("close", (code) => {
            if (settled) {
                return;
            }
            settled = true;
            if (code === 0) {
                resolve(stdout.trim());
            } else {
                reject(
                    commandError(action, new Error(stderr.trim() || `exit code ${String(code)}`)),
                );
            }
        });
        child.stdin.end(input);
    });
}

/** Resolve `owner/repo` from the GitHub env or the `origin` remote, if any. */
export function repositorySlug(): string | undefined {
    const env = process.env.GITHUB_REPOSITORY;
    if (env && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(env)) {
        return env;
    }
    try {
        const url = execFileSync("git", ["remote", "get-url", "origin"], {
            encoding: "utf8",
        }).trim();
        const match = url.match(/(?:github\.com[:/])([^/]+)\/([^/#?]+?)(?:\.git)?$/i);
        if (match) {
            return `${match[1]}/${match[2]}`;
        }
    } catch {
        // No origin remote.
    }
    return undefined;
}

async function git(args: string[]): Promise<string> {
    try {
        const { stdout } = await execFileAsync("git", args);
        return stdout.trim();
    } catch (error) {
        throw commandError(`git ${args[0] ?? ""}`, error);
    }
}

async function gitConfigValue(key: string): Promise<string> {
    try {
        return await git(["config", "--get", key]);
    } catch {
        return "";
    }
}

function archiveDir(dir: string, name: string): string {
    const out = join(mkdtempSync(join(tmpdir(), "etiquetar-dist-")), `${name}.tar.gz`);
    execFileSync("tar", ["-czf", out, "-C", dir, "."]);
    return out;
}

function closingIssueNumbers(body: string): number[] {
    const found = new Set<number>();
    for (const match of body.matchAll(/\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d+)/gi)) {
        found.add(Number(match[1]));
    }
    return [...found];
}

/** GitHub adapter backed by `gh` and `git`; works in Actions and locally. */
export function createGhAdapter(): PlatformAdapter {
    return {
        async getPullRequest(number: number): Promise<PullRequest> {
            const json = await gh([
                "pr",
                "view",
                String(number),
                "--json",
                "number,title,labels,body,state,mergeCommit",
            ]);
            const data = JSON.parse(json) as {
                number: number;
                title: string;
                labels: Array<{ name: string }>;
                body: string;
                state: string;
                mergeCommit?: { oid: string } | null;
            };
            const body = data.body ?? "";
            return {
                number: data.number,
                title: data.title,
                labels: data.labels.map((label) => label.name),
                body,
                merged: data.state === "MERGED",
                mergeSha: data.mergeCommit?.oid,
                closesIssues: closingIssueNumbers(body),
            };
        },

        async getPrCommits(number: number): Promise<Commit[]> {
            try {
                const json = await gh([
                    "pr",
                    "view",
                    String(number),
                    "--json",
                    "commits",
                    "--jq",
                    ".commits[:100] | map({sha: .oid, messageHeadline: .messageHeadline, messageBody: .messageBody})",
                ]);
                const data = JSON.parse(json) as Commit[];
                return Array.isArray(data) ? data : [];
            } catch {
                return [];
            }
        },

        async getIssue(number: number): Promise<Issue> {
            const json = await gh([
                "issue",
                "view",
                String(number),
                "--json",
                "number,title,labels",
            ]);
            const data = JSON.parse(json) as {
                number: number;
                title: string;
                labels: Array<{ name: string }>;
            };
            return {
                number: data.number,
                title: data.title,
                labels: data.labels.map((label) => label.name),
            };
        },

        async getLatestTag(prefix: string): Promise<Tag | undefined> {
            const tags = (await git(["tag", "--list", "--sort=-v:refname"]))
                .split("\n")
                .filter(Boolean);
            const name = tags.find(
                (tag) => tag.startsWith(prefix) && VERSION_SUFFIX.test(tag.slice(prefix.length)),
            );
            if (!name) {
                return undefined;
            }
            return { name, sha: await git(["rev-list", "-n", "1", name]) };
        },

        async getHeadSha(): Promise<string> {
            return git(["rev-parse", "HEAD"]);
        },

        async isAncestor(ancestor: string, descendant: string): Promise<boolean> {
            try {
                await git(["merge-base", "--is-ancestor", ancestor, descendant]);
                return true;
            } catch {
                return false;
            }
        },

        async isSkipAuthorized(number: number, label: string): Promise<boolean> {
            type TimelineEvent = {
                event: string;
                label?: { name: string };
                actor?: { login: string };
            };
            let timeline: TimelineEvent[];
            try {
                // `--paginate --slurp` returns an array of pages: [[...], [...]].
                const pages: unknown = JSON.parse(
                    await gh([
                        "api",
                        `repos/{owner}/{repo}/issues/${number}/timeline`,
                        "--paginate",
                        "--slurp",
                    ]),
                );
                if (!Array.isArray(pages)) {
                    return false;
                }
                timeline = pages.flatMap((page) =>
                    Array.isArray(page) ? (page as TimelineEvent[]) : [],
                );
            } catch {
                return false;
            }
            const target = label.toLowerCase();
            const matchesLabel = (event: TimelineEvent): boolean =>
                event.label?.name?.toLowerCase() === target;
            const lastForLabel = [...timeline]
                .reverse()
                .find(
                    (event) =>
                        (event.event === "labeled" || event.event === "unlabeled") &&
                        matchesLabel(event),
                );
            if (lastForLabel?.event !== "labeled") {
                return false;
            }
            const actor = lastForLabel.actor?.login;
            if (actor === undefined || !GITHUB_LOGIN.test(actor)) {
                return false;
            }
            let labels: string[];
            try {
                const output = await gh([
                    "api",
                    `repos/{owner}/{repo}/issues/${number}/labels`,
                    "--paginate",
                    "--jq",
                    ".[] | .name",
                ]);
                labels = parseJsonLines(output) as string[];
            } catch {
                return false;
            }
            if (!labels.some((name) => name.toLowerCase() === target)) {
                return false;
            }
            try {
                const permission = await gh([
                    "api",
                    `repos/{owner}/{repo}/collaborators/${encodeURIComponent(actor)}/permission`,
                    "--jq",
                    ".permission",
                ]);
                return permission === "admin" || permission === "maintain";
            } catch {
                // Not a collaborator (or 404).
                return false;
            }
        },

        async commitFiles(paths: string[], message: string): Promise<void> {
            if (paths.length === 0) {
                return;
            }
            await git(["add", "--", ...paths]);
            const staged = await git(["diff", "--cached", "--name-only", "--", ...paths]);
            if (!staged) {
                return;
            }
            const identity: string[] = [];
            const email = await gitConfigValue("user.email");
            const name = await gitConfigValue("user.name");
            if (!email || !name) {
                identity.push(
                    "-c",
                    "user.name=github-actions[bot]",
                    "-c",
                    "user.email=41898282+github-actions[bot]@users.noreply.github.com",
                );
            }
            try {
                await git([...identity, "commit", "-m", message, "--", ...paths]);
            } catch (error) {
                try {
                    await git(["reset", "-q", "--", ...paths]);
                } catch {
                    // Best-effort unstage; never mask the commit error.
                }
                throw error;
            }
            try {
                await git(["push", "origin", "HEAD"]);
            } catch (error) {
                try {
                    await git(["reset", "--soft", "HEAD~1"]);
                } catch {
                    // Best-effort rollback; never mask the push error.
                }
                try {
                    await git(["restore", "--staged", "--", ...paths]);
                } catch {
                    // Best-effort rollback; never mask the push error.
                }
                throw commandError("git push", error);
            }
        },

        async createTag(name: string, sha: string): Promise<void> {
            const ref = `refs/tags/${name}`;
            let existing: string;
            try {
                existing = await git(["rev-parse", "-q", "--verify", ref]);
            } catch {
                existing = "";
            }
            if (existing && existing !== sha) {
                throw new Error(`tag '${name}' already exists at ${existing}, expected ${sha}`);
            }
            if (!existing) {
                await git(["tag", name, sha]);
                await git(["push", "origin", name]);
                return;
            }
            // Local tag already points at `sha`; only push if the remote disagrees.
            const remote = await git(["ls-remote", "--tags", "origin", ref]);
            if (remote.split(/\s+/)[0] !== sha) {
                await git(["push", "origin", name]);
            }
        },

        async createRelease(input: {
            tag: string;
            name: string;
            notes: string;
            assets: string[];
            prerelease: boolean;
        }): Promise<void> {
            const args = [
                "release",
                "create",
                input.tag,
                "--title",
                input.name,
                "--notes",
                input.notes,
                "--verify-tag",
            ];
            if (input.prerelease) {
                args.push("--prerelease");
            }
            for (const asset of input.assets) {
                args.push(asset);
            }
            await gh(args);
        },

        async postPrComment(number: number, marker: string, body: string): Promise<void> {
            if (marker.trim().length === 0) {
                throw new Error("pr_comment_marker must not be empty");
            }
            const json = await gh([
                "api",
                `repos/{owner}/{repo}/issues/${number}/comments`,
                "--paginate",
                "--jq",
                ".[] | {id: .id, body: .body}",
            ]);
            const comments = parseJsonLines(json) as Array<{ id: string; body: string }>;
            const found = comments.find((comment) => comment.body.includes(marker));
            if (found) {
                await gh([
                    "api",
                    `repos/{owner}/{repo}/issues/comments/${found.id}`,
                    "-X",
                    "PATCH",
                    "-f",
                    `body=${body}`,
                ]);
            } else {
                await gh(["pr", "comment", String(number), "--body-file", "-"], body);
            }
        },
    };
}

/** Pack `dist.dir` into a tarball under a fresh temp directory for release attachment. */
export function packDist(dir: string, version: string): string {
    if (!existsSync(dir) || !statSync(dir).isDirectory()) {
        throw new Error(`dist.dir '${dir}' is not a directory`);
    }
    return archiveDir(dir, `dist-${version}-${basename(dir)}`);
}

/** Run configured dist commands sequentially. */
export function runDistCommands(command: string | string[] | null): void {
    if (!command) {
        return;
    }
    const commands = [command].flat();
    for (const line of commands) {
        try {
            execFileSync("/bin/sh", ["-c", line], { stdio: "inherit" });
        } catch (error) {
            throw commandError(`dist command '${line}'`, error);
        }
    }
}
