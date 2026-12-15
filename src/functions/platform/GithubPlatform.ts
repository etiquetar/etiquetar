import { getConfig } from "../config/index.js";
import type { LabelSource } from "../../types/config/index.js";
import type { Label, Platform } from "../../types/platform/index.js";
import { matchConfigLabel } from "./matchConfigLabel.js";

/** Minimal Octokit surface needed by the GitHub platform. */
export interface GithubClient {
    rest: {
        issues: {
            listLabelsOnIssue(params: {
                owner: string;
                repo: string;
                issue_number: number;
            }): Promise<{ data: Array<{ name: string }> }>;
        };
    };
    graphql<T>(query: string, params: Record<string, unknown>): Promise<T>;
}

interface ClosingIssuesResponse {
    repository: {
        pullRequest: {
            closingIssuesReferences: {
                nodes: Array<{ number: number }>;
            };
        };
    };
}

interface IssueLabelsResponse {
    repository: {
        issue: {
            labels: {
                nodes: Array<{ name: string }>;
            };
        };
    };
}

/** Reads version labels from a GitHub pull request and its closed issues. */
export class GithubPlatform implements Platform {
    constructor(
        private readonly client: GithubClient,
        private readonly owner: string,
        private readonly repo: string,
        private readonly pullNumber: number,
    ) {}

    /** Labels of the current pull request. */
    async getPrLabels(): Promise<Label[]> {
        const { data } = await this.client.rest.issues.listLabelsOnIssue({
            owner: this.owner,
            repo: this.repo,
            issue_number: this.pullNumber,
        });
        return this.toLabels(
            data.map((label) => label.name),
            "pr",
        );
    }

    /** Labels of every issue closed by the current pull request. */
    async getClosingIssueLabels(): Promise<Label[]> {
        const closed = await this.client.graphql<ClosingIssuesResponse>(
            `query ClosingIssues($owner: String!, $repo: String!, $number: Int!) {
                repository(owner: $owner, name: $repo) {
                    pullRequest(number: $number) {
                        closingIssuesReferences(first: 100) { nodes { number } }
                    }
                }
            }`,
            { owner: this.owner, repo: this.repo, number: this.pullNumber },
        );
        const nodes = closed.repository.pullRequest.closingIssuesReferences.nodes;
        const labels: Label[] = [];
        for (const issue of nodes) {
            const result = await this.client.graphql<IssueLabelsResponse>(
                `query IssueLabels($owner: String!, $repo: String!, $number: Int!) {
                    repository(owner: $owner, name: $repo) {
                        issue(number: $number) {
                            labels(first: 100) { nodes { name } }
                        }
                    }
                }`,
                { owner: this.owner, repo: this.repo, number: issue.number },
            );
            labels.push(
                ...this.toLabels(
                    result.repository.issue.labels.nodes.map((label) => label.name),
                    "issue",
                ),
            );
        }
        return labels;
    }

    /** Drop unrelated labels and tag each match with its origin. */
    private toLabels(names: string[], origin: LabelSource): Label[] {
        const config = getConfig();
        const labels: Label[] = [];
        for (const name of names) {
            const value = matchConfigLabel(name, config);
            if (value) {
                labels.push({ value, origin, id: name });
            }
        }
        return labels;
    }
}
