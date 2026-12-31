import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { packDist } from "../adapters/gh.js";
import { type Config, parseConfigDocument } from "../config.js";
import { type ApplyDeps, applyRelease, checkPr } from "./apply.js";
import { applyVersionPatterns, writeOutputs } from "./files.js";
import { VersionChangeError } from "./plan.js";
import type { Commit, PlatformAdapter, PullRequest } from "./types.js";

const config: Config = parseConfigDocument(`
workflow:
    label: { major: breaking, minor: feature, patch: fix }
    release: { release_at: patch, labels: { rc: release:rc } }
    policies: { sources: [pr], tag_prefix: v }
    files:
        version_patterns: []
        decision_trace_file: null
        release_notes_file: null
        changelog_file: null
        apply_changes: true
    dist:
        command: npm run build
        dir: dist
    publish:
        create_tag: true
        create_release: true
        dry_run: false
        pr_comment: false
version:
    format: "{major}.{minor}.{patch}"
    formats:
        rc: "{version}-rc.{code}"
`);

function mockAdapter(labels: string[] = ["feature"], skipAuthorized = false) {
    return {
        getPullRequest: vi.fn(
            async (): Promise<PullRequest> => ({
                number: 42,
                title: "Add feature",
                labels,
                body: "",
                merged: true,
                closesIssues: [] as number[],
                mergeSha: undefined,
            }),
        ),
        getIssue: vi.fn(async (number: number) => ({
            number,
            title: "Issue",
            labels: [] as string[],
        })),
        getLatestTag: vi.fn(async () => ({ name: "v1.2.3", sha: "abc" })),
        getHeadSha: vi.fn(async () => "def"),
        isSkipAuthorized: vi.fn(async () => skipAuthorized),
        isAncestor: vi.fn(async (_ancestor: string, _descendant: string) => false),
        getPrCommits: vi.fn(async (): Promise<Commit[]> => []),
        commitFiles: vi.fn(async () => {}),
        createTag: vi.fn(async () => {}),
        createRelease: vi.fn(async () => {}),
        postPrComment: vi.fn(async () => {}),
    } satisfies PlatformAdapter;
}

function configWithSources(sources: Config["workflow"]["policies"]["sources"]): Config {
    return {
        ...config,
        workflow: {
            ...config.workflow,
            policies: { ...config.workflow.policies, sources },
        },
    };
}

function mockDeps(): ApplyDeps {
    return {
        runDistCommands: vi.fn(),
        packDist: vi.fn(() => "/tmp/opencode/dist-1.3.0-dist.tar.gz"),
        applyVersionPatterns: vi.fn(() => ["package.json"]),
        writeOutputs: vi.fn(() => ["DECISION.md"]),
    };
}

