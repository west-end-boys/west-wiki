import { describe, expect, it } from "vitest";

import { readConfig } from "./config.js";

describe("readConfig", () => {
  it("has a default for everything", () => {
    expect(readConfig({})).toEqual({
      port: 7390,
      dbPath: expect.stringMatching(/data[\\/]runtime[\\/]kb\.db$/),
      mapPath: expect.stringMatching(/data[\\/]maps[\\/]western-reaches-surface\.json$/),
    });
  });

  it("takes each from its variable", () => {
    expect(readConfig({ KB_PORT: "8000", KB_DB_PATH: "a.db", MAP_PATH: "b.json" })).toEqual({
      port: 8000,
      dbPath: "a.db",
      mapPath: "b.json",
    });
  });

  it.each(["", "http", "-1", "80.5", "65536"])("refuses %j as a port", (port) => {
    expect(() => readConfig({ KB_PORT: port })).toThrow(/KB_PORT/);
  });
});
