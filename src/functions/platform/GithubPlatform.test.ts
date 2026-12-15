import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadConfig, resetConfig } from "../config/index.js";
import { GithubPlatform, type GithubClient } from "./GithubPlatform.js";

function client(issueLabels: string[], closedLabels: string[][]): GithubClient {
    let issueCall = 0;
    return {
        rest: {
            issues: {
                listLabelsOnIssue: vi.fn(async () => ({
                    data: issueLabels.map((name) => ({ name })),
                })),
            },
        },
        graphql: vi.fn(async (query: string) => {
            if (query.includes("closingIssuesReferences")) {
                return {
                    repository: {
                        pullRequest: {
                            closingIssuesReferences: {
                                nodes: closedLabels.map((_, index) => ({ number: index + 10 })),
                            },
                        },
                    },
                };
            }
            return {
                repository: {
                    issue: {
                        labels: {
                            nodes: closedLabels[issueCall++].map((name) => ({ name })),
                        },
                    },
                },
            };
        }) as GithubClient["graphql"],
    };
}

describe("GithubPlatform", () => {
    beforeEach(() => resetConfig());

    it("reads and filters PR labels with their origin", async () => {
        loadConfig({});
        const platform = new GithubPlatform(client(["Fix", "documentation"], []), "o", "r", 1);

        expect(await platform.getPrLabels()).toEqual([
            { value: { kind: "version", key: "patch" }, origin: "pr", id: "Fix" },
        ]);
    });

    it("reads and filters labels of issues closed by the PR", async () => {
        loadConfig({});
        const platform = new GithubPlatform(client([], [["BREAKING"], ["feature"]]), "o", "r", 1);

        expect(await platform.getClosingIssueLabels()).toEqual([
            { value: { kind: "version", key: "major" }, origin: "issue", id: "BREAKING" },
            { value: { kind: "version", key: "minor" }, origin: "issue", id: "feature" },
        ]);
    });
});
