import { describe, expect, it } from "vitest";

import {
  CONNECTION_TYPES,
  connectionProblems,
  edgeKey,
  mapConnectionProblems,
  parseHexRef,
  sameEdge,
  stageText,
} from "./connections.js";

/** A connection as the map file stores it. */
const conn = (from, to, type = "path") => ({
  from: { x: from[0] * 100, y: from[1] },
  to: { x: to[0] * 100, y: to[1] },
  type,
});

describe("parseHexRef", () => {
  it("reads the last two digits as the row and the rest as the column", () => {
    expect(parseHexRef("304")).toEqual({ col: 3, row: 4 });
    expect(parseHexRef("4029")).toEqual({ col: 40, row: 29 });
  });

  it("reads a bare two-digit ref as column 0", () => {
    expect(parseHexRef("29")).toEqual({ col: 0, row: 29 });
  });

  it("rejects anything that is not a hex ref", () => {
    for (const bad of ["", "4", "12a", "-304", "3 04"]) {
      expect(parseHexRef(bad), bad).toBeNull();
    }
  });
});

describe("sameEdge", () => {
  it("treats a pair and its reverse as one edge", () => {
    expect(sameEdge(conn([40, 29], [39, 29]), conn([39, 29], [40, 29]))).toBe(true);
  });

  it("does not confuse different edges", () => {
    expect(sameEdge(conn([40, 29], [39, 29]), conn([40, 29], [40, 30]))).toBe(false);
  });

  it("ignores the type, because an edge is the pair of hexes", () => {
    // A river and a path between the same two hexes are the same edge, and
    // the second would be a redefinition rather than an addition.
    expect(sameEdge(conn([40, 29], [39, 29], "path"), conn([40, 29], [39, 29], "river"))).toBe(
      true,
    );
  });
});

describe("edgeKey", () => {
  it("is the same whichever way round the pair is given", () => {
    expect(edgeKey({ col: 40, row: 29 }, { col: 39, row: 29 })).toBe(
      edgeKey({ col: 39, row: 29 }, { col: 40, row: 29 }),
    );
  });
});

describe("connectionProblems", () => {
  const exists = (ref) => ["4029", "3929", "3830", "4030"].includes(ref);

  it("accepts an adjacent pair of hexes that exist", () => {
    expect(connectionProblems({ a: "4029", b: "4030", type: "path" }, exists, [])).toEqual([]);
  });

  it("refuses a hex that is not on the map, naming it", () => {
    const [problem] = connectionProblems({ a: "4029", b: "9999", type: "path" }, exists, []);

    expect(problem).toContain("9999");
  });

  it("refuses two hexes that are not adjacent, naming both", () => {
    // Connections sit between hexes, so an edge spans exactly one boundary.
    const [problem] = connectionProblems({ a: "4029", b: "3830", type: "path" }, exists, []);

    expect(problem).toContain("4029");
    expect(problem).toContain("3830");
    expect(problem).toMatch(/adjacent/i);
  });

  it("refuses a type the map does not declare", () => {
    // A descent joins locations across maps; it belongs to the KB contract (#194).
    const [problem] = connectionProblems({ a: "4029", b: "4030", type: "descent" }, exists, []);

    expect(problem).toContain("descent");
  });

  it("reports a pair already on the map as a no-op, in either order", () => {
    const existing = [conn([40, 29], [40, 30])];

    const [problem] = connectionProblems({ a: "4030", b: "4029", type: "path" }, exists, existing);

    expect(problem).toMatch(/already/i);
  });

  it("collects every problem rather than stopping at the first", () => {
    const problems = connectionProblems({ a: "9999", b: "8888", type: "road" }, exists, []);

    expect(problems.length).toBeGreaterThan(1);
  });
});

