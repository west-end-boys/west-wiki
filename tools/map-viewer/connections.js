/**
 * Connections: edges between two adjacent hexes of one map.
 *
 * `data/maps/README.md`: "Connections sit *between* hexes rather than on them,
 * which is why a fordable river is an edge while a major river is a hex." So a
 * connection joins exactly two neighbouring hexes, and `A-B` and `B-A` are the
 * same edge rather than two.
 *
 * The pure half of the viewer's connection mode, kept here so it can be tested
 * without a browser, like geometry.js and locations.js.
 */
import { neighbours, raisedColumnsOf, SURFACE_RAISED } from "./geometry.js";

/**
 * The types a map file may declare: the surface's `path` and `river`, and
 * Morzomotha's `tunnel` - a passage from one hex into its neighbour, named
 * after the Guide's Tunnels encounter zone (#219). A link between maps is a
 * *descent*: it joins two locations, not two hexes, and belongs to the KB
 * contract rather than to a map file (#194).
 */
export const CONNECTION_TYPES = Object.freeze(["path", "river", "tunnel"]);

/**
 * A hex ref as the corrections format writes it: the last two digits are the
 * row, anything before them the column. A bare two-digit ref is column 0.
 * Null when the text is not a ref at all.
 */
export function parseHexRef(text) {
  if (!/^\d{2,}$/.test(text)) return null;
  return { col: Number(text.slice(0, -2) || "0"), row: Number(text.slice(-2)) };
}

/** The ref for a hex, the inverse of parseHexRef. */
export const refOfHex = ({ col, row }) => `${String(col)}${String(row).padStart(2, "0")}`;

/** An edge's identity, the same whichever way round its hexes are given. */
export const edgeKey = (a, b) => [refOfHex(a), refOfHex(b)].sort().join("-");

const endsOf = (connection) => [
  { col: connection.from.x / 100, row: connection.from.y },
  { col: connection.to.x / 100, row: connection.to.y },
];

/** Do two stored connections join the same pair of hexes? Type is not part of it. */
export const sameEdge = (one, other) => {
  const [a, b] = endsOf(one);
  const [c, d] = endsOf(other);
  return edgeKey(a, b) === edgeKey(c, d);
};

const isAdjacent = (a, b, raised) =>
  neighbours(a.col, a.row, raised).some(([col, row]) => col === b.col && row === b.row);

/**
 * Why a staged connection cannot be recorded, as lines to show. Empty means it
 * can. Every reason is collected: finding the second only after fixing the
 * first means clicking it all again.
 *
 * @param staged - `{ a, b, type }`, hexes as refs
 * @param hexExists - whether a ref names a hex on the map
 * @param existing - the map's connections, to spot a pair already recorded
 * @param raised - the map's `raisedColumns`, which decides adjacency
 */
export function connectionProblems(staged, hexExists, existing, raised = SURFACE_RAISED) {
  const problems = [];
  const a = parseHexRef(staged.a);
  const b = parseHexRef(staged.b);

  for (const [ref, hex] of [
    [staged.a, a],
    [staged.b, b],
  ]) {
    if (hex === null) problems.push(`${ref} is not a hex reference.`);
    else if (!hexExists(ref)) problems.push(`${ref} is not a hex on this map.`);
  }

  if (!CONNECTION_TYPES.includes(staged.type)) {
    problems.push(
      `${staged.type} is not a connection type; a map may declare ${CONNECTION_TYPES.join(", ")}.`,
    );
  }

  // Only meaningful once both ends are real hexes.
  if (a !== null && b !== null && hexExists(staged.a) && hexExists(staged.b)) {
    if (!isAdjacent(a, b, raised)) {
      problems.push(
        `${staged.a} and ${staged.b} are not adjacent; a connection is an edge between two neighbouring hexes.`,
      );
    }
    const already = existing.find((connection) => {
      const [c, d] = endsOf(connection);
      return edgeKey(c, d) === edgeKey(a, b);
    });
    if (already !== undefined) {
      problems.push(`${staged.a}-${staged.b} is already recorded as a ${already.type}.`);
    }
  }

  return problems;
}

/** Staged connections as a `[connections]` section, grouped by type. */
export function stageText(staged) {
  if (staged.length === 0) return "";
  const lines = ["[connections]"];
  for (const type of CONNECTION_TYPES) {
    const pairs = staged
      .filter((one) => one.type === type)
      .map((one) => `${one.a}-${one.b}`);
    if (pairs.length > 0) lines.push(`${type}: ${pairs.join(", ")}`);
  }
  return `${lines.join("\n")}\n`;
}

/**
 * What is wrong with the connections already on a map, as lines to show.
 *
 * Reported on load beside the terrain and location checks, because a
 * connection that skips a hex draws as a line straight through it and is easy
 * to miss by eye. Two in the surface transcription do exactly that.
 */
export function mapConnectionProblems(map) {
  const problems = [];
  const raised = raisedColumnsOf(map);
  const seen = new Map();
  for (const connection of map.connections) {
    const [a, b] = [
      { col: connection.from.x / 100, row: connection.from.y },
      { col: connection.to.x / 100, row: connection.to.y },
    ];
    const refs = `${refOfHex(a)}-${refOfHex(b)}`;
    if (!isAdjacent(a, b, raised)) {
      problems.push(`${refs} (${connection.type}) is not adjacent - it skips a hex`);
    }
    const key = edgeKey(a, b);
    const first = seen.get(key);
    if (first === undefined) seen.set(key, connection.type);
    else problems.push(`${refs} is recorded twice, as ${first} and ${connection.type}`);
  }
  return [...problems, ...untunnelledHexProblems(map)];
}

/**
 * On a map with tunnels, every hex should have one: Morzomotha's hexes are
 * each a tunnel or part of a cavern (#219). A hex no tunnel reaches is a
 * drafting mistake, or the first genuinely solid hex - worth a look either way.
 * Silent on a map with no tunnels, such as the surface.
 */
function untunnelledHexProblems(map) {
  const tunnels = map.connections.filter((connection) => connection.type === "tunnel");
  if (tunnels.length === 0) return [];
  const reached = new Set(tunnels.flatMap((tunnel) => endsOf(tunnel).map(refOfHex)));
  return (map.hexes ?? [])
    .map((hex) => refOfHex({ col: hex.x / 100, row: hex.y }))
    .filter((ref) => !reached.has(ref))
    .map((ref) => `${ref} has no tunnel - every hex of a tunnelled map should have one`);
}
