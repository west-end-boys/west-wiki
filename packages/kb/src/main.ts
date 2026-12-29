/** `npm start --workspace packages/kb`: serve the KB to this machine. */
import { readConfig } from "./config.js";
import { createKbApp } from "./http/create-kb-app.js";
import { listen, LOOPBACK } from "./http/listen.js";
import { openSqliteEventLog } from "./log/sqlite-event-log.js";

try {
  const { port, dbPath } = readConfig(process.env);
  const log = openSqliteEventLog(dbPath);
  const server = await listen(createKbApp(log), port).catch(async (error: unknown) => {
    await log.close();
    throw error;
  });
  console.log(`KB listening on http://${LOOPBACK}:${port}`);
  console.log(`Database: ${dbPath}`);

  // Finish the requests in hand, then close the database cleanly.
  const stop = () => {
    server.close(() => void log.close());
    server.closeIdleConnections();
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
} catch (error) {
  console.error(`The KB did not start: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
