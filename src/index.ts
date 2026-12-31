export { createGhAdapter, parseJsonLines } from "./adapters/gh.js";
export type { Config, Source, WorkflowConfig } from "./config.js";
export { loadConfig, parseConfigDocument, workflowConfigSchema } from "./config.js";
export {
    type ApplyDeps,
    type ApplyResult,
    applyRelease,
    checkPr,
    formatPlan,
    type SkipReason,
} from "./core/apply.js";
export { type Diagnostic, doctor } from "./core/doctor.js";
export type { ReleasePlan, Signals, VersionChangeErrorReason } from "./core/plan.js";
export {
    collectIssues,
    DEFAULT_SKIP_LABEL,
    decideChange,
    planRelease,
    VersionChangeError,
} from "./core/plan.js";
export type {
    Change,
    Impact,
    Issue,
    PlatformAdapter,
    PlatformReader,
    PlatformWriter,
    PullRequest,
    Tag,
} from "./core/types.js";
export {
    type AutocommitOptions,
    type AutocommitResult,
    autocommit,
    DEFAULT_MESSAGE_FILE,
} from "./functions/autocommit.js";
export { type CommitFilesOptions, commitFiles } from "./functions/commitFiles.js";
export { distTag } from "./functions/distTag.js";
