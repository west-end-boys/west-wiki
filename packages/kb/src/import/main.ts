/** `npm run import:map`: seed the KB's database from the map transcription. */
import { readFile } from "node:fs/promises";

import { readConfig } from "../config.js";
import { openSqliteEventLog } from "../log/sqlite-event-log.js";
import { importMap } from "./import-map.js";

try {
  const { dbPath, mapPath } = readConfig(process.env);
  // Read first, so that a wrong path does not leave an empty database behind.
  const map: unknown = JSON.parse(await readFile(mapPath, "utf8"));
  const log = openSqliteEventLog(dbPath);
  try {
    const { regions, locations, alreadyImported } = await importMap(log, map);
    const what = `${regions} regions and ${locations} locations`;
    console.log(
      alreadyImported
        ? `Nothing to do: ${dbPath} already has the map's ${what}.`
        : `Imported ${what} into ${dbPath}.`,
    );
  } finally {
    await log.close();
  }
} catch (error) {
  console.error(`Map import failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
