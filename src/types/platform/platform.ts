import type { Label } from "./label.js";

/** Label readers every platform (GitHub, GitLab, ...) must provide. */
export interface Platform {
    /** Labels of the current pull request. */
    getPrLabels(): Promise<Label[]>;
    /** Labels of the issues closed by the current pull request. */
    getClosingIssueLabels(): Promise<Label[]>;
}