describe("applyRelease with mocked adapter and deps", () => {
    it("commits files, builds dist, creates tag and release with asset", async () => {
        const adapter = mockAdapter();
        const deps = mockDeps();
        const result = await applyRelease(config, adapter, 42, {}, deps);

        expect(result.plan?.version).toBe("1.3.0");
        expect(result.plan?.sources).toEqual(["pr_labels"]);
        expect(result.plan?.tag).toBe("v1.3.0");
        expect(result.plan?.released).toBe(true);
        expect(deps.writeOutputs).toHaveBeenCalledWith(
            config.workflow.files,
            expect.objectContaining({ released: true }),
            expect.objectContaining({
                assets: ["dist-1.3.0-dist.tar.gz"],
                releaseUrl: expect.stringContaining("/releases/tag/v1.3.0"),
            }),
        );
        expect(deps.applyVersionPatterns).toHaveBeenCalledWith(config.workflow.files, "1.3.0");
        expect(adapter.commitFiles).toHaveBeenCalledWith(
            ["package.json", "DECISION.md"],
            "chore: release v1.3.0",
        );
        expect(deps.runDistCommands).toHaveBeenCalledWith("npm run build");
        expect(deps.packDist).toHaveBeenCalledWith("dist", "1.3.0");
        // Dist is built and packed before the bump commit is pushed.
        expect(vi.mocked(deps.packDist).mock.invocationCallOrder[0]).toBeLessThan(
            vi.mocked(adapter.commitFiles).mock.invocationCallOrder[0],
        );
        expect(adapter.createTag).toHaveBeenCalledWith("v1.3.0", "def");
        expect(adapter.createRelease).toHaveBeenCalledWith({
            tag: "v1.3.0",
            name: "v1.3.0",
            notes: expect.stringContaining("Add feature"),
            assets: ["/tmp/opencode/dist-1.3.0-dist.tar.gz"],
            prerelease: false,
        });
    });

    it("tags the current HEAD sha when no files were committed", async () => {
        const adapter = mockAdapter();
        const deps: ApplyDeps = {
            ...mockDeps(),
            applyVersionPatterns: vi.fn(() => []),
            writeOutputs: vi.fn(() => []),
        };
        await applyRelease(config, adapter, 42, {}, deps);
        expect(adapter.commitFiles).not.toHaveBeenCalled();
        expect(adapter.getHeadSha).toHaveBeenCalledOnce();
        expect(adapter.createTag).toHaveBeenCalledWith("v1.3.0", "def");
    });

    it("marks the release as prerelease when the version contains a hyphen", async () => {
        const adapter = mockAdapter(["release:rc"]);
        const deps = mockDeps();
        await applyRelease(config, adapter, 42, {}, deps);
        expect(adapter.createRelease).toHaveBeenCalledWith(
            expect.objectContaining({ prerelease: true }),
        );
    });

    it("renders changelog entries from the PR commit messages", async () => {
        const adapter = mockAdapter();
        adapter.getPrCommits.mockResolvedValue([
            { sha: "aaa", messageHeadline: "feat: first commit", messageBody: "Details 1" },
            { sha: "bbb", messageHeadline: "fix: second commit", messageBody: "" },
        ]);
        const configWithChangelog = {
            ...config,
            workflow: {
                ...config.workflow,
                files: { ...config.workflow.files, changelog_file: "CHANGELOG.md" },
            },
        };
        const deps = {
            ...mockDeps(),
            writeOutputs: vi.fn(() => []),
            applyVersionPatterns: vi.fn(() => []),
            commitFiles: vi.fn(async () => {}),
        };
        await applyRelease(configWithChangelog, adapter, 42, {}, deps);
        expect(deps.writeOutputs).toHaveBeenCalledWith(
            configWithChangelog.workflow.files,
            expect.anything(),
            expect.objectContaining({
                entries: [
                    {
                        commitTitle: "feat: first commit",
                        commitUrl: expect.stringContaining("/commit/aaa"),
                        commitMsg: "Details 1",
                        prNumber: 42,
                    },
                    {
                        commitTitle: "fix: second commit",
                        commitUrl: expect.stringContaining("/commit/bbb"),
                        commitMsg: undefined,
                        prNumber: 42,
                    },
                ],
            }),
        );
    });

    it("uses the PR body as the commit message for a single-commit squash merge", async () => {
        const adapter = mockAdapter();
        adapter.getPullRequest.mockResolvedValue({
            number: 42,
            title: "feat: add check",
            labels: ["feature"],
            body: "## Summary\nDetails of the change",
            merged: true,
            closesIssues: [],
        });
        adapter.getPrCommits.mockResolvedValue([
            { sha: "aaa", messageHeadline: "feat: add check", messageBody: "" },
        ]);
        const configWithChangelog = {
            ...config,
            workflow: {
                ...config.workflow,
                files: { ...config.workflow.files, changelog_file: "CHANGELOG.md" },
            },
        };
        const deps = {
            ...mockDeps(),
            writeOutputs: vi.fn(() => []),
            applyVersionPatterns: vi.fn(() => []),
            commitFiles: vi.fn(async () => {}),
        };
        await applyRelease(configWithChangelog, adapter, 42, {}, deps);
        expect(deps.writeOutputs).toHaveBeenCalledWith(
            configWithChangelog.workflow.files,
            expect.anything(),
            expect.objectContaining({
                entries: [
                    expect.objectContaining({
                        commitTitle: "feat: add check",
                        commitMsg: "## Summary\nDetails of the change",
                    }),
                ],
            }),
        );
    });

    it("skips release creation and dist build when skipRelease is set", async () => {
        const adapter = mockAdapter();
        const deps = mockDeps();
        const result = await applyRelease(config, adapter, 42, { skipRelease: true }, deps);
        expect(result.plan?.released).toBe(false);
        expect(deps.writeOutputs).toHaveBeenCalledWith(
            config.workflow.files,
            expect.objectContaining({ released: false }),
            expect.any(Object),
        );
        expect(adapter.createTag).toHaveBeenCalledOnce();
        expect(adapter.createRelease).not.toHaveBeenCalled();
        expect(deps.runDistCommands).not.toHaveBeenCalled();
        expect(deps.packDist).not.toHaveBeenCalled();
    });

    it("writes nothing in dry-run", async () => {
        const adapter = mockAdapter();
        const deps = mockDeps();
        const result = await applyRelease(config, adapter, 42, { dry_run: true }, deps);
        expect(result.skipped).toBe(true);
        expect(result.skipReason).toBe("dry-run");
        expect(deps.writeOutputs).not.toHaveBeenCalled();
        expect(deps.applyVersionPatterns).not.toHaveBeenCalled();
        expect(adapter.commitFiles).not.toHaveBeenCalled();
        expect(deps.runDistCommands).not.toHaveBeenCalled();
        expect(adapter.createTag).not.toHaveBeenCalled();
    });

    it("does not write managed outputs when apply_changes is false", async () => {
        const noCommit: Config = {
            ...config,
            workflow: {
                ...config.workflow,
                files: { ...config.workflow.files, apply_changes: false },
            },
        };
        const adapter = mockAdapter();
        const deps = mockDeps();
        await applyRelease(noCommit, adapter, 42, {}, deps);
        expect(deps.writeOutputs).not.toHaveBeenCalled();
        expect(deps.applyVersionPatterns).not.toHaveBeenCalled();
        expect(adapter.commitFiles).not.toHaveBeenCalled();
    });

    it("tolerates missing labels in dry-run but fails otherwise when release_at is above patch", async () => {
        const minorConfig = {
            ...config,
            workflow: { ...config.workflow, release: { release_at: "minor" as const, labels: {} } },
        };
        const adapter = mockAdapter(["chore"]);
        const deps = mockDeps();
        const dry = await applyRelease(minorConfig, adapter, 42, { dry_run: true }, deps);
        expect(dry.skipped).toBe(true);
        expect(dry.reason).toContain("no impact or release label found");
        await expect(applyRelease(minorConfig, adapter, 42, {}, deps)).rejects.toThrow(
            VersionChangeError,
        );
    });

    it("releases a patch without labels when release_at is patch", async () => {
        const adapter = mockAdapter(["chore"]);
        const result = await applyRelease(config, adapter, 42, { dry_run: true }, mockDeps());
        expect(result.plan?.version).toBe("1.2.4");
        expect(result.plan?.sources).toEqual(["release_at"]);
    });

    it("skips on an owner-authorized skip-version label", async () => {
        const adapter = mockAdapter(["skip-version"], true);
        const deps = mockDeps();
        const result = await applyRelease(config, adapter, 42, {}, deps);
        expect(result.skipped).toBe(true);
        expect(result.skipReason).toBe("skip-label");
        expect(result.plan).toBeUndefined();
        expect(adapter.createTag).not.toHaveBeenCalled();
        expect(deps.writeOutputs).not.toHaveBeenCalled();
    });

    it("skips when the latest tag already points at HEAD", async () => {
        const adapter = mockAdapter();
        adapter.getHeadSha.mockResolvedValue("abc");
        const deps = mockDeps();
        const result = await applyRelease(config, adapter, 42, {}, deps);
        expect(result.skipped).toBe(true);
        expect(result.skipReason).toBe("already-released");
        expect(result.plan).toBeUndefined();
        expect(adapter.isSkipAuthorized).not.toHaveBeenCalled();
        expect(deps.applyVersionPatterns).not.toHaveBeenCalled();
        expect(deps.writeOutputs).not.toHaveBeenCalled();
        expect(deps.runDistCommands).not.toHaveBeenCalled();
        expect(deps.packDist).not.toHaveBeenCalled();
        expect(adapter.commitFiles).not.toHaveBeenCalled();
        expect(adapter.createTag).not.toHaveBeenCalled();
        expect(adapter.createRelease).not.toHaveBeenCalled();
    });

    it("skips when the PR merge commit is already an ancestor of the latest tag", async () => {
        const adapter = mockAdapter();
        adapter.getPullRequest.mockResolvedValueOnce({
            number: 42,
            title: "Add feature",
            labels: ["feature"],
            body: "",
            merged: true,
            closesIssues: [],
            mergeSha: "merge-sha",
        });
        adapter.isAncestor.mockResolvedValueOnce(true);
        const deps = mockDeps();
        const result = await applyRelease(config, adapter, 42, {}, deps);
        expect(adapter.isAncestor).toHaveBeenCalledWith("merge-sha", "abc");
        expect(result.skipped).toBe(true);
        expect(result.skipReason).toBe("already-released");
        expect(result.plan).toBeUndefined();
        expect(adapter.isSkipAuthorized).not.toHaveBeenCalled();
        expect(deps.applyVersionPatterns).not.toHaveBeenCalled();
        expect(deps.writeOutputs).not.toHaveBeenCalled();
        expect(adapter.commitFiles).not.toHaveBeenCalled();
        expect(adapter.createTag).not.toHaveBeenCalled();
        expect(adapter.createRelease).not.toHaveBeenCalled();
    });

    it("proceeds when the PR merge commit is not an ancestor of the latest tag", async () => {
        const adapter = mockAdapter();
        adapter.getPullRequest.mockResolvedValueOnce({
            number: 42,
            title: "Add feature",
            labels: ["feature"],
            body: "",
            merged: true,
            closesIssues: [],
            mergeSha: "merge-sha",
        });
        adapter.isAncestor.mockResolvedValueOnce(false);
        const deps = mockDeps();
        const result = await applyRelease(config, adapter, 42, {}, deps);
        expect(adapter.isAncestor).toHaveBeenCalledWith("merge-sha", "abc");
        expect(result.skipped).toBe(false);
        expect(result.plan?.version).toBe("1.3.0");
        expect(adapter.createTag).toHaveBeenCalledWith("v1.3.0", "def");
        expect(adapter.createRelease).toHaveBeenCalled();
    });

    it("blocks on doctor errors even when overrides.doctor is false", async () => {
        const invalid: Config = {
            ...config,
            workflow: {
                ...config.workflow,
                label: { ...config.workflow.label, major: config.workflow.label.minor },
            },
        };
        const adapter = mockAdapter();
        const deps = mockDeps();
        const result = await applyRelease(invalid, adapter, 42, { doctor: false }, deps);
        expect(result.skipped).toBe(true);
        expect(result.skipReason).toBe("doctor");
        expect(result.diagnostics.some((d) => d.level === "error")).toBe(true);
        expect(adapter.getPullRequest).not.toHaveBeenCalled();
        expect(deps.applyVersionPatterns).not.toHaveBeenCalled();
        expect(deps.writeOutputs).not.toHaveBeenCalled();
        expect(adapter.createTag).not.toHaveBeenCalled();
        expect(adapter.createRelease).not.toHaveBeenCalled();
    });

    it("fails on ambiguous labels even when skip-version is authorized", async () => {
        const adapter = mockAdapter(["fix", "feature", "skip-version"], true);
        const deps = mockDeps();
        await expect(applyRelease(config, adapter, 42, {}, deps)).rejects.toThrow(
            /ambiguous version labels in source 'pr_labels': fix, feature/,
        );
        expect(adapter.createTag).not.toHaveBeenCalled();
        expect(deps.writeOutputs).not.toHaveBeenCalled();
    });

    it("throws on ambiguous labels in dry-run instead of swallowing the decision", async () => {
        const adapter = mockAdapter(["fix", "feature"]);
        const deps = mockDeps();
        await expect(applyRelease(config, adapter, 42, { dry_run: true }, deps)).rejects.toThrow(
            /ambiguous version labels in source 'pr_labels': fix, feature/,
        );
        expect(adapter.createTag).not.toHaveBeenCalled();
        expect(deps.writeOutputs).not.toHaveBeenCalled();
    });

    it("rejects an unmerged PR", async () => {
        const adapter = mockAdapter();
        adapter.getPullRequest.mockResolvedValueOnce({
            number: 42,
            title: "Add feature",
            labels: ["feature"],
            body: "",
            merged: false,
            closesIssues: [],
        });
        await expect(applyRelease(config, adapter, 42, {}, mockDeps())).rejects.toThrow(
            /not merged/,
        );
    });

    it("allows an unmerged PR in dry-run and writes nothing", async () => {
        const adapter = mockAdapter();
        adapter.getPullRequest.mockResolvedValueOnce({
            number: 42,
            title: "Add feature",
            labels: ["feature"],
            body: "",
            merged: false,
            closesIssues: [],
        });
        const deps = mockDeps();
        const result = await applyRelease(config, adapter, 42, { dry_run: true }, deps);
        expect(result.plan?.version).toBe("1.3.0");
        expect(result.skipped).toBe(true);
        expect(result.skipReason).toBe("dry-run");
        expect(deps.applyVersionPatterns).not.toHaveBeenCalled();
        expect(deps.writeOutputs).not.toHaveBeenCalled();
        expect(deps.runDistCommands).not.toHaveBeenCalled();
        expect(deps.packDist).not.toHaveBeenCalled();
        expect(adapter.commitFiles).not.toHaveBeenCalled();
        expect(adapter.createTag).not.toHaveBeenCalled();
        expect(adapter.createRelease).not.toHaveBeenCalled();
    });

    it("fails up front on create_release without create_tag", async () => {
        const invalid: Config = {
            ...config,
            workflow: {
                ...config.workflow,
                publish: { ...config.workflow.publish, create_tag: false },
            },
        };
        const adapter = mockAdapter();
        const deps = mockDeps();
        const result = await applyRelease(invalid, adapter, 42, {}, deps);
        expect(result.skipped).toBe(true);
        expect(result.skipReason).toBe("doctor");
        expect(adapter.getPullRequest).not.toHaveBeenCalled();
    });

    it("reports an invalid latest tag clearly", async () => {
        const adapter = mockAdapter();
        adapter.getLatestTag.mockResolvedValueOnce({ name: "vnot-a-version", sha: "abc" });
        await expect(applyRelease(config, adapter, 42, {}, mockDeps())).rejects.toThrow(
            /invalid latest tag 'vnot-a-version'/,
        );
    });

    it("skips collecting issues when issues_labels is not a policy source", async () => {
        const adapter = mockAdapter();
        adapter.getPullRequest.mockResolvedValueOnce({
            number: 42,
            title: "Add feature",
            labels: ["feature"],
            body: "Closes #7",
            merged: true,
            closesIssues: [7],
        });
        await applyRelease(config, adapter, 42, {}, mockDeps());
        expect(adapter.getIssue).not.toHaveBeenCalled();
    });

    it("collects issues when issues_labels is a policy source", async () => {
        const adapter = mockAdapter([]);
        adapter.getPullRequest.mockResolvedValueOnce({
            number: 42,
            title: "Add feature",
            labels: [],
            body: "Closes #7",
            merged: true,
            closesIssues: [7],
        });
        adapter.getIssue.mockResolvedValue({ number: 7, title: "Issue", labels: ["feature"] });
        const result = await applyRelease(
            configWithSources(["issues_labels"]),
            adapter,
            42,
            {},
            mockDeps(),
        );
        expect(adapter.getIssue).toHaveBeenCalledWith(7);
        expect(result.plan?.version).toBe("1.3.0");
        expect(result.plan?.sources).toEqual(["issues_labels"]);
    });

    it("does not collect issues when only pr_title is a policy source", async () => {
        const adapter = mockAdapter([]);
        adapter.getPullRequest.mockResolvedValueOnce({
            number: 42,
            title: "feat: Add feature",
            labels: [],
            body: "Closes #7",
            merged: true,
            closesIssues: [7],
        });
        const base = configWithSources(["pr_title"]);
        const prTitleConfig: Config = {
            ...base,
            workflow: {
                ...base.workflow,
                pr_title: { major: [], minor: ["^feat(\\([^)]*\\))?:"], patch: [] },
            },
        };
        const result = await applyRelease(prTitleConfig, adapter, 42, {}, mockDeps());
        expect(adapter.getIssue).not.toHaveBeenCalled();
        expect(result.plan?.sources).toEqual(["pr_title"]);
    });
});

