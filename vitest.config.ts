import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/*/src/**/*.test.ts", "tools/**/*.test.js"],
    // Half the cores, not vitest's default of all but one. With a worker per
    // core, Node 26 saturates a 16-core Windows machine and the server
    // start-up tests pass their 5 s timeout; at half, the suite is both green
    // and faster (#207).
    maxWorkers: "50%",
  },
});
