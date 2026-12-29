/** For tests: a KB served over HTTP from an in-memory log, and a client for it. */
import type { AddressInfo } from "node:net";

import { CONTEXT_HEADERS, type ReadContext } from "@west-wiki/contract";

import type { EventLog } from "../log/event-log.js";
import { openSqliteEventLog } from "../log/sqlite-event-log.js";
import { createKbApp } from "./create-kb-app.js";
import { listen } from "./listen.js";

export interface Answer {
  status: number;
  body: unknown;
}

export interface ServedKb {
  /** For seeding what does not arrive over HTTP, such as the map. */
  log: EventLog;
  append(batch: unknown): Promise<Answer>;
  read(path: string, as: ReadContext): Promise<Answer>;
  stop(): Promise<void>;
}

export async function serveKb(): Promise<ServedKb> {
  const log = openSqliteEventLog(":memory:");
  const server = await listen(createKbApp(log), 0);
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const answer = async (response: Response): Promise<Answer> => ({
    status: response.status,
    body: await response.json(),
  });
  return {
    log,
    append: async (batch) =>
      answer(
        await fetch(`${url}/batches`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(batch),
        }),
      ),
    read: async (path, as) => answer(await fetch(url + path, { headers: headersFor(as) })),
    stop: async () => {
      await new Promise((resolve) => server.close(resolve));
      await log.close();
    },
  };
}

function headersFor(context: ReadContext): Record<string, string> {
  return {
    [CONTEXT_HEADERS.context]: context.kind,
    ...(context.kind === "viewer" && { [CONTEXT_HEADERS.viewerTier]: context.tier }),
    ...("userId" in context && { [CONTEXT_HEADERS.viewerUserId]: context.userId }),
  };
}
