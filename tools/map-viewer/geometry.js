/**
 * Hex grid geometry for the map files.
 *
 * Flat-top hexes laid out in columns. On the surface an EVEN column sits half
 * a hex higher than an odd column at the same `y`, so a hex's physical
 * latitude is
 *
 *   lat = y - 0.5   (raised column: even on the surface)
 *   lat = y         (lowered column: odd on the surface)
 *
 * which is why surface even columns have no `y = 0` and odd ones no `y = 74`.
 * Morzomotha raises its odd columns instead; a map file says which in
 * `map.raisedColumns` (#219).
 * See data/maps/README.md — that document is authoritative and this module
 * must agree with it.
 *
 * Plain JS with no DOM dependency so the browser viewer and the test suite can
 * both load it. Canvas convention: +y is south.
 */

export const SQRT3 = Math.sqrt(3);

/**
 * Which columns sit half a hex higher: a map file's `map.raisedColumns`. The
 * surface raises even columns; Morzomotha (Guide p. 177) raises odd ones.
 * Every function below takes it last and defaults to the surface's.
 */
export const SURFACE_RAISED = "even";

/** The `raisedColumns` a map document declares, or the surface's. */
export const raisedColumnsOf = (doc) => doc?.map?.raisedColumns ?? SURFACE_RAISED;

/** Is this column one of the raised ones? */
const isRaised = (col, raised) => (col % 2 === 0) === (raised === "even");

/** Physical latitude of a hex, accounting for the column stagger. */
export const latOf = (col, row, raised = SURFACE_RAISED) =>
  isRaised(col, raised) ? row - 0.5 : row;

/**
 * How big a map's grid is, from its hexes: the column count and the latitude
 * of its lowest hex. A map file's hexes *are* its grid (map-import refuses a
 * hex it doesn't list), so nothing else needs declaring (#219).
 */
export const gridExtent = (hexes, raised = SURFACE_RAISED) => {
  let columns = 0;
  let maxLat = 0;
  for (const hex of hexes) {
    const col = hex.x / 100;
    columns = Math.max(columns, col + 1);
    maxLat = Math.max(maxLat, latOf(col, hex.y, raised));
  }
  return { columns, maxLat };
};

/** Pixel centre of a hex, for a hex of circumradius `s`. */
export const centre = (col, row, s, raised = SURFACE_RAISED) => [
  col * 1.5 * s + s,
  (latOf(col, row, raised) + 0.5) * SQRT3 * s,
];

/** The six corners of a flat-top hex, corner i at 60i degrees. */
export const corners = (cx, cy, s) => {
  const p = [];
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 180) * (60 * i);
    p.push([cx + s * Math.cos(a), cy + s * Math.sin(a)]);
  }
  return p;
};

/**
 * Hex reference as written in conversation and correction files: column
 * followed by a two-digit row. Column 8 row 68 is "868"; column 3 row 4 is
 * "304", never "34".
 */
export const refOf = (col, row) => `${col}${String(row).padStart(2, "0")}`;

/**
 * The six neighbours, in the same order as `corners` yields edges — edge i
 * joins corner i to corner i+1, so the faces run SE, S, SW, NW, N, NE.
 *
 * Used for drawing region boundaries, where an edge must be matched to the
 * neighbour across it. The *set* is the same as the adjacency rule in
 * data/maps/README.md; only the order is fixed to the edge order here.
 */
export const edgeNeighbours = (col, row, raised = SURFACE_RAISED) =>
  !isRaised(col, raised)
    ? [
        [col + 1, row + 1], // SE
        [col, row + 1], // S
        [col - 1, row + 1], // SW
        [col - 1, row], // NW
        [col, row - 1], // N
        [col + 1, row], // NE
      ]
    : [
        [col + 1, row], // SE
        [col, row + 1], // S
        [col - 1, row], // SW
        [col - 1, row - 1], // NW
        [col, row - 1], // N
        [col + 1, row - 1], // NE
      ];

/**
 * The adjacency rule exactly as data/maps/README.md states it, order
 * unspecified. Kept separate from `edgeNeighbours` so the test suite can
 * assert the two agree as sets.
 */
export const neighbours = (col, row, raised = SURFACE_RAISED) =>
  !isRaised(col, raised)
    ? [[col, row - 1], [col, row + 1], [col - 1, row], [col - 1, row + 1], [col + 1, row], [col + 1, row + 1]]
    : [[col, row - 1], [col, row + 1], [col - 1, row - 1], [col - 1, row], [col + 1, row - 1], [col + 1, row]];

/** Is a point, given relative to a flat-top hex's centre, inside it? */
export const inHex = (dx, dy, s) => {
  const x = Math.abs(dx);
  const y = Math.abs(dy);
  if (x > s || y > (SQRT3 / 2) * s) return false;
  if (x <= s / 2) return true;
  return SQRT3 * (s - x) >= y - 1e-9;
};
