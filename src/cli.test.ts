import { describe, expect, it } from "vitest";
import { parseArgs } from "./cli.js";

describe("parseArgs", () => {
    it("defaults doctor without --pr", () => {
        expect(parseArgs(["doctor"])).toEqual({
            command: "doctor",
            configPath: "docs/etiquetar.yml",
            pr: 0,
            yes: false,
        });
    });

    it("parses plan with --pr and --config", () => {
        expect(parseArgs(["plan", "--pr", "7", "--config", "custom.yml"])).toEqual({
            command: "plan",
            configPath: "custom.yml",
            pr: 7,
            yes: false,
        });
    });

    it("parses apply with --yes", () => {
        expect(parseArgs(["apply", "--yes", "--pr", "7"])).toEqual({
            command: "apply",
            configPath: "docs/etiquetar.yml",
            pr: 7,
            yes: true,
        });
    });

    it("requires --yes for apply", () => {
        expect(() => parseArgs(["apply", "--pr", "7"])).toThrow(
            "apply performs commits/tags/releases; pass --yes to confirm or use plan",
        );
    });

    it("rejects --yes for non-apply commands", () => {
        expect(() => parseArgs(["plan", "--pr", "7", "--yes"])).toThrow(
            "--yes is only allowed for 'apply'",
        );
        expect(() => parseArgs(["doctor", "--yes"])).toThrow(
            "--yes is only allowed for 'apply'",
        );
    });

    it("requires a positive --pr for plan and apply", () => {
        expect(() => parseArgs(["plan"])).toThrow("--pr <number> is required");
        expect(() => parseArgs(["apply", "--yes"])).toThrow("--pr <number> is required");
    });

    it("rejects a missing flag value", () => {
        expect(() => parseArgs(["plan", "--pr"])).toThrow("missing value for '--pr'");
        expect(() => parseArgs(["doctor", "--config"])).toThrow("missing value for '--config'");
    });

    it("rejects an option-like flag value", () => {
        expect(() => parseArgs(["plan", "--config", "--pr", "7"])).toThrow(
            "missing value for '--config'",
        );
        expect(() => parseArgs(["apply", "--pr", "--yes"])).toThrow("missing value for '--pr'");
    });

    it("rejects duplicate flags", () => {
        expect(() => parseArgs(["doctor", "--config", "a.yml", "--config", "b.yml"])).toThrow(
            "duplicate '--config' argument",
        );
        expect(() => parseArgs(["plan", "--pr", "7", "--pr", "8"])).toThrow(
            "duplicate '--pr' argument",
        );
        expect(() => parseArgs(["apply", "--pr", "7", "--yes", "--yes"])).toThrow(
            "duplicate '--yes' argument",
        );
    });

    it("rejects unknown commands and arguments", () => {
        expect(() => parseArgs(["bogus"])).toThrow("usage: etiquetar");
        expect(() => parseArgs(["doctor", "--bogus"])).toThrow("unexpected argument '--bogus'");
    });
});
