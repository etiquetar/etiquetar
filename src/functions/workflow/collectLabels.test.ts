import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Label, Platform } from "../../types/platform/index.js";
import { loadConfig, resetConfig } from "../config/index.js";
import { collectLabels } from "./collectLabels.js";

const patch: Label = {
    value: { kind: "version", key: "patch" },
    origin: "pr",
    id: "fix",
};
const major: Label = { ...patch, value: { kind: "version", key: "major" }, origin: "issue" };

function platform(pr: Label[], issue: Label[]): Platform {
    return {
        getPrLabels: vi.fn(async () => pr),
        getClosingIssueLabels: vi.fn(async () => issue),
    };
}

describe("collectLabels", () => {
    beforeEach(() => resetConfig());

    it("reads only the PR source by default", async () => {
        const source = platform([patch], [major]);
        expect(await collectLabels(source)).toEqual([patch]);
        expect(source.getClosingIssueLabels).not.toHaveBeenCalled();
    });

    it("reads only the issue source when configured", async () => {
        loadConfig({ policies: { sources: ["issue"] } });
        const source = platform([patch], [major]);
        expect(await collectLabels(source)).toEqual([major]);
        expect(source.getPrLabels).not.toHaveBeenCalled();
    });

    it("returns the first source that answers, in configured order", async () => {
        loadConfig({ policies: { sources: ["issue", "pr"] } });
        expect(await collectLabels(platform([patch], [major]))).toEqual([major]);

        loadConfig({ policies: { sources: ["pr", "issue"] } });
        expect(await collectLabels(platform([patch], [major]))).toEqual([patch]);
    });

    it("falls through empty sources and returns nothing when all are empty", async () => {
        loadConfig({ policies: { sources: ["pr", "issue"] } });
        expect(await collectLabels(platform([], [major]))).toEqual([major]);
        expect(await collectLabels(platform([], []))).toEqual([]);
    });
});
