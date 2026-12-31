import { EventEmitter } from "node:events";
import type { Readable, Writable } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createGhAdapter, parseJsonLines } from "./gh.js";

const { execFile, execFileSync, spawn } = vi.hoisted(() => ({
    execFile: vi.fn(),
    execFileSync: vi.fn(),
    spawn: vi.fn(),
}));

vi.mock("node:child_process", () => ({
    execFile,
    execFileSync,
    spawn,
}));

/** Mock `spawn("gh", args)` so stdout is delivered and `close` fires with code 0. */
function ghRespond(stdoutByArgs: (args: string[]) => string): void {
    spawn.mockImplementation((_command: string, args: string[]) => {
        const child = new EventEmitter() as EventEmitter & {
            stdout: Readable;
            stderr: Readable;
            stdin: Writable;
            kill: ReturnType<typeof vi.fn>;
        };
        child.kill = vi.fn(() => true);
        const stdout = new EventEmitter() as Readable;
        stdout.setEncoding = () => stdout;
        const stderr = new EventEmitter() as Readable;
        stderr.setEncoding = () => stderr;
        const stdin = new EventEmitter() as Writable;
        stdin.end = vi.fn(() => stdin);
        child.stdout = stdout;
        child.stderr = stderr;
        child.stdin = stdin;
        queueMicrotask(() => {
            stdout.emit("data", stdoutByArgs(args));
            child.emit("close", 0);
        });
        return child;
    });
}

function ghCalls(): string[][] {
    return spawn.mock.calls.map(([command, args]) => {
        expect(command).toBe("gh");
        return args as string[];
    });
}

function jsonLines(...pages: unknown[]): string {
    return pages.map((page) => JSON.stringify(page)).join("\n");
}

/** Timeline/labels must use the literal issue number: `{number}` is not a
 * placeholder `gh api` expands, and `-f number=…` would turn the GET into a POST. */
function expectLiteralIssuePaths(calls: string[][]): void {
    for (const args of calls) {
        for (const arg of args) {
            expect(arg).not.toContain("{number}");
        }
        expect(args).not.toContain("-f");
        expect(args.some((arg) => arg.startsWith("number="))).toBe(false);
    }
    expect(calls.find((args) => args.some((arg) => arg.endsWith("/timeline")))).toEqual([
        "api",
        "repos/{owner}/{repo}/issues/42/timeline",
        "--paginate",
        "--slurp",
    ]);
    expect(calls.find((args) => args.some((arg) => arg.endsWith("/labels")))).toEqual([
        "api",
        "repos/{owner}/{repo}/issues/42/labels",
        "--paginate",
        "--jq",
        ".[] | .name",
    ]);
}

/** Mock callback-style `execFile("git", args, callback)` used by `promisify`. */
function gitRespond(stdoutByArgs: (args: string[]) => string): void {
    execFile.mockImplementation(
        (
            _command: string,
            args: string[],
            callback: (error: unknown, result: { stdout: string }, stderr: string) => void,
        ) => {
            try {
                callback(null, { stdout: stdoutByArgs(args) }, "");
            } catch (error) {
                callback(error, { stdout: "" }, "");
            }
        },
    );
}

function gitCalls(): string[][] {
    return execFile.mock.calls.map(([command, args]) => {
        expect(command).toBe("git");
        return args as string[];
    });
}

beforeEach(() => {
    vi.clearAllMocks();
});

describe("parseJsonLines", () => {
    it("parses a single page", () => {
        expect(parseJsonLines('"skip-version"')).toEqual(["skip-version"]);
    });

    it("parses multiple pages", () => {
        expect(parseJsonLines('"one"\n"two"\n"three"')).toEqual(["one", "two", "three"]);
    });

    it("ignores blank lines, including leading, trailing and whitespace-only lines", () => {
        expect(parseJsonLines('\n"a"\n\n"b"\n   \n')).toEqual(["a", "b"]);
    });

    it("ignores non-JSON warning lines alongside valid JSON lines", () => {
        expect(
            parseJsonLines('warning: something went wrong\n"a"\nnot json at all\n"b"\n'),
        ).toEqual(["a", "b"]);
    });

    it("keeps escaped newlines inside JSON strings intact", () => {
        const first = JSON.stringify({ id: 1, body: "line one\nline two" });
        const output = `${first}\n${JSON.stringify({ id: 2, body: "plain" })}`;
        expect(parseJsonLines(output)).toEqual([
            { id: 1, body: "line one\nline two" },
            { id: 2, body: "plain" },
        ]);
    });
});

