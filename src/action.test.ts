import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Config } from "./config.js";

const applyRelease = vi.fn(async () => ({ diagnostics: [], skipped: false }));
const checkPr = vi.fn(async () => ({ diagnostics: [], skipped: false }));
const createGhAdapter = vi.fn(() => ({
    getPullRequest: vi.fn(),
    getIssue: vi.fn(),
    getLatestTag: vi.fn(),
    getHeadSha: vi.fn(),
    isSkipAuthorized: vi.fn(),
    commitFiles: vi.fn(),
    createTag: vi.fn(),
    createRelease: vi.fn(),
    postPrComment: vi.fn(),
}));
const loadConfig = vi.fn(
    (): Config => ({
        workflow: {
            label: { major: "breaking", minor: "feature", patch: "fix" },
            release: { release_at: null, labels: {} },
            pr_title: { major: [], minor: [], patch: [] },
            policies: {
                sources: ["pr_labels"],
                tag_prefix: "v",
                skip_version_label: "skip-version",
            },
            files: {
                version_patterns: [],
                decision_trace_file: null,
                release_notes_file: null,
                changelog_file: null,
                changelog_title_template: "## [{version}]({release_url})",
                changelog_entry_template: "- [{commit_title}]({commit_url})\n  {commit_msg}",
                apply_changes: true,
            },
            dist: { command: null, dir: null },
            publish: {
                create_tag: true,
                create_release: true,
                dry_run: false,
                pr_comment: true,
                pr_comment_marker: "<!-- etiquetar:release-summary -->",
            },
        },
        version: {
            format: "{major}.{minor}.{patch}",
            formats: {},
        } as Config["version"],
    }),
);

const { execFileSync } = vi.hoisted(() => ({ execFileSync: vi.fn() }));

vi.mock("node:child_process", () => ({ execFileSync }));
vi.mock("./adapters/gh.js", () => ({ createGhAdapter }));
vi.mock("./config.js", () => ({ loadConfig }));
vi.mock("./core/apply.js", () => ({ applyRelease, checkPr, formatPlan: () => "" }));

let dir: string;
const envKeys = [
    "INPUT_CONFIG",
    "INPUT_PR",
    "INPUT_DOCTOR",
    "INPUT_DRY_RUN",
    "INPUT_PR_COMMENT",
    "INPUT_SKIP_RELEASE",
    "GITHUB_EVENT_NAME",
    "GITHUB_EVENT_PATH",
    "GITHUB_OUTPUT",
];
let savedEnv: Record<string, string | undefined>;

beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "etiquetar-action-"));
    savedEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
    for (const key of envKeys) {
        delete process.env[key];
    }
    process.env.GITHUB_EVENT_NAME = "push";
    applyRelease.mockClear();
    checkPr.mockClear();
    execFileSync.mockReset();
    createGhAdapter.mockClear();
    loadConfig.mockClear();
});

afterEach(() => {
    for (const key of envKeys) {
        const value = savedEnv[key];
        if (value === undefined) {
            delete process.env[key];
        } else {
            process.env[key] = value;
        }
    }
    rmSync(dir, { recursive: true, force: true });
    vi.resetModules();
});

/** Import action.ts fresh so its top-level main() runs against the current env. */
async function runAction(
    event: Record<string, unknown> = { ref: "refs/heads/main" },
    options: { omitPr?: boolean } = {},
) {
    const eventFile = join(dir, "event.json");
    writeFileSync(eventFile, JSON.stringify(event), "utf8");
    process.env.GITHUB_EVENT_PATH = eventFile;
    if (!options.omitPr) {
        process.env.INPUT_PR = "42";
    }
    await import("./action.js");
    // main() is async; allow its microtasks to settle before asserting.
    await new Promise((resolve) => setImmediate(resolve));
}

