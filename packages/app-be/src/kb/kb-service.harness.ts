/**
 * A real KB service over real HTTP, for tests that must exercise the seam
 * rather than a mock of it (.autocode/core/workflow/tdd.md, Test Tiers).
 *
 * Excluded from the production build by tsconfig.build.json: it imports
 * @west-wiki/kb, which app-be depends on only to test against.
 */
import type { Server } from "node:http";

import { importMap } from "@west-wiki/kb/src/import/import-map.js";
import { createKbApp } from "@west-wiki/kb/src/http/create-kb-app.js";
import { listen } from "@west-wiki/kb/src/http/listen.js";
import type { EventLog } from "@west-wiki/kb/src/log/event-log.js";
import { openSqliteEventLog } from "@west-wiki/kb/src/log/sqlite-event-log.js";

export interface RunningKb {
  baseUrl: string;
  /** Faults the KB kept from its responses; assert this is empty. */
  faults: unknown[];
  close(): Promise<void>;
}

/**
 * Serve a KB over an in-memory log on a free loopback port.
 *
 * `map`, when given, is imported first: with the service in place the KB owns
 * the world's regions and locations, so a KB that has never had the map
 * imported knows of no location to activate a character at.
 */
export async function startKb(map?: unknown): Promise<RunningKb> {
  const log: EventLog = openSqliteEventLog(":memory:");
  if (map !== undefined) await importMap(log, map);

  const faults: unknown[] = [];
  const server: Server = await listen(
    createKbApp(log, { onFault: (error) => faults.push(error) }),
    0,
  );
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    faults,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await log.close();
    },
  };
}
