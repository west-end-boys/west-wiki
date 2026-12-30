/**
 * What `npm run playtest` starts, and what must be true before it does.
 *
 * Kept apart from playtest.mjs so the plan and the refusals can be tested
 * without starting three servers on real ports.
 */
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Ports each service defaults to; see doc/DEVELOPMENT.md for the overrides. */
const KB_PORT = 7390;
const APP_BE_PORT = 3000;
const APP_FE_PORT = 5173;

const inRepo = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));

const npmCommand = () => (process.platform === "win32" ? "npm.cmd" : "npm");

/**
 * Where a playtest keeps its data. The application's half lives under
 * `playtest/` so it can never share the dev database, whose Administrator
 * password is committed to this repository.
 */
export function playtestPaths(env = process.env) {
  return {
    kbDbPath: env.KB_DB_PATH ?? inRepo("data/runtime/kb.db"),
    appDbPath: env.APP_DB_PATH ?? inRepo("data/runtime/playtest/app.db"),
  };
}

/**
 * Why a playtest cannot start yet, as lines to print. Empty means it can.
 *
 * Every reason is collected rather than reported one at a time: finding the
 * second problem only after fixing the first means starting over.
 */
export function preflight(paths, env = process.env) {
  const refusals = [];

  if (!existsSync(paths.kbDbPath)) {
    refusals.push(
      `The knowledge base has no database at ${paths.kbDbPath}.\n` +
        "  Import the map into it first: npm run import:map",
    );
  }

  // The variables are read only to create a database, never to change one, so
  // an existing app.db needs neither (packages/app-be/src/production-server.ts).
  if (!existsSync(paths.appDbPath)) {
    const missing = ["APP_ADMIN_EMAIL", "APP_ADMIN_PASSWORD"].filter(
      (name) => !env[name]?.trim(),
    );
    if (missing.length > 0) {
      refusals.push(
        `A new application database needs its first Administrator: set ${missing.join(" and ")}.\n` +
          "  They are read only to create the database, never to change an existing one.",
      );
    }
  }

  return refusals;
}

/**
 * The three processes a playtest runs, in start order.
 *
 * npm is named with its Windows extension where there is one: a POSIX shell
 * shim cannot be spawned there, and nothing but a real spawn catches it
 * (tools/map-viewer/serve.test.js). The front end skips npm altogether; see
 * the note on it below.
 */
export function frontEndBuild() {
  return {
    name: "app-fe build",
    command: npmCommand(),
    args: ["run", "build", "--workspace", "packages/app-fe"],
  };
}

export function playtestServices() {
  const npm = npmCommand();
  return [
    {
      name: "kb",
      what: "knowledge base",
      command: npm,
      args: ["start", "--workspace", "packages/kb"],
      url: `http://localhost:${String(KB_PORT)}`,
    },
    {
      name: "app-be",
      what: "application (production)",
      command: npm,
      args: ["start", "--workspace", "packages/app-be"],
      url: `http://localhost:${String(APP_BE_PORT)}`,
    },
    {
      name: "app-fe",
      what: "front end",
      // Served directly, not through `npm run dev`. That script is
      // `npm run build && node serve.mjs`, a shell chain: signalling its npm
      // kills the wrapper and leaves serve.mjs running with ppid 1. Verified
      // by running it, not by reasoning about it. frontEndBuild() does the
      // build this skips.
      command: process.execPath,
      args: [inRepo("packages/app-fe/serve.mjs")],
      url: `http://localhost:${String(APP_FE_PORT)}`,
    },
  ];
}
