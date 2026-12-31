import { execFileSync } from "node:child_process";
import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { run } from "./cli.js";

function git(cwd: string, ...args: string[]): string {
    return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

describe("CLI integration against a temporary bare remote", () => {
    let root: string;
    let work: string;
    let origin: string;
    let bin: string;
    let previousPath: string | undefined;
    let previousCwd: string;

    beforeEach(() => {
        previousCwd = process.cwd();
        previousPath = process.env.PATH;
        root = mkdtempSync(join(tmpdir(), "etiquetar-cli-int-"));
        origin = join(root, "origin.git");
        work = join(root, "work");
        bin = join(root, "bin");
        mkdirSync(bin);
        execFileSync("git", ["init", "--bare", "-q", origin]);
        execFileSync("git", ["init", "-q", "-b", "main", work]);
        git(work, "config", "user.email", "a@b");
        git(work, "config", "user.name", "Test");
        git(work, "remote", "add", "origin", origin);
        writeFileSync(join(work, "README.md"), "hello\n");
        writeFileSync(join(work, "package.json"), '{"version":"5.6.1"}\n');
        git(work, "add", ".");
        git(work, "commit", "-q", "-m", "init");
        git(work, "push", "-q", "-u", "origin", "main");

        const fakeGh = join(bin, "gh");
        writeFileSync(
            fakeGh,
            `#!/bin/sh
case "$*" in
  *"pr view"*) printf '%s\\n' '{"number":7,"title":"feat: add check","labels":[{"name":"feature"}],"body":"","state":"MERGED"}' ;;
  *"timeline"*) printf '%s\\n' '[[]]' ;;
  *"labels"*) printf '%s\\n' '"feature"' ;;
  *) printf '' ;;
esac
`,
        );
        chmodSync(fakeGh, 0o755);
        process.env.PATH = `${bin}:${previousPath}`;
        process.chdir(work);
    });

    afterEach(() => {
        process.chdir(previousCwd);
        process.env.PATH = previousPath;
        rmSync(root, { recursive: true, force: true });
    });

    it("derives the dist-tag from package.json", async () => {
        const write = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
        await run(["dist-tag"]);
        expect(write).toHaveBeenCalledWith("latest\n");
        write.mockRestore();
    });

    it("commits and pushes prepared files, then removes the message file", async () => {
        writeFileSync(join(work, "README.md"), "hello updated\n");
        writeFileSync(join(work, ".etiquetar-autocommit"), "style: apply automated formatting\n");
        writeFileSync(join(work, "paths.txt"), "README.md\n");

        await run(["autocommit", "--yes", "--paths-file", "paths.txt"]);

        expect(existsSync(join(work, ".etiquetar-autocommit"))).toBe(false);
        expect(git(work, "log", "-1", "--format=%s")).toBe("style: apply automated formatting");
        expect(git(origin, "log", "-1", "--format=%s", "main")).toBe(
            "style: apply automated formatting",
        );
        expect(readFileSync(join(work, "README.md"), "utf8")).toBe("hello updated\n");
    });

    it("uses no {number} placeholder in gh API paths when reading PR data", async () => {
        writeFileSync(
            join(work, "config.yml"),
            `workflow:
    label: { major: breaking, minor: feature, patch: fix }
    release: { release_at: patch }
    policies: { sources: [pr_labels], tag_prefix: v }
    files: {}
    dist: {}
    publish: {}
version: {}
`,
        );
        await run(["plan", "--pr", "7", "--config", "config.yml"]);
        expect(git(work, "diff", "--name-only")).toBe("");
    });
});
