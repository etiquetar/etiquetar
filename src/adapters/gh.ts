import { execFileSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import type { Issue, PlatformAdapter, PullRequest, Tag } from "../core/types.js";

function gh(args: string[], input?: string): string {
    return execFileSync("gh", args, {
        encoding: "utf8",
        ...(input === undefined ? {} : { input }),
    }).trim();
}

function git(args: string[]): string {
    return execFileSync("git", args, { encoding: "utf8" }).trim();
}

function archiveDir(dir: string, name: string): string {
    const out = join("/tmp/opencode", `${name}.tar.gz`);
    execFileSync("tar", ["-czf", out, "-C", dir, "."]);
    return out;
}

/** GitHub adapter backed by `gh` and `git`; works in Actions and locally. */
export function createGhAdapter(): PlatformAdapter {
    return {
        async getPullRequest(number: number): Promise<PullRequest> {
            const json = gh([
                "pr",
                "view",
                String(number),
                "--json",
                "number,title,labels,body,state",
            ]);
            const data = JSON.parse(json) as {
                number: number;
                title: string;
                labels: Array<{ name: string }>;
                body: string;
                state: string;
            };
            return {
                number: data.number,
                title: data.title,
                labels: data.labels.map((label) => label.name),
                body: data.body ?? "",
                merged: data.state === "MERGED",
                closesIssues: [],
            };
        },

        async getIssue(number: number): Promise<Issue> {
            const json = gh(["issue", "view", String(number), "--json", "number,title,labels"]);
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
            const tags = git(["tag", "--list", `${prefix}*`, "--sort=-v:refname"]).split("\n");
            const name = tags.find(Boolean);
            if (!name) {
                return undefined;
            }
            return { name, sha: git(["rev-list", "-n", "1", name]) };
        },

        async getHeadSha(): Promise<string> {
            return git(["rev-parse", "HEAD"]);
        },

        async isSkipAuthorized(number: number, label: string): Promise<boolean> {
            let actor: string;
            try {
                actor = gh([
                    "api",
                    "repos/{owner}/{repo}/issues/{number}/timeline",
                    "-f",
                    `number=${number}`,
                    "--jq",
                    `[.[] | select(.event=="labeled" and .label.name=="${label}") | .actor.login] | last // ""`,
                ]);
            } catch {
                return false;
            }
            if (!actor) {
                return false;
            }
            try {
                const permission = gh([
                    "api",
                    `repos/{owner}/{repo}/collaborators/${actor}/permission`,
                    "--jq",
                    ".permission",
                ]);
                return permission === "admin" || permission === "maintain";
            } catch {
                return false;
            }
        },

        async commitFiles(paths: string[], message: string): Promise<void> {
            if (paths.length === 0) {
                return;
            }
            git(["add", "--", ...paths]);
            const staged = git(["diff", "--cached", "--name-only"]);
            if (!staged) {
                return;
            }
            git(["commit", "-m", message]);
            git(["push"]);
        },

        async createTag(name: string, sha: string): Promise<void> {
            git(["tag", name, sha]);
            git(["push", "origin", name]);
        },

        async createRelease(input: {
            tag: string;
            name: string;
            notes: string;
            assets: string[];
        }): Promise<void> {
            const args = [
                "release",
                "create",
                input.tag,
                "--title",
                input.name,
                "--notes",
                input.notes,
            ];
            for (const asset of input.assets) {
                args.push(asset);
            }
            gh(args);
        },

        async postPrComment(number: number, marker: string, body: string): Promise<void> {
            const existing = (() => {
                try {
                    return gh([
                        "pr",
                        "view",
                        String(number),
                        "--json",
                        "comments",
                        "--jq",
                        ".comments | map({id: .id, body: .body})",
                    ]);
                } catch {
                    return "[]";
                }
            })();
            const comments = JSON.parse(existing) as Array<{ id: string; body: string }>;
            const found = comments.find((comment) => comment.body.includes(marker));
            if (found) {
                gh([
                    "api",
                    `repos/{owner}/{repo}/issues/comments/${found.id}`,
                    "-X",
                    "PATCH",
                    "-f",
                    `body=${body}`,
                ]);
            } else {
                gh(["pr", "comment", String(number), "--body-file", "-"], body);
            }
        },
    };
}

/** Pack `dist.dir` into a tarball under /tmp/opencode for release attachment. */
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
    const commands = Array.isArray(command) ? command : [command];
    for (const line of commands) {
        execFileSync(line, { stdio: "inherit", shell: "/bin/sh" });
    }
}
