import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
    resolve: {
        alias: {
            "@function": fileURLToPath(new URL("./src/functions", import.meta.url)),
        },
    },
});