describe("stageText", () => {
  it("writes a [connections] section grouped by type", () => {
    const text = stageText([
      { a: "4029", b: "3929", type: "path" },
      { a: "1204", b: "1205", type: "river" },
      { a: "3929", b: "3830", type: "path" },
    ]);

    expect(text).toContain("[connections]");
    expect(text).toMatch(/path:\s+4029-3929, 3929-3830/);
    expect(text).toMatch(/river:\s+1204-1205/);
  });

  it("is empty when nothing is staged, so a dead Apply sends nothing", () => {
    expect(stageText([])).toBe("");
  });
});

describe("CONNECTION_TYPES", () => {
  it("is the surface's two and Morzomotha's tunnel", () => {
    // A cross-map link is a descent, and belongs to the KB contract, not a map file (#194).
    expect([...CONNECTION_TYPES]).toEqual(["path", "river", "tunnel"]);
  });
});

describe("mapConnectionProblems", () => {
  const map = (connections) => ({ connections });

  it("is silent on a map whose connections are all adjacent edges", () => {
    expect(mapConnectionProblems(map([conn([40, 29], [40, 30])]))).toEqual([]);
  });

  it("reports a connection that skips a hex, naming both ends", () => {
    // Two in the real transcription do this. Rendered, they draw a line
    // straight through a hex, which is easy to miss by eye.
    const [problem] = mapConnectionProblems(map([conn([31, 21], [31, 19])]));

    expect(problem).toContain("3121");
    expect(problem).toContain("3119");
    expect(problem).toMatch(/adjacent/i);
  });

  it("reports an edge recorded twice, whichever way round", () => {
    const problems = mapConnectionProblems(
      map([conn([40, 29], [40, 30], "path"), conn([40, 30], [40, 29], "river")]),
    );

    expect(problems.join("\n")).toMatch(/twice|duplicate/i);
  });
});

describe("connections on a map whose odd columns are raised (Morzomotha)", () => {
  // M010 and M111 touch on Guide p. 177; on the surface's stagger they would not.
  const exists = (ref) => ["010", "111", "109"].includes(ref);

  it("accepts a tunnel between hexes that are neighbours on that map", () => {
    expect(connectionProblems({ a: "010", b: "111", type: "tunnel" }, exists, [], "odd")).toEqual([]);
  });

  it("judges adjacency by the map's own stagger", () => {
    expect(connectionProblems({ a: "010", b: "111", type: "tunnel" }, exists, [], "even")).toEqual([
      "010 and 111 are not adjacent; a connection is an edge between two neighbouring hexes.",
    ]);
  });

  it("finds nothing wrong with a map's own tunnels between its neighbours", () => {
    const morzomotha = { map: { raisedColumns: "odd" }, connections: [conn([0, 10], [1, 11], "tunnel")] };

    expect(mapConnectionProblems(morzomotha)).toEqual([]);
  });

  it("stages tunnels in their own line", () => {
    expect(stageText([{ a: "010", b: "111", type: "tunnel" }])).toBe("[connections]\ntunnel: 010-111\n");
  });
});

describe("hexes without a tunnel", () => {
  const hex = (col, row, terrain = "deep tunnels") => ({ x: col * 100, y: row, terrain, regionId: "under" });
  const morzomotha = (hexes, connections) => ({ map: { raisedColumns: "odd" }, hexes, connections });

  it("names a hex on a tunnelled map that no tunnel reaches", () => {
    // Every Morzomotha hex is a tunnel or part of a cavern (#219), so one with
    // no tunnel is a drafting mistake or the first genuinely solid hex.
    const map = morzomotha([hex(0, 10), hex(1, 11), hex(0, 9)], [conn([0, 10], [1, 11], "tunnel")]);

    expect(mapConnectionProblems(map)).toEqual(["009 has no tunnel - every hex of a tunnelled map should have one"]);
  });

  it("is silent on a map with no tunnels at all, like the surface", () => {
    const surface = { hexes: [hex(3, 23, "grassland"), hex(3, 24, "grassland")], connections: [conn([3, 23], [3, 24])] };

    expect(mapConnectionProblems(surface)).toEqual([]);
  });
});
