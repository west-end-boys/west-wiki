import { fileURLToPath } from "node:url";

const DEFAULT_PORT = "7390";
const HIGHEST_PORT = 65535;

const inData = (path: string) =>
  fileURLToPath(new URL(`../../../data/${path}`, import.meta.url));

export interface KbConfig {
  port: number;
  dbPath: string;
  mapPath: string;
}

/** doc/kb/SPECS.md, Configuration. Throws if a value cannot be used. */
export function readConfig(env: NodeJS.ProcessEnv): KbConfig {
  return {
    port: parsePort(env.KB_PORT ?? DEFAULT_PORT),
    dbPath: env.KB_DB_PATH ?? inData("runtime/kb.db"),
    mapPath: env.MAP_PATH ?? inData("maps/western-reaches-surface.json"),
  };
}

function parsePort(text: string): number {
  const port = Number(text);
  if (!/^\d+$/.test(text) || port > HIGHEST_PORT) {
    throw new Error(`KB_PORT must be a port number, not "${text}"`);
  }
  return port;
}
