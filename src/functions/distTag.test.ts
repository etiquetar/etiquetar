import { describe, expect, it } from "vitest";
import { distTag } from "./distTag.js";

describe("distTag", () => {
    it("returns latest for a plain semver", () => {
        expect(distTag("5.4.3")).toBe("latest");
        expect(distTag("1.0.0+build.7")).toBe("latest");
    });

    it("returns the prerelease channel", () => {
        expect(distTag("1.2.3-rc.1")).toBe("rc");
        expect(distTag("1.2.3-beta.2")).toBe("beta");
    });

    it("rejects numeric prereleases and invalid versions", () => {
        expect(() => distTag("1.2.3-1")).toThrow("cannot infer a dist-tag");
        expect(() => distTag("1.2.3-rc.1.2")).toThrow("cannot infer a dist-tag");
        expect(() => distTag("not-a-version")).toThrow("unsupported version");
    });
});
