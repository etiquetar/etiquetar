#!/usr/bin/env node
import { getInput, setFailed, setOutput } from "@actions/core";
import { context, getOctokit } from "@actions/github";
import { loadYamlConfig } from "./functions/config/index.js";
import { GithubPlatform } from "./functions/platform/index.js";
import { calculateVersion, readSemverConfig } from "./functions/workflow/index.js";

/** Run the workflow from action inputs and publish the resulting version. */
export async function runCli(): Promise<string> {
    try {
        const version = getInput("version", { required: true });
        const token = getInput("token", { required: true });
        const workflowConfig = getInput("config", { required: true });
        const semverConfigPath = getInput("semver-config", { required: true });

        loadYamlConfig(workflowConfig);
        const semverConfig = readSemverConfig(semverConfigPath);
        const { owner, repo } = context.repo;
        const platform = new GithubPlatform(getOctokit(token), owner, repo, context.issue.number);

        const result = await calculateVersion(platform, version, semverConfig);
        setOutput("version", result);
        return result;
    } catch (error) {
        setFailed(error instanceof Error ? error.message : String(error));
        throw error;
    }
}

if (process.argv[1]?.endsWith("cli.mjs")) {
    await runCli();
}
