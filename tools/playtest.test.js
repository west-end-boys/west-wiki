import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

import { frontEndBuild, npmInvocation, playtestServices, preflight } from "./playtest.js";

const ADMIN = { APP_ADMIN_EMAIL: "keeper@example.com", APP_ADMIN_PASSWORD: "a-long-enough-secret" };
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SCRIPT = fileURLToPath(new URL("./playtest.mjs", import.meta.url));
/** A refusal needs no servers, so it is immediate; anything slower is a bug. */
const REFUSAL_TIMEOUT_MS = 3000;

const dirs = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A playtest directory, with whichever of the two databases already exist. */
function paths({ kbDb = false, appDb = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "playtest-test-"));
  dirs.push(dir);
  const kbDbPath = join(dir, "kb.db");
  const appDbPath = join(dir, "app.db");
  if (kbDb) writeFileSync(kbDbPath, "");
  if (appDb) writeFileSync(appDbPath, "");
  return { kbDbPath, appDbPath };
}

describe("preflight", () => {
  it("passes when the map is imported and the Administrator is set", () => {
    expect(preflight(paths({ kbDb: true }), ADMIN)).toEqual([]);
  });

  it("refuses when the map has never been imported, naming the command", () => {
    const [refusal] = preflight(paths(), ADMIN);

    expect(refusal).toContain("npm run import:map");
  });

  it("refuses a new application database with no Administrator, naming both variables", () => {
    const refusals = preflight(paths({ kbDb: true }), {}).join("\n");

    expect(refusals).toContain("APP_ADMIN_EMAIL");
    expect(refusals).toContain("APP_ADMIN_PASSWORD");
  });

  it("does not ask for an Administrator when the database already has one", () => {
    // The variables are read only to create a database, never to change one.
    expect(preflight(paths({ kbDb: true, appDb: true }), {})).toEqual([]);
  });

  it("collects every refusal at once rather than stopping at the first", () => {
    expect(preflight(paths(), {}).length).toBeGreaterThan(1);
  });
});

describe("playtestServices", () => {
  const services = playtestServices();

  it("starts the knowledge base, the application and the front end", () => {
    expect(services.map(({ name }) => name)).toEqual(["kb", "app-be", "app-fe"]);
  });

  it("gives every service an address to point a tunnel at", () => {
    for (const service of services) {
      expect(service.url, service.name).toMatch(/^http:\/\/localhost:\d+$/);
    }
  });

  it("runs the application's production server, never the dev one", () => {
    // The dev server's Administrator password is committed to this repository.
    const appBe = services.find(({ name }) => name === "app-be");

    expect(appBe?.args).toContain("start");
    expect(appBe?.args.join(" ")).not.toContain("dev");
  });

  it("runs npm the same way for every npm service", () => {
    const npm = npmInvocation();
    for (const service of services.filter(({ name }) => name !== "app-fe")) {
      expect(service.command, service.name).toBe(npm.command);
      expect(service.args.slice(0, npm.args.length), service.name).toEqual(npm.args);
    }
  });

  it("serves the front end directly rather than through a build-and-serve chain", () => {
    // `npm run dev` is `npm run build && node serve.mjs`. Signalling that npm
    // kills the wrapper and leaves serve.mjs running with ppid 1 - verified by
    // running it. A direct node process is the one we can actually stop.
    const appFe = services.find(({ name }) => name === "app-fe");

    expect(appFe?.command).toBe(process.execPath);
    expect(appFe?.args.at(-1)).toMatch(/serve\.mjs$/);
  });
});

describe("frontEndBuild", () => {
  it("builds the front end before anything is served", () => {
    // Serving it directly means nothing else runs tsc first, so this must.
    const build = frontEndBuild();
    const npm = npmInvocation();

    expect(build.command).toBe(npm.command);
    expect(build.args).toEqual([...npm.args, "run", "build", "--workspace", "packages/app-fe"]);
  });
});

describe("npmInvocation", () => {
  it("is a command this platform can really spawn", () => {
    // Asserting the command's name proved nothing: `npm.cmd` passed that check
    // on every platform while Windows refused to spawn it (#215). Only a real
    // spawn tells.
    const npm = npmInvocation();

    const result = spawnSync(npm.command, [...npm.args, "--version"], { encoding: "utf8" });

    expect(result.error).toBeUndefined();
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toMatch(/^\d+\.\d+\.\d+/);
  });

  it("runs the npm that launched it, when there is one", () => {
    const npm = npmInvocation({ npm_execpath: "/somewhere/npm-cli.js" });

    expect(npm).toEqual({ command: process.execPath, args: ["/somewhere/npm-cli.js"] });
  });
});

describe("npm run playtest", () => {
  /**
   * The entry point is run for real, not mocked. tools/map-viewer/serve.test.js
   * records why: how a child is launched is the thing most likely to break, and
   * it broke on Windows while every unit test stayed green. The refusal path
   * proves the script runs and exits without binding any port or starting a
   * server, so it is the one path cheap enough to assert here. The
   * three-process start is verified by running it.
   */
  function runPlaytest(env) {
    return new Promise((resolve) => {
      const child = spawn(process.execPath, [SCRIPT], {
        cwd: ROOT,
        env: { ...process.env, ...env },
        stdio: ["ignore", "pipe", "pipe"],
        detached: process.platform !== "win32",
      });
      let stdout = "";
      let stderr = "";
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (chunk) => (stdout += chunk));
      child.stderr.on("data", (chunk) => (stderr += chunk));

      // A refusal exits at once. If it ever does not, the script has started
      // real servers, so take the whole process group down rather than leave
      // three of them behind for the rest of the suite.
      const abandon = setTimeout(() => {
        if (child.pid !== undefined && process.platform !== "win32") {
          try {
            process.kill(-child.pid, "SIGKILL");
          } catch {
            /* already gone */
          }
        } else {
          child.kill("SIGKILL");
        }
      }, REFUSAL_TIMEOUT_MS);

      child.once("exit", (code, signal) => {
        clearTimeout(abandon);
        resolve({ code, signal, stdout, stderr });
      });
    });
  }

  it("refuses before starting anything when the map is not imported", async () => {
    const { kbDbPath, appDbPath } = paths();

    const { code, signal, stdout, stderr } = await runPlaytest({
      KB_DB_PATH: kbDbPath,
      APP_DB_PATH: appDbPath,
      ...ADMIN,
    });

    expect(signal).toBeNull();
    expect(code).toBe(1);
    expect(stderr).toContain("npm run import:map");
    // Nothing was started: no service announced itself.
    expect(stdout).not.toContain("knowledge base ->");
  });

  it("names both Administrator variables when a new database has neither", async () => {
    const { kbDbPath, appDbPath } = paths({ kbDb: true });

    const { code, signal, stderr } = await runPlaytest({
      KB_DB_PATH: kbDbPath,
      APP_DB_PATH: appDbPath,
      APP_ADMIN_EMAIL: "",
      APP_ADMIN_PASSWORD: "",
    });

    expect(signal).toBeNull();
    expect(code).toBe(1);
    expect(stderr).toContain("APP_ADMIN_EMAIL");
    expect(stderr).toContain("APP_ADMIN_PASSWORD");
  });
});
