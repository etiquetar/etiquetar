export { createGhAdapter } from "./adapters/gh.js";
export type { Config, WorkflowConfig } from "./config.js";
export { loadConfig, parseConfigDocument, workflowConfigSchema } from "./config.js";
export {
    type ApplyDeps,
    type ApplyResult,
    applyRelease,
    checkPr,
    formatPlan,
} from "./core/apply.js";
export { type Diagnostic, doctor } from "./core/doctor.js";
export type { ReleasePlan, Signals } from "./core/plan.js";
export { collectIssues, decideChange, planRelease, VersionChangeError } from "./core/plan.js";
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
