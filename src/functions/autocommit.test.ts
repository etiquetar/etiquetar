import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlatformAdapter } from "../core/types.js";
import { autocommit } from "./autocommit.js";

describe("autocommit", () => {
    let dir: string;
    let adapter: PlatformAdapter;

    beforeEach(() => {
        dir = mkdtempSync(join(tmpdir(), "etiquetar-autocommit-"));
        adapter = {
            commitFiles: vi.fn(async () => {}),
        } as unknown as PlatformAdapter;
    });

    afterEach(() => {
        rmSync(dir, { recursive: true, force: true });
    });

    it("is a no-op when the message file is absent", async () => {
        const messageFile = join(dir, ".etiquetar-autocommit");
        expect(await autocommit({ messageFile, adapter })).toEqual({
            committed: false,
            paths: [],
        });
        expect(adapter.commitFiles).not.toHaveBeenCalled();
    });

    it("commits with the message and removes the message file on success", async () => {
        const messageFile = join(dir, ".etiquetar-autocommit");
        const pathsFile = join(dir, "paths.txt");
        writeFileSync(messageFile, "  style: apply automated formatting\n");
        writeFileSync(pathsFile, "README.md\n# comment\n\nCHANGELOG.md\n");

        const result = await autocommit({ messageFile, pathsFile, adapter });

        expect(result).toEqual({
            committed: true,
            message: "style: apply automated formatting",
            paths: ["README.md", "CHANGELOG.md"],
        });
        expect(adapter.commitFiles).toHaveBeenCalledWith(
            ["README.md", "CHANGELOG.md"],
            "style: apply automated formatting",
        );
        expect(existsSync(messageFile)).toBe(false);
        expect(existsSync(pathsFile)).toBe(true);
    });

    it("keeps the message file when the commit fails", async () => {
        const messageFile = join(dir, ".etiquetar-autocommit");
        writeFileSync(messageFile, "style: apply automated formatting\n");
        (adapter.commitFiles as ReturnType<typeof vi.fn>).mockRejectedValue(
            new Error("push failed"),
        );

        await expect(autocommit({ messageFile, paths: ["README.md"], adapter })).rejects.toThrow(
            "push failed",
        );
        expect(existsSync(messageFile)).toBe(true);
    });

    it("rejects an empty message file and keeps it", async () => {
        const messageFile = join(dir, ".etiquetar-autocommit");
        writeFileSync(messageFile, "   \n");
        await expect(autocommit({ messageFile, adapter })).rejects.toThrow("is empty");
        expect(existsSync(messageFile)).toBe(true);
    });
});
