import { appendBatch } from "../append/append-batch.js";
import { BatchRejectedError } from "../append/batch-rejected-error.js";
import type { EventLog } from "../log/event-log.js";
import { buildMapBatch } from "./map-batch.js";

export interface ImportSummary {
  regions: number;
  locations: number;
  /** The map was imported before, and nothing was recorded this time. */
  alreadyImported: boolean;
}

/**
 * Seed the world from a map transcription, whole or not at all. A map is
 * imported once: from then on the world changes by recording facts, so a file
 * that has changed since is refused.
 */
export async function importMap(log: EventLog, map: unknown): Promise<ImportSummary> {
  const { mapId, request, regions, locations } = buildMapBatch(map);
  try {
    const { repeated } = await appendBatch(log, request);
    return { regions, locations, alreadyImported: repeated };
  } catch (error) {
    if (!isMismatch(error)) throw error;
    throw new Error(
      `${mapId} has already been imported, with different regions or locations. ` +
        "The world no longer follows the file: record the change as facts instead.",
      { cause: error },
    );
  }
}

const isMismatch = (error: unknown): boolean =>
  error instanceof BatchRejectedError && error.rejection.reason === "IDEMPOTENCY_MISMATCH";