describe("action bool inputs", () => {
    it('treats INPUT_DRY_RUN="true" as true', async () => {
        process.env.INPUT_DRY_RUN = "true";
        await runAction();
        expect(applyRelease).toHaveBeenCalledWith(
            expect.anything(),
            expect.anything(),
            42,
            expect.objectContaining({ dry_run: true }),
        );
    });

    it('treats INPUT_DRY_RUN="false" as false', async () => {
        process.env.INPUT_DRY_RUN = "false";
        await runAction();
        expect(applyRelease).toHaveBeenCalledWith(
            expect.anything(),
            expect.anything(),
            42,
            expect.objectContaining({ dry_run: false }),
        );
    });

    it.each([
        ["TRUE", true],
        ["False", false],
    ])('treats INPUT_DRY_RUN="%s" as %s (case-insensitive)', async (value, expected) => {
        process.env.INPUT_DRY_RUN = value;
        await runAction();
        expect(applyRelease).toHaveBeenCalledWith(
            expect.anything(),
            expect.anything(),
            42,
            expect.objectContaining({ dry_run: expected }),
        );
    });

    it("leaves unset bool inputs undefined so config defaults apply", async () => {
        await runAction();
        expect(applyRelease).toHaveBeenCalledWith(
            expect.anything(),
            expect.anything(),
            42,
            expect.objectContaining({
                doctor: undefined,
                dry_run: undefined,
                skipRelease: undefined,
            }),
        );
    });

    it('treats INPUT_SKIP_RELEASE="true" as true', async () => {
        process.env.INPUT_SKIP_RELEASE = "true";
        await runAction();
        expect(applyRelease).toHaveBeenCalledWith(
            expect.anything(),
            expect.anything(),
            42,
            expect.objectContaining({ skipRelease: true }),
        );
    });

    it('treats INPUT_DOCTOR="true" as true', async () => {
        process.env.INPUT_DOCTOR = "true";
        await runAction();
        expect(applyRelease).toHaveBeenCalledWith(
            expect.anything(),
            expect.anything(),
            42,
            expect.objectContaining({ doctor: true }),
        );
    });

    it('treats INPUT_PR_COMMENT="true" as true on a PR event', async () => {
        process.env.GITHUB_EVENT_NAME = "pull_request";
        process.env.INPUT_PR_COMMENT = "true";
        await runAction({ pull_request: { number: 42 } });
        expect(checkPr).toHaveBeenCalledWith(
            expect.anything(),
            expect.anything(),
            42,
            expect.objectContaining({ prComment: true }),
        );
    });

    it('treats INPUT_PR_COMMENT="false" as false on a PR event', async () => {
        process.env.GITHUB_EVENT_NAME = "pull_request";
        process.env.INPUT_PR_COMMENT = "false";
        await runAction({ pull_request: { number: 42 } });
        expect(checkPr).toHaveBeenCalledWith(
            expect.anything(),
            expect.anything(),
            42,
            expect.objectContaining({ prComment: false }),
        );
    });

    it.each(["INPUT_DRY_RUN", "INPUT_PR_COMMENT", "INPUT_DOCTOR", "INPUT_SKIP_RELEASE"])(
        "rejects an invalid %s value",
        async (key) => {
            process.env[key] = "yes";
            const prCommentInput = key === "INPUT_PR_COMMENT";
            if (prCommentInput) {
                process.env.GITHUB_EVENT_NAME = "pull_request";
            }
            const error = vi.spyOn(console, "error").mockImplementation(() => {});
            try {
                await runAction(prCommentInput ? { pull_request: { number: 42 } } : undefined);
                expect(error).toHaveBeenCalledWith(
                    `invalid ${key} 'yes'; expected 'true' or 'false'`,
                );
                expect(process.exitCode).toBe(1);
                expect(applyRelease).not.toHaveBeenCalled();
                expect(checkPr).not.toHaveBeenCalled();
            } finally {
                process.exitCode = 0;
                error.mockRestore();
            }
        },
    );
});

describe("action workflow_dispatch PR resolution", () => {
    it("finds the merged PR by SHA when no PR is given explicitly or by the event", async () => {
        process.env.GITHUB_EVENT_NAME = "workflow_dispatch";
        execFileSync.mockImplementation((command: string) =>
            command === "git" ? "abc123sha\n" : "99\n",
        );
        await runAction({ ref: "refs/heads/main" }, { omitPr: true });
        expect(execFileSync).toHaveBeenCalledWith(
            "gh",
            [
                "api",
                "repos/{owner}/{repo}/commits/abc123sha/pulls",
                "--jq",
                "[.[] | select(.merged_at != null)][0].number // 0",
            ],
            expect.anything(),
        );
        expect(applyRelease).toHaveBeenCalledWith(
            expect.anything(),
            expect.anything(),
            99,
            expect.anything(),
        );
    });
});

describe("action push PR resolution", () => {
    it("skips the release with exit 0 on push when no merged PR is found for the commit", async () => {
        // GITHUB_EVENT_NAME is "push" (set in beforeEach).
        execFileSync.mockImplementation((command: string) =>
            command === "git" ? "abc123sha\n" : "0\n",
        );
        const write = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
        try {
            await runAction({ ref: "refs/heads/main" }, { omitPr: true });
            expect(execFileSync).toHaveBeenCalledWith(
                "gh",
                [
                    "api",
                    "repos/{owner}/{repo}/commits/abc123sha/pulls",
                    "--jq",
                    "[.[] | select(.merged_at != null)][0].number // 0",
                ],
                expect.anything(),
            );
            expect(write).toHaveBeenCalledWith(
                "no merged pull request found for this commit; skipping\n",
            );
            expect(applyRelease).not.toHaveBeenCalled();
            expect(checkPr).not.toHaveBeenCalled();
            expect(process.exitCode).not.toBe(1);
        } finally {
            write.mockRestore();
            process.exitCode = 0;
        }
    });

    it("skips the release on push when the commits/pulls lookup fails", async () => {
        execFileSync.mockImplementation((command: string) => {
            if (command === "git") {
                return "abc123sha\n";
            }
            throw new Error("gh api failed");
        });
        const write = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
        try {
            await runAction({ ref: "refs/heads/main" }, { omitPr: true });
            expect(write).toHaveBeenCalledWith(
                "no merged pull request found for this commit; skipping\n",
            );
            expect(applyRelease).not.toHaveBeenCalled();
            expect(checkPr).not.toHaveBeenCalled();
            expect(process.exitCode).not.toBe(1);
        } finally {
            write.mockRestore();
            process.exitCode = 0;
        }
    });

    it("still throws on a PR event with no pull request number", async () => {
        process.env.GITHUB_EVENT_NAME = "pull_request";
        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        try {
            await runAction({ pull_request: {} }, { omitPr: true });
            expect(error).toHaveBeenCalledWith(
                "no pull request found for this event; set INPUT_PR or GH_TOKEN",
            );
            expect(process.exitCode).toBe(1);
            expect(applyRelease).not.toHaveBeenCalled();
            expect(checkPr).not.toHaveBeenCalled();
        } finally {
            process.exitCode = 0;
            error.mockRestore();
        }
    });
});
