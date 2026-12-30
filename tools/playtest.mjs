/**
 * `npm run playtest`: the knowledge base, the production application and the
 * front end, started together and stopped together.
 *
 * Since #181 the application reads the world from the KB service, so a
 * playtest is three long-running processes. Starting them by hand invites the
 * two failures this script refuses up front: an application started without
 * its KB, and a KB the map was never imported into. Both look like a broken
 * application rather than an unstarted one.
 */
import { spawn } from "node:child_process";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { frontEndBuild, playtestPaths, playtestServices, preflight } from "./playtest.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const WINDOWS = process.platform === "win32";
/** How long a service gets to go down before this script stops waiting. */
const STOP_GRACE_MS = 5000;

const refusals = preflight(playtestPaths(process.env), process.env);
if (refusals.length > 0) {
  console.error("A playtest cannot start yet:\n");
  for (const refusal of refusals) console.error(`- ${refusal}\n`);
  process.exit(1);
}

// The front end is served directly, so nothing else compiles it first.
const build = frontEndBuild();
console.log(`[playtest] building the front end...`);
const built = await new Promise((resolve) => {
  const child = spawn(build.command, build.args, { cwd: ROOT, env: process.env, stdio: "inherit" });
  child.once("error", (error) => {
    console.error(`[playtest] the front end could not be built: ${error.message}`);
    resolve(1);
  });
  child.once("exit", (code) => resolve(code ?? 1));
});
if (built !== 0) {
  console.error("[playtest] the front end did not build; nothing was started.");
  process.exit(1);
}

const services = playtestServices();
const running = new Map();
let stopping = false;

for (const service of services) {
  const child = spawn(service.command, service.args, {
    cwd: ROOT,
    env: process.env,
    stdio: ["ignore", "pipe", "pipe"],
    // Deliberately NOT detached. A service in its own process group survives
    // this script being killed outright, leaving three servers listening with
    // nothing supervising them. Sharing this script's group means a terminal
    // Ctrl-C reaches every service directly, and a hard kill of the group
    // takes them with it.
  });

  prefix(child.stdout, service.name, console.log);
  prefix(child.stderr, service.name, console.error);

  child.once("exit", (code, signal) => {
    running.delete(service.name);
    if (stopping) return;
    // One service going down leaves the others serving a stack that cannot
    // work. Say which, and take the rest with it.
    console.error(
      `\n[playtest] ${service.name} exited (${describeExit(code, signal)}). Stopping the rest.`,
    );
    stopAll(1);
  });

  child.once("error", (error) => {
    console.error(`[playtest] ${service.name} could not start: ${error.message}`);
    if (!stopping) stopAll(1);
  });

  running.set(service.name, child);
  console.log(`[playtest] ${service.name.padEnd(6)} ${service.what} -> ${service.url}`);
}

console.log("\n[playtest] Open the front end at the app-fe address. Ctrl-C stops everything.\n");

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => {
    console.log("\n[playtest] Stopping.");
    stopAll(0);
  });
}

/** Stop everything still running, then leave with `code`. */
function stopAll(code) {
  stopping = true;
  process.exitCode = code;
  // Leave even if something keeps the loop alive: a service's pipes stay open
  // while anything it started is still holding them.
  setTimeout(() => process.exit(code), STOP_GRACE_MS).unref();
  for (const [name, child] of running) {
    try {
      // /t takes the whole tree: npm sits between this script and the server.
      if (WINDOWS) spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"]);
      else child.kill("SIGTERM");
    } catch (error) {
      // Already gone is the outcome we wanted; anything else is worth seeing.
      if (error.code !== "ESRCH") console.error(`[playtest] ${name}: ${error.message}`);
    }
  }
  running.clear();
}

/**
 * Tag each line with the service it came from, so three logs stay readable.
 *
 * Nothing is printed once a stop is under way. npm reports a service killed by
 * SIGTERM as `Lifecycle script failed ... code 143`, which is just 128 + 15 and
 * reads as a failure to someone who pressed Ctrl-C a second earlier. The
 * supervisor's own messages still print, so a stop is never silent.
 */
function prefix(stream, name, write) {
  let buffered = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk) => {
    buffered += chunk;
    const lines = buffered.split("\n");
    buffered = lines.pop() ?? "";
    if (stopping) return;
    for (const line of lines) write(`[${name}] ${line}`);
  });
  stream.on("end", () => {
    if (buffered !== "" && !stopping) write(`[${name}] ${buffered}`);
  });
}

function describeExit(code, signal) {
  if (signal !== null) return `signal ${signal}`;
  return `code ${String(code)}`;
}
