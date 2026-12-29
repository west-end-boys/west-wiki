import { fileURLToPath } from "node:url";

const inData = (path: string) =>
  fileURLToPath(new URL(`../../../data/${path}`, import.meta.url));

export interface KbConfig {
  dbPath: string;
  mapPath: string;
}

/** doc/kb/SPECS.md, Configuration. */
export function readConfig(env: NodeJS.ProcessEnv): KbConfig {
  return {
    dbPath: env.KB_DB_PATH ?? inData("runtime/kb.db"),
    mapPath: env.MAP_PATH ?? inData("maps/western-reaches-surface.json"),
  };
}