describe("applyRelease rollback with real files", () => {
    let dir: string;

    beforeEach(() => {
        dir = mkdtempSync(join(tmpdir(), "etiquetar-apply-rollback-"));
    });

    afterEach(() => {
        rmSync(dir, { recursive: true, force: true });
    });

    it("restores pattern and managed files and deletes new files when dist commands fail", async () => {
        const pkgPath = join(dir, "package.json");
        const pkgBefore = '{"version": "1.2.3"}\n';
        writeFileSync(pkgPath, pkgBefore);
        const changelogPath = join(dir, "CHANGELOG.md");
        const changelogBefore = "# Changelog\n\nold entry\n";
        writeFileSync(changelogPath, changelogBefore);
        const tracePath = join(dir, "DECISION.md");
        const notesPath = join(dir, "out", "RELEASE_NOTES.md");

        const rollbackConfig: Config = {
            ...config,
            workflow: {
                ...config.workflow,
                files: {
                    ...config.workflow.files,
                    version_patterns: [
                        {
                            path: pkgPath,
                            mode: "literal",
                            pattern: "1.2.3",
                            replacement: "{version}",
                            replace_all: false,
                            min_matches: 1,
                            max_matches: 1,
                            flags: "",
                        },
                    ],
                    decision_trace_file: tracePath,
                    release_notes_file: notesPath,
                    changelog_file: changelogPath,
                },
            },
        };
        const adapter = mockAdapter();
        const deps: ApplyDeps = {
            runDistCommands: vi.fn(() => {
                throw new Error("dist build failed");
            }),
            packDist,
            applyVersionPatterns,
            writeOutputs,
        };

        await expect(applyRelease(rollbackConfig, adapter, 42, {}, deps)).rejects.toThrow(
            "dist build failed",
        );

        expect(deps.runDistCommands).toHaveBeenCalledWith("npm run build");
        expect(readFileSync(pkgPath, "utf8")).toBe(pkgBefore);
        expect(readFileSync(changelogPath, "utf8")).toBe(changelogBefore);
        expect(existsSync(tracePath)).toBe(false);
        expect(existsSync(notesPath)).toBe(false);
        expect(adapter.commitFiles).not.toHaveBeenCalled();
        expect(adapter.createTag).not.toHaveBeenCalled();
        expect(adapter.createRelease).not.toHaveBeenCalled();
    });

    it("restores pattern and managed files and deletes new files when commitFiles fails", async () => {
        const pkgPath = join(dir, "package.json");
        const pkgBefore = '{"version": "1.2.3"}\n';
        writeFileSync(pkgPath, pkgBefore);
        const changelogPath = join(dir, "CHANGELOG.md");
        const changelogBefore = "# Changelog\n\nold entry\n";
        writeFileSync(changelogPath, changelogBefore);
        const tracePath = join(dir, "DECISION.md");
        const notesPath = join(dir, "out", "RELEASE_NOTES.md");

        const rollbackConfig: Config = {
            ...config,
            workflow: {
                ...config.workflow,
                files: {
                    ...config.workflow.files,
                    version_patterns: [
                        {
                            path: pkgPath,
                            mode: "literal",
                            pattern: "1.2.3",
                            replacement: "{version}",
                            replace_all: false,
                            min_matches: 1,
                            max_matches: 1,
                            flags: "",
                        },
                    ],
                    decision_trace_file: tracePath,
                    release_notes_file: notesPath,
                    changelog_file: changelogPath,
                },
            },
        };
        const adapter = mockAdapter();
        adapter.commitFiles.mockRejectedValueOnce(new Error("commit failed"));
        const deps: ApplyDeps = {
            runDistCommands: vi.fn(),
            packDist: vi.fn(() => "/tmp/opencode/dist-1.3.0-dist.tar.gz"),
            applyVersionPatterns,
            writeOutputs,
        };

        await expect(applyRelease(rollbackConfig, adapter, 42, {}, deps)).rejects.toThrow(
            "commit failed",
        );

        expect(deps.runDistCommands).toHaveBeenCalledWith("npm run build");
        expect(adapter.commitFiles).toHaveBeenCalledTimes(1);
        expect(readFileSync(pkgPath, "utf8")).toBe(pkgBefore);
        expect(readFileSync(changelogPath, "utf8")).toBe(changelogBefore);
        expect(existsSync(tracePath)).toBe(false);
        expect(existsSync(notesPath)).toBe(false);
        expect(adapter.createTag).not.toHaveBeenCalled();
        expect(adapter.createRelease).not.toHaveBeenCalled();
    });
});

