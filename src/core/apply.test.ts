import { describe, expect, it, vi } from "vitest";
import { type Config, parseConfigDocument } from "../config.js";
import { type ApplyDeps, applyRelease, checkPr } from "./apply.js";
import { VersionChangeError } from "./plan.js";
import type { PlatformAdapter } from "./types.js";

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
        getPullRequest: vi.fn(async () => ({
            number: 42,
            title: "Add feature",
            labels,
            body: "",
            merged: true,
            closesIssues: [] as number[],
        })),
        getIssue: vi.fn(async (number: number) => ({
            number,
            title: "Issue",
            labels: [] as string[],
        })),
        getLatestTag: vi.fn(async () => ({ name: "v1.2.3", sha: "abc" })),
        getHeadSha: vi.fn(async () => "def"),
        isSkipAuthorized: vi.fn(async () => skipAuthorized),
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

    it("skips release creation and dist build when skipRelease is set", async () => {
        const adapter = mockAdapter();
        const deps = mockDeps();
        const result = await applyRelease(config, adapter, 42, { skipRelease: true }, deps);
        expect(result.plan?.released).toBe(false);
        expect(deps.writeOutputs).toHaveBeenCalledWith(
            config.workflow.files,
            expect.objectContaining({ released: false }),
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

    it("tolerates missing labels in dry-run but fails otherwise", async () => {
        const adapter = mockAdapter(["chore"]);
        const deps = mockDeps();
        expect((await applyRelease(config, adapter, 42, { dry_run: true }, deps)).skipped).toBe(
            true,
        );
        await expect(applyRelease(config, adapter, 42, {}, deps)).rejects.toThrow(
            VersionChangeError,
        );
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

    it("does not collect issues when only pr_name is a policy source", async () => {
        const adapter = mockAdapter([]);
        adapter.getPullRequest.mockResolvedValueOnce({
            number: 42,
            title: "feat: Add feature",
            labels: [],
            body: "Closes #7",
            merged: true,
            closesIssues: [7],
        });
        const base = configWithSources(["pr_name"]);
        const prNameConfig: Config = {
            ...base,
            workflow: {
                ...base.workflow,
                pr_name: { major: [], minor: ["^feat(\\([^)]*\\))?:"], patch: [] },
            },
        };
        const result = await applyRelease(prNameConfig, adapter, 42, {}, mockDeps());
        expect(adapter.getIssue).not.toHaveBeenCalled();
        expect(result.plan?.sources).toEqual(["pr_name"]);
    });
});

describe("checkPr with mocked adapter", () => {
    it("posts the generic checklist comment without a version number", async () => {
        const adapter = mockAdapter();
        await checkPr(config, adapter, 42, { prComment: true });
        expect(adapter.postPrComment).toHaveBeenCalledWith(
            42,
            "<!-- etiquetar:release-summary -->",
            expect.not.stringContaining("1.3.0"),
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
