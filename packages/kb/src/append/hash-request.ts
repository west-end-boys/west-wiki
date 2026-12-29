import { createHash } from "node:crypto";

import type { Fields } from "../registry/parse.js";

/** Identifies a request's content, whatever order its keys are in. Leaves out its key. */
export function hashRequest(request: Fields): string {
  // JSON leaves out members that are undefined.
  const content = { ...request, idempotencyKey: undefined };
  return createHash("sha256").update(JSON.stringify(content, sortKeys)).digest("hex");
}

function sortKeys(_key: string, value: unknown): unknown {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)));
}
