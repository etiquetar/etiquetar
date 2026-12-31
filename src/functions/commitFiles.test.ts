import { describe, expect, it, vi } from "vitest";
import type { PlatformAdapter } from "../core/types.js";
import { commitFiles } from "./commitFiles.js";

function adapter(): PlatformAdapter {
    return {
        getPullRequest: vi.fn(),
        getIssue: vi.fn(),
        getLatestTag: vi.fn(),
        getHeadSha: vi.fn(),
        isSkipAuthorized: vi.fn(),
        commitFiles: vi.fn(async () => {}),
        createTag: vi.fn(),
        createRelease: vi.fn(),
        postPrComment: vi.fn(),
    } as unknown as PlatformAdapter;
}

describe("commitFiles", () => {
    it("delegates to the adapter with a trimmed message", async () => {
        const gh = adapter();
        await commitFiles({ paths: ["README.md"], message: "  style: format  ", adapter: gh });
        expect(gh.commitFiles).toHaveBeenCalledWith(["README.md"], "style: format");
    });

    it("rejects an empty message", async () => {
        const gh = adapter();
        await expect(
            commitFiles({ paths: ["README.md"], message: "  ", adapter: gh }),
        ).rejects.toThrow("commit message must not be empty");
        expect(gh.commitFiles).not.toHaveBeenCalled();
    });

    it("does nothing with no paths", async () => {
        const gh = adapter();
        await commitFiles({ paths: [], message: "style: format", adapter: gh });
        expect(gh.commitFiles).not.toHaveBeenCalled();
    });
});
