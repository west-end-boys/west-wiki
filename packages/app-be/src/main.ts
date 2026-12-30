import { fileURLToPath } from "node:url";

import { buildDevServer, DEV_ADMIN_EMAIL, DEV_ADMIN_PASSWORD } from "./dev-server.js";

const runtimeFile = (name: string) =>
  fileURLToPath(new URL(`../../../data/runtime/${name}`, import.meta.url));

const kbFilePath = process.env.KB_FILE_PATH ?? runtimeFile("kb-events.json");
const appDbPath = process.env.APP_DB_PATH ?? runtimeFile("app.db");
const mapPath =
  process.env.MAP_PATH ??
  fileURLToPath(new URL("../../../data/maps/western-reaches-surface.json", import.meta.url));

const { app } = await buildDevServer({
  appDbPath,
  kb: { kind: "file", filePath: kbFilePath },
  mapPath,
});
const port = Number(process.env.PORT ?? 3000);

app.listen(port, () => {
  console.log(`app-be listening on http://localhost:${port}`);
  console.log(`Seeded Administrator "${DEV_ADMIN_EMAIL}" / "${DEV_ADMIN_PASSWORD}".`);
  console.log(`KB persistence: ${kbFilePath}`);
  console.log(`App database:   ${appDbPath}`);
  console.log(`World seed:     ${mapPath}`);
  console.log(`Try:`);
  console.log(
    `  curl -X POST http://localhost:${port}/auth/login -H "Content-Type: application/json" -d '{"email":"${DEV_ADMIN_EMAIL}","password":"${DEV_ADMIN_PASSWORD}"}'`,
  );
  console.log(
    `  # then: curl -H "Authorization: Bearer <sessionId>" http://localhost:${port}/campaign`,
  );
});
