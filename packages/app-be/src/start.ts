import { fileURLToPath } from "node:url";

import { buildProductionServer } from "./production-server.js";

/**
 * `npm start`: the production server, safe to expose through a tunnel
 * (doc/PLAYTEST.md). Its data lives apart from the dev server's: started on the
 * dev database, it would find an existing campaign and serve the dev
 * Administrator, whose password is committed to the repository.
 */
const playtestFile = (name: string) =>
  fileURLToPath(new URL(`../../../data/runtime/playtest/${name}`, import.meta.url));

const appDbPath = process.env.APP_DB_PATH ?? playtestFile("app.db");
const kbFilePath = process.env.KB_FILE_PATH ?? playtestFile("kb-events.json");
const mapPath =
  process.env.MAP_PATH ??
  fileURLToPath(new URL("../../../data/maps/western-reaches-surface.json", import.meta.url));
const port = Number(process.env.PORT ?? 3000);

try {
  const { app } = await buildProductionServer({ appDbPath, kbFilePath, mapPath, env: process.env });
  app.listen(port, () => {
    console.log(`app-be (production) listening on http://localhost:${port}`);
    console.log(`App database:   ${appDbPath}`);
    console.log(`KB persistence: ${kbFilePath}`);
    console.log(`World seed:     ${mapPath}`);
  });
} catch (error) {
  console.error(`app-be did not start: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
