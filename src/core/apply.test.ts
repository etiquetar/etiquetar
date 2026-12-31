import { describe, expect, it, vi } from "vitest";
import type { Config } from "../config.js";
import { parseConfigDocument } from "../config.js";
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
        commit_changes: true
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
            closesIssues: [],
        })),
        getIssue: vi.fn(async (number: number) => ({ number, title: "Issue", labels: [] })),
        getLatestTag: vi.fn(async () => ({ name: "v1.2.3", sha: "abc" })),
        getHeadSha: vi.fn(async () => "def"),
        isSkipAuthorized: vi.fn(async () => skipAuthorized),
        commitFiles: vi.fn(async () => {}),
        createTag: vi.fn(async () => {}),
        createRelease: vi.fn(async () => {}),
        postPrComment: vi.fn(async () => {}),
    } satisfies PlatformAdapter;
}

function mockDeps(): ApplyDeps {
    return {
        runDistCommands: vi.fn(),
        packDist: vi.fn(() => "/tmp/opencode/dist-1.3.0-dist.tar.gz"),
        applyVersionPatterns: vi.fn(() => ["package.json"]),
        writeOutputs: vi.fn(() => []),
    };
}

describe("applyRelease with mocked adapter and deps", () => {
    it("commits files, builds dist, creates tag and release with asset", async () => {
        const adapter = mockAdapter();
        const deps = mockDeps();
        const result = await applyRelease(config, adapter, 42, {}, deps);

        expect(result.plan?.version).toBe("1.3.0");
        expect(result.plan?.tag).toBe("v1.3.0");
        expect(deps.writeOutputs).toHaveBeenCalledOnce();
        expect(deps.applyVersionPatterns).toHaveBeenCalledWith(config.workflow.files, "1.3.0");
        expect(adapter.commitFiles).toHaveBeenCalledWith(["package.json"], "chore: release v1.3.0");
        expect(deps.runDistCommands).toHaveBeenCalledWith("npm run build");
        expect(deps.packDist).toHaveBeenCalledWith("dist", "1.3.0");
        expect(adapter.createTag).toHaveBeenCalledWith("v1.3.0", "def");
        expect(adapter.createRelease).toHaveBeenCalledWith({
            tag: "v1.3.0",
            name: "v1.3.0",
            notes: expect.stringContaining("Add feature"),
            assets: ["/tmp/opencode/dist-1.3.0-dist.tar.gz"],
        });
    });

    it("skips release creation when skipRelease is set", async () => {
        const adapter = mockAdapter();
        const deps = mockDeps();
        await applyRelease(config, adapter, 42, { skipRelease: true }, deps);
        expect(adapter.createTag).toHaveBeenCalledOnce();
        expect(adapter.createRelease).not.toHaveBeenCalled();
    });

    it("writes nothing in dry-run", async () => {
        const adapter = mockAdapter();
        const deps = mockDeps();
        const result = await applyRelease(config, adapter, 42, { dry_run: true }, deps);
        expect(result.skipped).toBe(true);
        expect(adapter.commitFiles).not.toHaveBeenCalled();
        expect(deps.runDistCommands).not.toHaveBeenCalled();
        expect(adapter.createTag).not.toHaveBeenCalled();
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
        expect(result.plan).toBeUndefined();
        expect(adapter.createTag).not.toHaveBeenCalled();
        expect(deps.writeOutputs).not.toHaveBeenCalled();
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
});
