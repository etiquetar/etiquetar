import { appendFileSync, readFileSync } from "node:fs";
import { applyRelease, checkPr, createGhAdapter, formatPlan, loadConfig } from "./apply-a5a77acd.mjs";
// src/action.ts
function input(name) {
	return process.env[`INPUT_${name.toUpperCase().replaceAll(" ", "_")}`] || void 0;
}
function output(name, value) {
	const file = process.env.GITHUB_OUTPUT;
	if (!file) return;
	const delimiter = `EOF_${Math.random().toString(36).slice(2)}`;
	appendFileSync(file, `${name}<<${delimiter}\n${value}\n${delimiter}\n`, "utf8");
}
async function main() {
	const config = loadConfig(input("config") ?? "docs/etiquetar.yml");
	const adapter = createGhAdapter();
	const eventPath = process.env.GITHUB_EVENT_PATH;
	const event = eventPath ? JSON.parse(readFileSync(eventPath, "utf8")) : {};
	const pr = event.pull_request;
	const prNumber = Number(pr?.number ?? event.number ?? 0);
	const action = String(event.action ?? "apply");
	const doctorFlag = input("doctor") === "true";
	const dryRun = input("dry_run") ? input("dry_run") === "true" : void 0;
	const prComment = input("pr_comment") ? input("pr_comment") === "true" : void 0;
	if (action === "closed" && pr?.merged === true) {
		const result = await applyRelease(config, adapter, prNumber, {
			doctor: doctorFlag,
			dry_run: dryRun
		});
		if (result.plan) {
			output("version", result.plan.version);
			output("tag", result.plan.tag);
			output("change", JSON.stringify(result.plan.change));
			output("released", String(result.plan.released && !result.skipped));
			process.stdout.write(`${formatPlan(result.plan)}\n`);
		}
		return;
	}
	const result = await checkPr(config, adapter, prNumber, {
		doctor: doctorFlag,
		prComment
	});
	for (const diagnostic of result.diagnostics) process.stdout.write(`${diagnostic.level}: ${diagnostic.message}\n`);
	if (doctorFlag && result.diagnostics.some((d) => d.level === "error")) process.exitCode = 1;
}
main().catch((error) => {
	console.error(error instanceof Error ? error.message : String(error));
	process.exitCode = 1;
});
export {};
