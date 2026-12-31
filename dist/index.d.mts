import { VersionConfig } from "@etiquetar/etiquetar-semver";
import { z } from "zod";
/** Inputs collected from a platform adapter (GitHub, GitLab, local, ...). */
interface PullRequest {
  number: number;
  title: string;
  labels: string[];
  /** Issue numbers referenced by `Closes #N`, `Fixes #N`, `Resolves #N`. */
  closesIssues: number[];
  merged: boolean;
  body: string;
}
interface Issue {
  number: number;
  title: string;
  labels: string[];
}
interface Tag {
  name: string;
  sha: string;
}
type Impact = "major" | "minor" | "patch";
type Change = {
  bump: Impact;
} | {
  format: string;
};
/** Read side of the platform boundary. */
interface PlatformReader {
  getPullRequest(number: number): Promise<PullRequest>;
  getIssue(number: number): Promise<Issue>;
  getLatestTag(prefix: string): Promise<Tag | undefined>;
  getHeadSha(): Promise<string>;
}
/** Write side of the platform boundary (never called in dry-run). */
interface PlatformWriter {
  commitFiles(paths: string[], message: string): Promise<void>;
  createTag(name: string, sha: string): Promise<void>;
  createRelease(input: {
    tag: string;
    name: string;
    notes: string;
    assets: string[];
  }): Promise<void>;
  postPrComment(number: number, marker: string, body: string): Promise<void>;
}
interface PlatformAdapter extends PlatformReader, PlatformWriter {}
/** GitHub adapter backed by `gh` and `git`; works in Actions and locally. */
export declare function createGhAdapter(): PlatformAdapter;
export declare const workflowConfigSchema: z.ZodObject<{
  label: z.ZodObject<{
    major: z.ZodString;
    minor: z.ZodString;
    patch: z.ZodString;
  }, z.core.$strict>;
  release: z.ZodObject<{
    release_at: z.ZodNullable<z.ZodEnum<{
      major: "major";
      minor: "minor";
      patch: "patch";
    }>>;
    labels: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodString>>;
  }, z.core.$strict>;
  policies: z.ZodObject<{
    sources: z.ZodArray<z.ZodEnum<{
      pr: "pr";
      issues: "issues";
    }>>;
    tag_prefix: z.ZodDefault<z.ZodString>;
  }, z.core.$strict>;
  files: z.ZodObject<{
    version_patterns: z.ZodDefault<z.ZodArray<z.ZodObject<{
      path: z.ZodString;
      mode: z.ZodEnum<{
        literal: "literal";
        regexp: "regexp";
      }>;
      pattern: z.ZodString;
      replacement: z.ZodOptional<z.ZodString>;
      replace_all: z.ZodDefault<z.ZodBoolean>;
      max_matches: z.ZodDefault<z.ZodNumber>;
      flags: z.ZodDefault<z.ZodString>;
    }, z.core.$strict>>>;
    decision_trace_file: z.ZodDefault<z.ZodNullable<z.ZodString>>;
    release_notes_file: z.ZodDefault<z.ZodNullable<z.ZodString>>;
    changelog_file: z.ZodDefault<z.ZodNullable<z.ZodString>>;
    commit_changes: z.ZodDefault<z.ZodBoolean>;
  }, z.core.$strict>;
  dist: z.ZodObject<{
    command: z.ZodDefault<z.ZodNullable<z.ZodUnion<readonly [z.ZodString, z.ZodArray<z.ZodString>]>>>;
    dir: z.ZodDefault<z.ZodNullable<z.ZodString>>;
  }, z.core.$strict>;
  publish: z.ZodObject<{
    create_tag: z.ZodDefault<z.ZodBoolean>;
    create_release: z.ZodDefault<z.ZodBoolean>;
    dry_run: z.ZodDefault<z.ZodBoolean>;
    pr_comment: z.ZodDefault<z.ZodBoolean>;
    pr_comment_marker: z.ZodDefault<z.ZodString>;
  }, z.core.$strict>;
}, z.core.$strict>;
type WorkflowConfig = z.infer<typeof workflowConfigSchema>;
interface Config {
  workflow: WorkflowConfig;
  version: VersionConfig;
}
/** Parse and validate a YAML configuration document. */
export declare function parseConfigDocument(source: string): Config;
/** Read a YAML configuration from an explicit path. */
export declare function loadConfig(path: string): Config;
interface Diagnostic {
  level: "error" | "warning";
  message: string;
}
/** Read-only validation of config against the workspace. */
export declare function doctor(config: Config): Diagnostic[];
export declare class VersionChangeError extends Error {
  readonly name = "VersionChangeError";
  constructor(message: string);
}
interface Signals {
  pr: PullRequest;
  issues: Issue[];
}
interface ReleasePlan {
  current: string;
  version: string;
  tag: string;
  change: Change;
  sources: string[];
  labels: string[];
  released: boolean;
  notes: string;
}
/**
 * Decide a single change from the first source (in policy order) that has at
 * least one impact or release label. Priority within a source:
 * major > minor > patch, then release format labels.
 */
export declare function decideChange(config: Config, signals: Signals): {
  change: Change;
  sources: string[];
  labels: string[];
  released: boolean;
};
/** Compute the full release plan from platform signals, current version and config (pure). */
export declare function planRelease(config: Config, signals: Signals, current: string): ReleasePlan;
/** Collect issue signals referenced by the PR, using the platform reader. */
export declare function collectIssues(pr: PullRequest, readIssue: (number: number) => Promise<Issue>): Promise<Issue[]>;
interface ApplyResult {
  plan?: ReleasePlan;
  diagnostics: ReturnType<typeof doctor>;
  skipped: boolean;
}
/** Read-only diagnostics for an open PR; posts the generic checklist comment. */
export declare function checkPr(config: Config, adapter: PlatformAdapter, prNumber: number, options?: {
  doctor?: boolean;
  prComment?: boolean;
}): Promise<ApplyResult>;
/** Full release flow for a merged PR. */
export declare function applyRelease(config: Config, adapter: PlatformAdapter, prNumber: number, overrides?: {
  dry_run?: boolean;
  doctor?: boolean;
}): Promise<ApplyResult>;
/** Helper exposed for local tooling: prints the version decision as JSON. */
export declare function formatPlan(plan: ReleasePlan): string;
export type { Change, Config, Impact, Issue, PlatformAdapter, PlatformReader, PlatformWriter, PullRequest, ReleasePlan, Signals, Tag, WorkflowConfig };