describe("checkPr with mocked adapter", () => {
    it("posts the checklist with a preview of the planned release", async () => {
        const adapter = mockAdapter();
        await checkPr(config, adapter, 42, { prComment: true });
        expect(adapter.postPrComment).toHaveBeenCalledWith(
            42,
            "<!-- etiquetar:release-summary -->",
            expect.stringContaining("Preview (not a promise): would release `v1.3.0` (minor)"),
        );
    });

    it("previews a missing decision and an authorized skip without failing the check", async () => {
        const minorConfig = {
            ...config,
            workflow: { ...config.workflow, release: { release_at: "minor" as const, labels: {} } },
        };
        const missing = mockAdapter(["chore"]);
        await checkPr(minorConfig, missing, 42, { prComment: true });
        expect(missing.postPrComment).toHaveBeenCalledWith(
            42,
            "<!-- etiquetar:release-summary -->",
            expect.stringContaining("Preview: no release decision yet."),
        );
        const skipped = mockAdapter(["skip-version"], true);
        await checkPr(config, skipped, 42, { prComment: true });
        expect(skipped.postPrComment).toHaveBeenCalledWith(
            42,
            "<!-- etiquetar:release-summary -->",
            expect.stringContaining("Preview: authorized skip-version"),
        );
    });

    it("does not post a comment when doctor finds errors and doctor is enabled", async () => {
        const invalid: Config = {
            ...config,
            workflow: {
                ...config.workflow,
                publish: { ...config.workflow.publish, create_tag: false },
            },
        };
        const adapter = mockAdapter();
        const result = await checkPr(invalid, adapter, 42, { doctor: true, prComment: true });
        expect(result.skipped).toBe(true);
        expect(result.skipReason).toBe("doctor");
        expect(adapter.postPrComment).not.toHaveBeenCalled();
    });
});
