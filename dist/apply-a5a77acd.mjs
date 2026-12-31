import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { nextVersion, writeConfig } from "@etiquetar/etiquetar-semver";
import { parse } from "yaml";
import { z } from "zod";
// src/adapters/gh.ts
function gh(args, input) {
	return execFileSync("gh", args, {
		encoding: "utf8",
		...input === void 0 ? {} : { input }
	}).trim();
}
function git(args) {
	return execFileSync("git", args, { encoding: "utf8" }).trim();
}
function archiveDir(dir, name) {
	const out = join("/tmp/opencode", `${name}.tar.gz`);
	execFileSync("tar", [
		"-czf",
		out,
		"-C",
		dir,
		"."
	]);
	return out;
}
/** GitHub adapter backed by `gh` and `git`; works in Actions and locally. */
function createGhAdapter() {
	return {
		async getPullRequest(number) {
			const json = gh([
				"pr",
				"view",
				String(number),
				"--json",
				"number,title,labels,body,merged"
			]);
			const data = JSON.parse(json);
			return {
				number: data.number,
				title: data.title,
				labels: data.labels.map((label) => label.name),
				body: data.body ?? "",
				merged: data.merged,
				closesIssues: []
			};
		},
		async getIssue(number) {
			const json = gh([
				"issue",
				"view",
				String(number),
				"--json",
				"number,title,labels"
			]);
			const data = JSON.parse(json);
			return {
				number: data.number,
				title: data.title,
				labels: data.labels.map((label) => label.name)
			};
		},
		async getLatestTag(prefix) {
			const name = git([
				"tag",
				"--list",
				`${prefix}*`,
				"--sort=-v:refname"
			]).split("\n").find(Boolean);
			if (!name) return;
			return {
				name,
				sha: git([
					"rev-list",
					"-n",
					"1",
					name
				])
			};
		},
		async getHeadSha() {
			return git(["rev-parse", "HEAD"]);
		},
		async commitFiles(paths, message) {
			if (paths.length === 0) return;
			git([
				"add",
				"--",
				...paths
			]);
			if (!git([
				"diff",
				"--cached",
				"--name-only"
			])) return;
			git([
				"commit",
				"-m",
				message
			]);
			git(["push"]);
		},
		async createTag(name, sha) {
			git([
				"tag",
				name,
				sha
			]);
			git([
				"push",
				"origin",
				name
			]);
		},
		async createRelease(input) {
			const args = [
				"release",
				"create",
				input.tag,
				"--title",
				input.name,
				"--notes",
				input.notes
			];
			for (const asset of input.assets) args.push(asset);
			gh(args);
		},
		async postPrComment(number, marker, body) {
			const existing = (() => {
				try {
					return gh([
						"pr",
						"comment",
						"list",
						String(number),
						"--json",
						"id,body"
					]);
				} catch {
					return "[]";
				}
			})();
			const found = JSON.parse(existing).find((comment) => comment.body.includes(marker));
			if (found) gh([
				"pr",
				"comment",
				"edit",
				found.id,
				"--body-file",
				"-"
			], body);
			else gh([
				"pr",
				"comment",
				"add",
				String(number),
				"--body-file",
				"-"
			], body);
		}
	};
}
/** Pack `dist.dir` into a tarball under /tmp/opencode for release attachment. */
function packDist(dir, version) {
	if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new Error(`dist.dir '${dir}' is not a directory`);
	return archiveDir(dir, `dist-${version}-${basename(dir)}`);
}
/** Run configured dist commands sequentially. */
function runDistCommands(command) {
	if (!command) return;
	const commands = Array.isArray(command) ? command : [command];
	for (const line of commands) execFileSync(line, {
		stdio: "inherit",
		shell: "/bin/sh"
	});
}
// src/config.ts
const impact = z.enum([
	"major",
	"minor",
	"patch"
]);
const source = z.enum(["pr", "issues"]);
const versionPattern = z.strictObject({
	path: z.string().min(1),
	mode: z.enum(["literal", "regexp"]),
	pattern: z.string().min(1).max(500),
	replacement: z.string().optional(),
	replace_all: z.boolean().default(false),
	max_matches: z.number().int().min(1).max(100).default(1),
	flags: z.string().default("")
}).superRefine((value, ctx) => {
	if (value.mode === "regexp") {
		try {
			new RegExp(value.pattern, safeFlags(value.flags));
		} catch {
			ctx.addIssue({
				code: "custom",
				message: `invalid regexp in '${value.path}'`
			});
		}
		if (/(?:\([^)]*[+*][^)]*\)[+*])/.test(value.pattern)) ctx.addIssue({
			code: "custom",
			message: "nested quantifiers are not allowed"
		});
	}
});
function safeFlags(flags) {
	if (!/^[gimsuy]*$/.test(flags)) throw new Error(`invalid regexp flags '${flags}'`);
	return flags;
}
const workflowConfigSchema = z.strictObject({
	label: z.strictObject({
		major: z.string().min(1),
		minor: z.string().min(1),
		patch: z.string().min(1)
	}),
	release: z.strictObject({
		release_at: impact.nullable(),
		labels: z.record(z.string(), z.string()).default({})
	}),
	policies: z.strictObject({
		sources: z.array(source).min(1),
		tag_prefix: z.string().default("v")
	}),
	files: z.strictObject({
		version_patterns: z.array(versionPattern).default([]),
		decision_trace_file: z.string().nullable().default(null),
		release_notes_file: z.string().nullable().default(null),
		changelog_file: z.string().nullable().default(null),
		commit_changes: z.boolean().default(true)
	}),
	dist: z.strictObject({
		command: z.union([z.string(), z.array(z.string())]).nullable().default(null),
		dir: z.string().nullable().default(null)
	}),
	publish: z.strictObject({
		create_tag: z.boolean().default(true),
		create_release: z.boolean().default(true),
		dry_run: z.boolean().default(false),
		pr_comment: z.boolean().default(true),
		pr_comment_marker: z.string().default("<!-- etiquetar:release-summary -->")
	})
});
const configSchema = z.strictObject({
	workflow: workflowConfigSchema,
	version: z.unknown().default({})
});
/** Parse and validate a YAML configuration document. */
function parseConfigDocument(source) {
	const document = parse(source);
	if (typeof document !== "object" || document === null || Array.isArray(document)) throw new Error("config must be a YAML object with a `workflow` key");
	const parsed = configSchema.parse(document);
	return {
		workflow: parsed.workflow,
		version: writeConfig(parsed.version)
	};
}
/** Read a YAML configuration from an explicit path. */
function loadConfig(path) {
	return parseConfigDocument(readFileSync(path, "utf8"));
}
// src/core/doctor.ts
/** Read-only validation of config against the workspace. */
function doctor(config) {
	const issues = [];
	const files = config.workflow.files;
	const releaseFormats = Object.keys(config.workflow.release.labels);
	const definedFormats = Object.keys(config.version.formats ?? {});
	for (const format of releaseFormats) if (!definedFormats.includes(format)) issues.push({
		level: "error",
		message: `release label references format '${format}' not defined in version.formats`
	});
	const managed = [
		files.decision_trace_file,
		files.release_notes_file,
		files.changelog_file
	];
	for (const pattern of files.version_patterns) {
		if (managed.includes(pattern.path)) issues.push({
			level: "error",
			message: `version_patterns path '${pattern.path}' overlaps a managed output`
		});
		if (!existsSync(pattern.path)) issues.push({
			level: "warning",
			message: `pattern path '${pattern.path}' not found`
		});
	}
	if (config.workflow.publish.create_release && !config.workflow.publish.create_tag) issues.push({
		level: "error",
		message: "create_release requires create_tag: true"
	});
	if (config.workflow.dist.dir && existsSync(config.workflow.dist.dir)) issues.push({
		level: "warning",
		message: `dist.dir '${config.workflow.dist.dir}' already exists in the workspace`
	});
	return issues;
}
// src/core/files.ts
function writeText(path, content) {
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, content, "utf8");
}
function expand(template, version) {
	return template.replaceAll("{version}", version);
}
/** Apply configured version patterns to workspace files. Returns changed paths. */
function applyVersionPatterns(files, version) {
	const managed = [
		files.decision_trace_file,
		files.release_notes_file,
		files.changelog_file
	];
	const changed = [];
	for (const pattern of files.version_patterns) {
		if (managed.includes(pattern.path)) throw new Error(`version_patterns path '${pattern.path}' overlaps a managed output`);
		const source = readFileSync(pattern.path, "utf8");
		const replacement = expand(pattern.replacement ?? pattern.pattern, version);
		let result;
		let matches = 0;
		if (pattern.mode === "literal") {
			result = source.replaceAll(expand(pattern.pattern, version), replacement);
			matches = source.split(expand(pattern.pattern, version)).length - 1;
		} else {
			const flags = `${pattern.flags}${pattern.replace_all ? "g" : ""}`;
			const regex = new RegExp(expand(pattern.pattern, version), flags);
			result = source.replace(regex, () => {
				matches++;
				return replacement;
			});
		}
		if (matches > pattern.max_matches) throw new Error(`pattern for '${pattern.path}' matched ${matches} times (max ${pattern.max_matches})`);
		if (result !== source) {
			writeFileSync(pattern.path, result, "utf8");
			changed.push(pattern.path);
		}
	}
	return changed;
}
/** Write optional trace, notes and changelog files; return their paths. */
function writeOutputs(files, plan) {
	const written = [];
	if (files.decision_trace_file) {
		writeText(files.decision_trace_file, `${JSON.stringify({
			sources: plan.sources,
			labels: plan.labels,
			change: plan.change,
			current: plan.current,
			version: plan.version,
			released: plan.released
		}, null, 4)}\n`);
		written.push(files.decision_trace_file);
	}
	if (files.release_notes_file) {
		writeText(files.release_notes_file, `${plan.notes}\n`);
		written.push(files.release_notes_file);
	}
	if (files.changelog_file) {
		const previous = (() => {
			try {
				return readFileSync(files.changelog_file, "utf8");
			} catch {
				return "# Changelog\n";
			}
		})();
		const entry = `## ${plan.version}\n\n${plan.notes}\n`;
		const heading = /^# Changelog\s*\n/;
		const updated = heading.test(previous) ? previous.replace(heading, (match) => `${match}\n${entry}\n`) : `${entry}\n${previous}`;
		writeText(files.changelog_file, updated);
		written.push(files.changelog_file);
	}
	return written;
}
/** Generic checklist body for a PR comment. Never includes a version number. */
function prCommentBody(marker, config) {
	const { label, policies } = config;
	return [
		marker,
		"## Etiquetar release summary",
		"",
		`Sources checked in order: ${policies.sources.map((s) => `\`${s}\``).join(", ")}.`,
		`Impact labels: \`${label.major}\` (major), \`${label.minor}\` (minor), \`${label.patch}\` (patch).`,
		"",
		"- [ ] Impact label on the PR or its referenced issues",
		"- [ ] Release authorized by `release_at` or a release label",
		"- [ ] Tag, Release and files will be created on merge"
	].join("\n");
}
// src/core/plan.ts
const IMPACT_ORDER = [
	"patch",
	"minor",
	"major"
];
var VersionChangeError = class extends Error {
	name = "VersionChangeError";
	constructor(message) {
		super(message);
	}
};
function closedIssueNumbers(pr) {
	const found = /* @__PURE__ */ new Set();
	for (const match of pr.body.matchAll(/\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d+)/gi)) found.add(Number(match[1]));
	return [...found];
}
function normalize(labels) {
	return labels.map((label) => label.toLowerCase());
}
/**
* Decide a single change from the first source (in policy order) that has at
* least one impact or release label. Priority within a source:
* major > minor > patch, then release format labels.
*/
function decideChange(config, signals) {
	const { label, release, policies } = config.workflow;
	const impactLabels = {
		major: label.major.toLowerCase(),
		minor: label.minor.toLowerCase(),
		patch: label.patch.toLowerCase()
	};
	const releaseLabels = Object.fromEntries(Object.entries(release.labels).map(([format, name]) => [format, name.toLowerCase()]));
	const sources = {
		pr: normalize(signals.pr.labels),
		issues: signals.issues.flatMap((issue) => normalize(issue.labels))
	};
	for (const source of policies.sources) {
		const labels = sources[source];
		if (labels.length === 0) continue;
		const impacts = IMPACT_ORDER.filter((impact) => labels.includes(impactLabels[impact]));
		const format = Object.keys(releaseLabels).find((name) => labels.includes(releaseLabels[name]));
		const highest = impacts.at(-1);
		const minimum = IMPACT_ORDER.indexOf(release.release_at ?? "patch");
		if (format) return {
			change: { format },
			sources: [source],
			labels,
			released: true
		};
		if (highest && IMPACT_ORDER.indexOf(highest) >= minimum) return {
			change: { bump: highest },
			sources: [source],
			labels,
			released: true
		};
	}
	throw new VersionChangeError(`no impact or release label found in sources: ${policies.sources.join(", ")}`);
}
/** Compute the full release plan from platform signals, current version and config (pure). */
function planRelease(config, signals, current) {
	const decision = decideChange(config, signals);
	const change = decision.change;
	const version = nextVersion(current, change, config.version);
	const tag = `${config.workflow.policies.tag_prefix}${version}`;
	const lines = [`## ${signals.pr.title} (#${signals.pr.number})`];
	for (const issue of signals.issues) lines.push(`- Closes #${issue.number}: ${issue.title}`);
	return {
		current,
		version,
		tag,
		change: decision.change,
		sources: decision.sources,
		labels: decision.labels,
		released: decision.released,
		notes: lines.join("\n")
	};
}
/** Collect issue signals referenced by the PR, using the platform reader. */
async function collectIssues(pr, readIssue) {
	const numbers = [.../* @__PURE__ */ new Set([...closedIssueNumbers(pr), ...pr.closesIssues])];
	return Promise.all(numbers.map(readIssue));
}
// src/core/apply.ts
/** Read-only diagnostics for an open PR; posts the generic checklist comment. */
async function checkPr(config, adapter, prNumber, options = {}) {
	const diagnostics = doctor(config);
	if (options.doctor && diagnostics.some((d) => d.level === "error")) return {
		diagnostics,
		skipped: true
	};
	if (options.prComment ?? config.workflow.publish.pr_comment) await adapter.postPrComment(prNumber, config.workflow.publish.pr_comment_marker, prCommentBody(config.workflow.publish.pr_comment_marker, config.workflow));
	return {
		diagnostics,
		skipped: false
	};
}
/** Full release flow for a merged PR. */
async function applyRelease(config, adapter, prNumber, overrides = {}) {
	const diagnostics = doctor(config);
	if (overrides.doctor && diagnostics.some((d) => d.level === "error")) return {
		diagnostics,
		skipped: true
	};
	const pr = await adapter.getPullRequest(prNumber);
	const signals = {
		pr,
		issues: await collectIssues(pr, (number) => adapter.getIssue(number))
	};
	const prefix = config.workflow.policies.tag_prefix;
	const latest = await adapter.getLatestTag(prefix);
	const plan = planRelease(config, signals, latest ? latest.name.slice(prefix.length) : "0.0.0");
	const { files, dist, publish } = config.workflow;
	const dryRun = overrides.dry_run ?? publish.dry_run;
	const trace = writeOutputs(files, plan);
	if (dryRun || !plan.released) return {
		plan,
		diagnostics,
		skipped: dryRun
	};
	const changed = applyVersionPatterns(files, plan.version);
	const toCommit = /* @__PURE__ */ new Set([...changed, ...trace]);
	if (files.commit_changes && toCommit.size > 0) await adapter.commitFiles([...toCommit], `chore: release ${plan.tag}`);
	if (dist.command) runDistCommands(dist.command);
	const assets = [];
	if (dist.dir) assets.push(packDist(dist.dir, plan.version));
	const sha = await adapter.getHeadSha();
	if (publish.create_tag) await adapter.createTag(plan.tag, sha);
	if (publish.create_release && publish.create_tag) await adapter.createRelease({
		tag: plan.tag,
		name: plan.tag,
		notes: plan.notes,
		assets
	});
	return {
		plan,
		diagnostics,
		skipped: false
	};
}
/** Helper exposed for local tooling: prints the version decision as JSON. */
function formatPlan(plan) {
	return JSON.stringify({
		current: plan.current,
		version: plan.version,
		tag: plan.tag,
		change: plan.change,
		sources: plan.sources,
		labels: plan.labels,
		released: plan.released
	}, null, 4);
}
export { VersionChangeError, applyRelease, checkPr, collectIssues, createGhAdapter, decideChange, doctor, formatPlan, loadConfig, parseConfigDocument, planRelease, workflowConfigSchema };
