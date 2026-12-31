/**
 * What `npm run playtest` starts, and what must be true before it does.
 *
 * Kept apart from playtest.mjs so the plan and the refusals can be tested
 * without starting three servers on real ports.
 */
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** Ports each service defaults to; see doc/DEVELOPMENT.md for the overrides. */
const KB_PORT = 7390;
const APP_BE_PORT = 3000;
const APP_FE_PORT = 5173;

const inRepo = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));

/** The npm that ships beside the running node, by each platform's install layout. */
function bundledNpmCli() {
  const nodeDir = dirname(process.execPath);
  return process.platform === "win32"
    ? join(nodeDir, "node_modules", "npm", "bin", "npm-cli.js")
    : join(nodeDir, "..", "lib", "node_modules", "npm", "bin", "npm-cli.js");
}

/**
 * How to run npm: as `node <npm-cli.js>`, never through the `npm` shim.
 *
 * On Windows the shim is `npm.cmd`, and Node refuses to spawn a .cmd without a
 * shell (spawn EINVAL, since the CVE-2024-27980 fix) - so `npm run playtest`
 * died before starting anything (#215). Running npm's own script with the node
 * already running needs no shell anywhere. `npm_execpath` is the npm that
 * launched us (`npm run playtest`); under `npx` it names npx's script, whose
 * npm sibling is the one wanted.
 */
export function npmInvocation(env = process.env) {
  const launcher = env.npm_execpath?.replace(/npx-cli\.js$/, "npm-cli.js");
  return { command: process.execPath, args: [launcher ?? bundledNpmCli()] };
}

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
 * npm runs as `node <npm-cli.js>` (npmInvocation), which every platform can
 * spawn; only a real spawn proves that (#215). The front end skips npm
 * altogether; see the note on it below.
 */
export function frontEndBuild() {
  const npm = npmInvocation();
  return {
    name: "app-fe build",
    command: npm.command,
    args: [...npm.args, "run", "build", "--workspace", "packages/app-fe"],
  };
}

export function playtestServices() {
  const npm = npmInvocation();
  return [
    {
      name: "kb",
      what: "knowledge base",
      command: npm.command,
      args: [...npm.args, "start", "--workspace", "packages/kb"],
      url: `http://localhost:${String(KB_PORT)}`,
    },
    {
      name: "app-be",
      what: "application (production)",
      command: npm.command,
      args: [...npm.args, "start", "--workspace", "packages/app-be"],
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