describe("createGhAdapter", () => {
    it("kills the child and rejects once when gh output exceeds 10 MiB", async () => {
        ghRespond(() => "x".repeat(10 * 1024 * 1024 + 1));

        await expect(createGhAdapter().getPullRequest(42)).rejects.toThrow(
            /gh output exceeded 10 MiB limit/,
        );
        expect(spawn.mock.results[0].value.kill).toHaveBeenCalledTimes(1);
    });

    it("flattens --slurp timeline pages and accumulates multi-page JSON lines", async () => {
        const timeline = JSON.stringify([
            [
                { event: "labeled", label: { name: "skip-version" }, actor: { login: "alice" } },
                { event: "commented" },
            ],
            [{ event: "labeled", label: { name: "skip-version" }, actor: { login: "bob" } }],
        ]);
        const labels = jsonLines("feature", "skip-version");
        ghRespond((args) => {
            if (args.some((arg) => arg.includes("/timeline"))) return timeline;
            if (args.some((arg) => arg.includes("/labels"))) return labels;
            if (args.some((arg) => arg.includes("/collaborators/"))) return "admin";
            return "";
        });

        expect(await createGhAdapter().isSkipAuthorized(42, "skip-version")).toBe(true);
        const calls = ghCalls();
        expect(calls.length).toBeGreaterThanOrEqual(3);
        expectLiteralIssuePaths(calls);
        for (const args of calls) {
            expect(args.includes("--slurp") && args.includes("--jq")).toBe(false);
        }
        expect(
            calls.some((args) => args.some((arg) => arg.includes("/collaborators/bob/permission"))),
        ).toBe(true);
        expect(
            calls.some((args) =>
                args.some((arg) => arg.includes("/collaborators/alice/permission")),
            ),
        ).toBe(false);
    });

    it("uses literal issue paths for timeline/labels, with no {number} placeholder or -f number=", async () => {
        const timeline = JSON.stringify([
            [{ event: "labeled", label: { name: "skip-version" }, actor: { login: "alice" } }],
        ]);
        ghRespond((args) => {
            if (args.some((arg) => arg.includes("/timeline"))) return timeline;
            if (args.some((arg) => arg.includes("/labels"))) return '"skip-version"';
            return "admin";
        });

        expect(await createGhAdapter().isSkipAuthorized(42, "skip-version")).toBe(true);
        const calls = ghCalls();
        expect(calls[0]).toEqual([
            "api",
            "repos/{owner}/{repo}/issues/42/timeline",
            "--paginate",
            "--slurp",
        ]);
        expect(calls[1]).toEqual([
            "api",
            "repos/{owner}/{repo}/issues/42/labels",
            "--paginate",
            "--jq",
            ".[] | .name",
        ]);
        expectLiteralIssuePaths(calls);
    });

    it("finds a labeled event on a later --slurp page", async () => {
        const timeline = JSON.stringify([
            [{ event: "commented" }, { event: "labeled", label: { name: "other" } }],
            [
                { event: "assigned" },
                { event: "labeled", label: { name: "skip-version" }, actor: { login: "carol" } },
            ],
        ]);
        ghRespond((args) => {
            if (args.some((arg) => arg.includes("/timeline"))) return timeline;
            if (args.some((arg) => arg.includes("/labels"))) return '"skip-version"';
            return "admin";
        });

        expect(await createGhAdapter().isSkipAuthorized(42, "skip-version")).toBe(true);
        expectLiteralIssuePaths(ghCalls());
        expect(
            ghCalls().some((args) =>
                args.some((arg) => arg.includes("/collaborators/carol/permission")),
            ),
        ).toBe(true);
    });

    it("does not interpolate invalid actor logins into the collaborators URL", async () => {
        const timeline = JSON.stringify([
            [
                {
                    event: "labeled",
                    label: { name: "skip-version" },
                    actor: { login: "../../issues/1/comments?x=1#bad" },
                },
                {
                    event: "labeled",
                    label: { name: "skip-version" },
                    actor: { login: "valid-user" },
                },
            ],
        ]);
        ghRespond((args) => {
            if (args.some((arg) => arg.includes("/timeline"))) return timeline;
            if (args.some((arg) => arg.includes("/labels"))) return '"skip-version"';
            return "maintain";
        });

        expect(await createGhAdapter().isSkipAuthorized(42, "skip-version")).toBe(true);
        const calls = ghCalls();
        expectLiteralIssuePaths(calls);
        expect(calls.some((args) => args.some((arg) => arg.includes("?x=1")))).toBe(false);
        expect(calls.some((args) => args.some((arg) => arg.includes("../")))).toBe(false);
        expect(
            calls.some((args) =>
                args.some((arg) => arg.includes("/collaborators/valid-user/permission")),
            ),
        ).toBe(true);
        for (const args of calls) {
            expect(args.includes("--slurp") && args.includes("--jq")).toBe(false);
        }
    });

    it("rejects when an outsider labeled last after an admin", async () => {
        const timeline = JSON.stringify([
            [
                {
                    event: "labeled",
                    label: { name: "skip-version" },
                    actor: { login: "admin-user" },
                },
                {
                    event: "labeled",
                    label: { name: "skip-version" },
                    actor: { login: "outsider" },
                },
            ],
        ]);
        ghRespond((args) => {
            if (args.some((arg) => arg.includes("/timeline"))) return timeline;
            if (args.some((arg) => arg.includes("/labels"))) return '"skip-version"';
            if (args.some((arg) => arg.includes("/collaborators/admin-user/"))) return "admin";
            return "read";
        });

        expect(await createGhAdapter().isSkipAuthorized(42, "skip-version")).toBe(false);
        const calls = ghCalls();
        expect(
            calls.some((args) =>
                args.some((arg) => arg.includes("/collaborators/outsider/permission")),
            ),
        ).toBe(true);
        expect(
            calls.some((args) =>
                args.some((arg) => arg.includes("/collaborators/admin-user/permission")),
            ),
        ).toBe(false);
    });

    it("accepts when an admin labeled last after an outsider", async () => {
        const timeline = JSON.stringify([
            [
                {
                    event: "labeled",
                    label: { name: "skip-version" },
                    actor: { login: "outsider" },
                },
                {
                    event: "labeled",
                    label: { name: "skip-version" },
                    actor: { login: "admin-user" },
                },
            ],
        ]);
        ghRespond((args) => {
            if (args.some((arg) => arg.includes("/timeline"))) return timeline;
            if (args.some((arg) => arg.includes("/labels"))) return '"skip-version"';
            if (args.some((arg) => arg.includes("/collaborators/admin-user/"))) return "admin";
            return "read";
        });

        expect(await createGhAdapter().isSkipAuthorized(42, "skip-version")).toBe(true);
        const calls = ghCalls();
        expect(
            calls.some((args) =>
                args.some((arg) => arg.includes("/collaborators/admin-user/permission")),
            ),
        ).toBe(true);
        expect(
            calls.some((args) =>
                args.some((arg) => arg.includes("/collaborators/outsider/permission")),
            ),
        ).toBe(false);
    });

    it("rejects when the label was unlabeled last, even by an outsider after an admin", async () => {
        const timeline = JSON.stringify([
            [
                {
                    event: "labeled",
                    label: { name: "skip-version" },
                    actor: { login: "admin-user" },
                },
                {
                    event: "unlabeled",
                    label: { name: "skip-version" },
                    actor: { login: "outsider" },
                },
            ],
        ]);
        ghRespond((args) => {
            if (args.some((arg) => arg.includes("/timeline"))) return timeline;
            if (args.some((arg) => arg.includes("/labels"))) return '"skip-version"';
            return "admin";
        });

        expect(await createGhAdapter().isSkipAuthorized(42, "skip-version")).toBe(false);
        expect(ghCalls().some((args) => args.some((arg) => arg.includes("/collaborators/")))).toBe(
            false,
        );
    });

    it("rejects when the last labeled event has an invalid actor login", async () => {
        const timeline = JSON.stringify([
            [
                {
                    event: "labeled",
                    label: { name: "skip-version" },
                    actor: { login: "admin-user" },
                },
                {
                    event: "labeled",
                    label: { name: "skip-version" },
                    actor: { login: "../../issues/1/comments?x=1#bad" },
                },
            ],
        ]);
        ghRespond((args) => {
            if (args.some((arg) => arg.includes("/timeline"))) return timeline;
            if (args.some((arg) => arg.includes("/labels"))) return '"skip-version"';
            return "admin";
        });

        expect(await createGhAdapter().isSkipAuthorized(42, "skip-version")).toBe(false);
        const calls = ghCalls();
        expect(calls.some((args) => args.some((arg) => arg.includes("/collaborators/")))).toBe(
            false,
        );
        expect(calls.some((args) => args.some((arg) => arg.includes("?x=1")))).toBe(false);
    });

    it("PATCHes an existing marker comment across multiple pages", async () => {
        const comments = jsonLines(
            { id: 1, body: "unrelated" },
            { id: 2, body: "<!-- etiquetar --> old" },
            { id: 3, body: "another" },
        );
        ghRespond((args) =>
            args.some((arg) => arg.includes("issues/42/comments")) ? comments : "",
        );

        await createGhAdapter().postPrComment(42, "<!-- etiquetar -->", "new body");
        const calls = ghCalls();
        expect(calls[0]).toEqual([
            "api",
            "repos/{owner}/{repo}/issues/42/comments",
            "--paginate",
            "--jq",
            ".[] | {id: .id, body: .body}",
        ]);
        expect(calls[1]).toEqual([
            "api",
            "repos/{owner}/{repo}/issues/comments/2",
            "-X",
            "PATCH",
            "-f",
            "body=new body",
        ]);
        expect(calls[0].includes("--slurp") && calls[0].includes("--jq")).toBe(false);
    });

    it("creates a comment when no marker comment exists", async () => {
        const comments = jsonLines({ id: 1, body: "unrelated" }, { id: 2, body: "other" });
        ghRespond((args) =>
            args.some((arg) => arg.includes("issues/42/comments")) ? comments : "",
        );

        await createGhAdapter().postPrComment(42, "<!-- etiquetar -->", "new body");
        const calls = ghCalls();
        expect(calls).toEqual([
            [
                "api",
                "repos/{owner}/{repo}/issues/42/comments",
                "--paginate",
                "--jq",
                ".[] | {id: .id, body: .body}",
            ],
            ["pr", "comment", "42", "--body-file", "-"],
        ]);
        expect(spawn.mock.results[1].value.stdin.end).toHaveBeenCalledWith("new body");
        expect(execFile).not.toHaveBeenCalled();
        expect(execFileSync).not.toHaveBeenCalled();
    });

    it("matches label names case-insensitively", async () => {
        const timeline = JSON.stringify([
            [
                {
                    event: "labeled",
                    label: { name: "Skip-Version" },
                    actor: { login: "alice" },
                },
            ],
        ]);
        ghRespond((args) => {
            if (args.some((arg) => arg.includes("/timeline"))) return timeline;
            if (args.some((arg) => arg.includes("/labels"))) return '"SKIP-VERSION"';
            return "admin";
        });

        expect(await createGhAdapter().isSkipAuthorized(42, "skip-version")).toBe(true);
        expectLiteralIssuePaths(ghCalls());
        expect(
            ghCalls().some((args) =>
                args.some((arg) => arg.includes("/collaborators/alice/permission")),
            ),
        ).toBe(true);
    });

    it("rejects an empty pr comment marker before querying comments", async () => {
        await expect(createGhAdapter().postPrComment(42, "  \t\n", "new body")).rejects.toThrow(
            /pr_comment_marker must not be empty/,
        );
        expect(spawn).not.toHaveBeenCalled();
    });

    describe("createRelease", () => {
        it("creates a stable release with --verify-tag and assets", async () => {
            ghRespond(() => "");

            await createGhAdapter().createRelease({
                tag: "v1.2.3",
                name: "Release 1.2.3",
                notes: "Release notes",
                assets: ["dist/a.tar.gz"],
                prerelease: false,
            });

            expect(ghCalls()).toEqual([
                [
                    "release",
                    "create",
                    "v1.2.3",
                    "--title",
                    "Release 1.2.3",
                    "--notes",
                    "Release notes",
                    "--verify-tag",
                    "dist/a.tar.gz",
                ],
            ]);
        });

        it("adds --prerelease when requested", async () => {
            ghRespond(() => "");

            await createGhAdapter().createRelease({
                tag: "v1.3.0-rc.1",
                name: "Release 1.3.0-rc.1",
                notes: "Release candidate",
                assets: ["dist/a.tar.gz", "dist/b.tar.gz"],
                prerelease: true,
            });

            expect(ghCalls()).toEqual([
                [
                    "release",
                    "create",
                    "v1.3.0-rc.1",
                    "--title",
                    "Release 1.3.0-rc.1",
                    "--notes",
                    "Release candidate",
                    "--verify-tag",
                    "--prerelease",
                    "dist/a.tar.gz",
                    "dist/b.tar.gz",
                ],
            ]);
        });
    });

    describe("getLatestTag", () => {
        it("lists all tags and picks the first with a version suffix for the prefix", async () => {
            gitRespond((args) => {
                if (args[0] === "tag") return "nightly\nv2\nv1.10.0\nv1.2.3\nrelease-9.9.9";
                if (args[0] === "rev-list") return "abc123";
                return "";
            });

            await expect(createGhAdapter().getLatestTag("v")).resolves.toEqual({
                name: "v1.10.0",
                sha: "abc123",
            });
            expect(gitCalls()).toEqual([
                ["tag", "--list", "--sort=-v:refname"],
                ["rev-list", "-n", "1", "v1.10.0"],
            ]);
        });

        it("accepts prerelease and build suffixes", async () => {
            gitRespond((args) => {
                if (args[0] === "tag") return "v1.3.0-rc.1+build.5\nv1.2.3";
                if (args[0] === "rev-list") return "def456";
                return "";
            });

            await expect(createGhAdapter().getLatestTag("v")).resolves.toEqual({
                name: "v1.3.0-rc.1+build.5",
                sha: "def456",
            });
        });

        it("ignores tags whose suffix is not valid semver", async () => {
            gitRespond((args) => {
                if (args[0] === "tag") return "v01.2.3\nv1.2\nv1.2.3.4\nv1.2.3-\nvx.y.z";
                return "";
            });

            await expect(createGhAdapter().getLatestTag("v")).resolves.toBeUndefined();
            expect(gitCalls()).toEqual([["tag", "--list", "--sort=-v:refname"]]);
        });

        it("requires the remainder after the prefix to be the version", async () => {
            gitRespond((args) => {
                if (args[0] === "tag") return "v1.2.3";
                return "";
            });

            await expect(createGhAdapter().getLatestTag("rel-")).resolves.toBeUndefined();
            expect(gitCalls()).toEqual([["tag", "--list", "--sort=-v:refname"]]);
        });

        it("matches bare version tags with an empty prefix", async () => {
            gitRespond((args) => {
                if (args[0] === "tag") return "v9.9.9\n2.0.0\n1.2.3";
                if (args[0] === "rev-list") return "abc123";
                return "";
            });

            await expect(createGhAdapter().getLatestTag("")).resolves.toEqual({
                name: "2.0.0",
                sha: "abc123",
            });
        });

        it("returns undefined when there are no tags", async () => {
            gitRespond(() => "");

            await expect(createGhAdapter().getLatestTag("v")).resolves.toBeUndefined();
            expect(gitCalls()).toEqual([["tag", "--list", "--sort=-v:refname"]]);
        });
    });

    describe("getPullRequest", () => {
        it("populates mergeSha from mergeCommit.oid and requests mergeCommit", async () => {
            ghRespond(() =>
                JSON.stringify({
                    number: 42,
                    title: "feat: add thing",
                    labels: [{ name: "minor" }],
                    body: "Closes #7",
                    state: "MERGED",
                    mergeCommit: { oid: "abc123merge" },
                }),
            );

            const pr = await createGhAdapter().getPullRequest(42);

            expect(pr).toEqual({
                number: 42,
                title: "feat: add thing",
                labels: ["minor"],
                body: "Closes #7",
                merged: true,
                mergeSha: "abc123merge",
                closesIssues: [7],
            });
            expect(ghCalls()).toEqual([
                ["pr", "view", "42", "--json", "number,title,labels,body,state,mergeCommit"],
            ]);
        });

        it("leaves mergeSha undefined when mergeCommit is null", async () => {
            ghRespond(() =>
                JSON.stringify({
                    number: 42,
                    title: "feat: add thing",
                    labels: [],
                    body: "",
                    state: "OPEN",
                    mergeCommit: null,
                }),
            );

            const pr = await createGhAdapter().getPullRequest(42);

            expect(pr.merged).toBe(false);
            expect(pr.mergeSha).toBeUndefined();
            expect(ghCalls()).toEqual([
                ["pr", "view", "42", "--json", "number,title,labels,body,state,mergeCommit"],
            ]);
        });

        it("leaves mergeSha undefined when mergeCommit is absent", async () => {
            ghRespond(() =>
                JSON.stringify({
                    number: 42,
                    title: "feat: add thing",
                    labels: [],
                    body: "",
                    state: "OPEN",
                }),
            );

            const pr = await createGhAdapter().getPullRequest(42);

            expect(pr.mergeSha).toBeUndefined();
        });
    });

    describe("isAncestor", () => {
        it("resolves true when git merge-base --is-ancestor exits 0", async () => {
            gitRespond(() => "");

            await expect(createGhAdapter().isAncestor?.("anc123", "desc456")).resolves.toBe(true);
            expect(gitCalls()).toEqual([["merge-base", "--is-ancestor", "anc123", "desc456"]]);
        });

        it("resolves false when git merge-base --is-ancestor fails", async () => {
            gitRespond(() => {
                throw new Error("exit code 1");
            });

            await expect(createGhAdapter().isAncestor?.("anc123", "desc456")).resolves.toBe(false);
            expect(gitCalls()).toEqual([["merge-base", "--is-ancestor", "anc123", "desc456"]]);
        });
    });

    describe("commitFiles", () => {
        it("commits with the configured git identity", async () => {
            gitRespond((args) => {
                if (args[0] === "diff") return "src/a.ts";
                if (args[0] === "config" && args[2] === "user.email") return "bot@example.com";
                if (args[0] === "config" && args[2] === "user.name") return "Bot";
                return "";
            });

            await createGhAdapter().commitFiles(["src/a.ts"], "chore: update");

            expect(gitCalls()).toEqual([
                ["add", "--", "src/a.ts"],
                ["diff", "--cached", "--name-only", "--", "src/a.ts"],
                ["config", "--get", "user.email"],
                ["config", "--get", "user.name"],
                ["commit", "-m", "chore: update", "--", "src/a.ts"],
                ["push", "origin", "HEAD"],
            ]);
        });

        it("falls back to the github-actions identity when git config is unset", async () => {
            gitRespond((args) => {
                if (args[0] === "diff") return "src/a.ts";
                if (args[0] === "config") throw new Error("not set");
                return "";
            });

            await createGhAdapter().commitFiles(["src/a.ts"], "chore: update");

            expect(gitCalls()).toEqual([
                ["add", "--", "src/a.ts"],
                ["diff", "--cached", "--name-only", "--", "src/a.ts"],
                ["config", "--get", "user.email"],
                ["config", "--get", "user.name"],
                [
                    "-c",
                    "user.name=github-actions[bot]",
                    "-c",
                    "user.email=41898282+github-actions[bot]@users.noreply.github.com",
                    "commit",
                    "-m",
                    "chore: update",
                    "--",
                    "src/a.ts",
                ],
                ["push", "origin", "HEAD"],
            ]);
            expect(gitCalls().filter((args) => args.includes("commit"))).toHaveLength(1);
        });

        it("falls back to the github-actions identity when either value is empty", async () => {
            gitRespond((args) => {
                if (args[0] === "diff") return "src/a.ts";
                if (args[0] === "config" && args[2] === "user.email") return "bot@example.com";
                if (args[0] === "config" && args[2] === "user.name") return "";
                return "";
            });

            await createGhAdapter().commitFiles(["src/a.ts"], "chore: update");

            const commitCalls = gitCalls().filter((args) => args.includes("commit"));
            expect(commitCalls).toEqual([
                [
                    "-c",
                    "user.name=github-actions[bot]",
                    "-c",
                    "user.email=41898282+github-actions[bot]@users.noreply.github.com",
                    "commit",
                    "-m",
                    "chore: update",
                    "--",
                    "src/a.ts",
                ],
            ]);
        });

        it("rolls back the local commit and unstages paths when push fails", async () => {
            gitRespond((args) => {
                if (args[0] === "diff") return "src/a.ts\nsrc/b.ts";
                if (args[0] === "config" && args[2] === "user.email") return "bot@example.com";
                if (args[0] === "config" && args[2] === "user.name") return "Bot";
                if (args[0] === "push") throw new Error("push denied");
                return "";
            });

            await expect(
                createGhAdapter().commitFiles(["src/a.ts", "src/b.ts"], "chore: update"),
            ).rejects.toThrow(/push denied/);

            expect(gitCalls()).toEqual([
                ["add", "--", "src/a.ts", "src/b.ts"],
                ["diff", "--cached", "--name-only", "--", "src/a.ts", "src/b.ts"],
                ["config", "--get", "user.email"],
                ["config", "--get", "user.name"],
                ["commit", "-m", "chore: update", "--", "src/a.ts", "src/b.ts"],
                ["push", "origin", "HEAD"],
                ["reset", "--soft", "HEAD~1"],
                ["restore", "--staged", "--", "src/a.ts", "src/b.ts"],
            ]);
        });

        it("still rejects with the push error when rollback cleanup fails", async () => {
            gitRespond((args) => {
                if (args[0] === "diff") return "src/a.ts";
                if (args[0] === "config" && args[2] === "user.email") return "bot@example.com";
                if (args[0] === "config" && args[2] === "user.name") return "Bot";
                if (args[0] === "push") throw new Error("push denied");
                if (args[0] === "reset") throw new Error("reset failed");
                if (args[0] === "restore") throw new Error("restore failed");
                return "";
            });

            await expect(
                createGhAdapter().commitFiles(["src/a.ts"], "chore: update"),
            ).rejects.toThrow(/push denied/);

            expect(gitCalls()).toEqual([
                ["add", "--", "src/a.ts"],
                ["diff", "--cached", "--name-only", "--", "src/a.ts"],
                ["config", "--get", "user.email"],
                ["config", "--get", "user.name"],
                ["commit", "-m", "chore: update", "--", "src/a.ts"],
                ["push", "origin", "HEAD"],
                ["reset", "--soft", "HEAD~1"],
                ["restore", "--staged", "--", "src/a.ts"],
            ]);
        });

        it("does not roll back when add fails", async () => {
            gitRespond((args) => {
                if (args[0] === "add") throw new Error("add failed");
                return "";
            });

            await expect(
                createGhAdapter().commitFiles(["src/a.ts"], "chore: update"),
            ).rejects.toThrow(/add failed/);

            expect(gitCalls()).toEqual([["add", "--", "src/a.ts"]]);
        });

        it("unstages paths and rethrows the original error when commit fails", async () => {
            gitRespond((args) => {
                if (args[0] === "diff") return "src/a.ts";
                if (args[0] === "config" && args[2] === "user.email") return "bot@example.com";
                if (args[0] === "config" && args[2] === "user.name") return "Bot";
                if (args.includes("commit")) throw new Error("commit failed");
                return "";
            });

            await expect(
                createGhAdapter().commitFiles(["src/a.ts", "src/b.ts"], "chore: update"),
            ).rejects.toThrow(/commit failed/);

            expect(gitCalls()).toEqual([
                ["add", "--", "src/a.ts", "src/b.ts"],
                ["diff", "--cached", "--name-only", "--", "src/a.ts", "src/b.ts"],
                ["config", "--get", "user.email"],
                ["config", "--get", "user.name"],
                ["commit", "-m", "chore: update", "--", "src/a.ts", "src/b.ts"],
                ["reset", "-q", "--", "src/a.ts", "src/b.ts"],
            ]);
            expect(gitCalls().some((args) => args[0] === "restore")).toBe(false);
            expect(gitCalls().some((args) => args[0] === "push")).toBe(false);
        });

        it("still rethrows the commit error when unstaging fails", async () => {
            gitRespond((args) => {
                if (args[0] === "diff") return "src/a.ts";
                if (args[0] === "config" && args[2] === "user.email") return "bot@example.com";
                if (args[0] === "config" && args[2] === "user.name") return "Bot";
                if (args.includes("commit")) throw new Error("commit failed");
                if (args[0] === "reset") throw new Error("reset failed");
                return "";
            });

            await expect(
                createGhAdapter().commitFiles(["src/a.ts"], "chore: update"),
            ).rejects.toThrow(/commit failed/);

            expect(gitCalls()).toEqual([
                ["add", "--", "src/a.ts"],
                ["diff", "--cached", "--name-only", "--", "src/a.ts"],
                ["config", "--get", "user.email"],
                ["config", "--get", "user.name"],
                ["commit", "-m", "chore: update", "--", "src/a.ts"],
                ["reset", "-q", "--", "src/a.ts"],
            ]);
        });
    });

    describe("createTag", () => {
        it("creates and pushes a new tag", async () => {
            gitRespond((args) => {
                if (args[0] === "rev-parse") throw new Error("no such tag");
                return "";
            });

            await createGhAdapter().createTag("v1.2.3", "abc123");

            expect(gitCalls()).toEqual([
                ["rev-parse", "-q", "--verify", "refs/tags/v1.2.3"],
                ["tag", "v1.2.3", "abc123"],
                ["push", "origin", "v1.2.3"],
            ]);
        });

        it("skips creation and push when local and remote tags already point at the sha", async () => {
            const sha = "abc123";
            gitRespond((args) => {
                if (args[0] === "rev-parse") return sha;
                if (args[0] === "ls-remote") return `${sha}\trefs/tags/v1.2.3`;
                return "";
            });

            await createGhAdapter().createTag("v1.2.3", sha);

            expect(gitCalls()).toEqual([
                ["rev-parse", "-q", "--verify", "refs/tags/v1.2.3"],
                ["ls-remote", "--tags", "origin", "refs/tags/v1.2.3"],
            ]);
        });

        it("pushes when the local tag matches but the remote tag is missing or differs", async () => {
            const sha = "abc123";
            gitRespond((args) => (args[0] === "rev-parse" ? sha : ""));

            await createGhAdapter().createTag("v1.2.3", sha);

            expect(gitCalls()).toEqual([
                ["rev-parse", "-q", "--verify", "refs/tags/v1.2.3"],
                ["ls-remote", "--tags", "origin", "refs/tags/v1.2.3"],
                ["push", "origin", "v1.2.3"],
            ]);
        });

        it("throws a clear error when the local tag points at a different sha", async () => {
            gitRespond((args) => (args[0] === "rev-parse" ? "deadbeef" : ""));

            await expect(createGhAdapter().createTag("v1.2.3", "abc123")).rejects.toThrow(
                /tag 'v1\.2\.3' already exists at deadbeef, expected abc123/,
            );
            expect(gitCalls()).toEqual([["rev-parse", "-q", "--verify", "refs/tags/v1.2.3"]]);
        });
    });
});
