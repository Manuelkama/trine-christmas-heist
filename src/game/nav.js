// Guard navigation. Guards/NPCs used to steer straight at their target, so
// any building, hedge or parked car on the line stopped them for good (the
// Furth Center guard travelled 0 m in a 120 s audit sim). This builds a
// coarse walkability grid from the same colliders the player bumps into and
// runs A* over it; Game.js steerActor() follows the resulting waypoints for
// patrol, chase, search, return and NPC movement, with straight steering
// only when the grid says the direct line is clear.

const CELL = 2.5;
const MIN_X = -632;
const MIN_Z = -528;
const COLS = Math.ceil((632 - MIN_X) / CELL);
const ROWS = Math.ceil((528 - MIN_Z) / CELL);

function pointInPoly(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const [xi, zi] = poly[i];
    const [xj, zj] = poly[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

// Distance from a point to the nearest polygon edge.
function edgeDistance(x, z, poly) {
  let best = Infinity;
  for (let i = 0; i < poly.length; i += 1) {
    const [ax, az] = poly[i];
    const [bx, bz] = poly[(i + 1) % poly.length];
    const dx = bx - ax;
    const dz = bz - az;
    const len2 = dx * dx + dz * dz || 1;
    let t = ((x - ax) * dx + (z - az) * dz) / len2;
    t = Math.max(0, Math.min(1, t));
    const d = Math.hypot(x - (ax + t * dx), z - (az + t * dz));
    if (d < best) best = d;
  }
  return best;
}

export function buildNavGrid(collisions, propColliders) {
  const blocked = new Uint8Array(COLS * ROWS);
  const cellCentre = (cx, cz) => [MIN_X + (cx + 0.5) * CELL, MIN_Z + (cz + 0.5) * CELL];
  const cellRange = (min, max, limit, origin) => [
    Math.max(0, Math.floor((min - origin) / CELL)),
    Math.min(limit - 1, Math.floor((max - origin) / CELL)),
  ];
  // Buildings: block every cell whose centre is inside the footprint or
  // within guard radius + margin (0.85 m) of its edge, so smoothed paths
  // keep a walkable clearance from walls instead of scraping them.
  for (const building of collisions) {
    const poly = building.poly;
    const xs = poly.map((p) => p[0]);
    const zs = poly.map((p) => p[1]);
    const [cx0, cx1] = cellRange(Math.min(...xs) - CELL, Math.max(...xs) + CELL, COLS, MIN_X);
    const [cz0, cz1] = cellRange(Math.min(...zs) - CELL, Math.max(...zs) + CELL, ROWS, MIN_Z);
    for (let cz = cz0; cz <= cz1; cz += 1) {
      for (let cx = cx0; cx <= cx1; cx += 1) {
        if (blocked[cz * COLS + cx]) continue;
        const [x, z] = cellCentre(cx, cz);
        if (pointInPoly(x, z, poly) || edgeDistance(x, z, poly) < 0.85) {
          blocked[cz * COLS + cx] = 1;
        }
      }
    }
  }
  // Every prop collider the movement collision uses, not just the big ones:
  // the old r >= 1.2 filter left trees (0.6), hedges (0.85), lamps (0.38)
  // and signs (0.32) out of the grid, so "clear" paths ran straight through
  // them and guards wedged on the first hedge. A cell is blocked when its
  // centre is within prop radius + guard radius (0.45 m) of the prop.
  for (const prop of propColliders) {
    const reach = prop.r + 0.45;
    const [cx0, cx1] = cellRange(prop.x - reach, prop.x + reach, COLS, MIN_X);
    const [cz0, cz1] = cellRange(prop.z - reach, prop.z + reach, ROWS, MIN_Z);
    for (let cz = cz0; cz <= cz1; cz += 1) {
      for (let cx = cx0; cx <= cx1; cx += 1) {
        const [x, z] = cellCentre(cx, cz);
        if (Math.hypot(x - prop.x, z - prop.z) <= reach) blocked[cz * COLS + cx] = 1;
      }
    }
  }
  return { blocked, cols: COLS, rows: ROWS, cell: CELL, minX: MIN_X, minZ: MIN_Z };
}

function cellOf(grid, x, z) {
  return [
    Math.max(0, Math.min(grid.cols - 1, Math.floor((x - grid.minX) / grid.cell))),
    Math.max(0, Math.min(grid.rows - 1, Math.floor((z - grid.minZ) / grid.cell))),
  ];
}

function nearestFree(grid, cx, cz) {
  if (!grid.blocked[cz * grid.cols + cx]) return [cx, cz];
  // Wide ring search: a goal can sit in a cell sealed by car colliders in a
  // parking row (the old tree2 spawn), so snapping to the nearest free cell
  // may need to look ~50 m out before giving up.
  for (let ring = 1; ring <= 20; ring += 1) {
    for (let dx = -ring; dx <= ring; dx += 1) {
      for (let dz = -ring; dz <= ring; dz += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue;
        const x = cx + dx;
        const z = cz + dz;
        if (x < 0 || z < 0 || x >= grid.cols || z >= grid.rows) continue;
        if (!grid.blocked[z * grid.cols + x]) return [x, z];
      }
    }
  }
  return null;
}

export function navLineClear(grid, ax, az, bx, bz) {
  const dist = Math.hypot(bx - ax, bz - az);
  const steps = Math.max(1, Math.ceil(dist / (grid.cell / 2)));
  for (let i = 1; i < steps; i += 1) {
    const t = i / steps;
    const [cx, cz] = cellOf(grid, ax + (bx - ax) * t, az + (bz - az) * t);
    if (grid.blocked[cz * grid.cols + cx]) return false;
  }
  return true;
}

// A* over the grid. Returns smoothed world-space waypoints (not including the
// start), or null when no route exists.
export function findPath(grid, startX, startZ, goalX, goalZ) {
  const start = nearestFree(grid, ...cellOf(grid, startX, startZ));
  const goal = nearestFree(grid, ...cellOf(grid, goalX, goalZ));
  if (!start || !goal) return null;
  const { cols, rows, blocked } = grid;
  const startIdx = start[1] * cols + start[0];
  const goalIdx = goal[1] * cols + goal[0];
  if (startIdx === goalIdx) return [{ x: goalX, z: goalZ }];

  const gScore = new Float32Array(cols * rows).fill(Infinity);
  const cameFrom = new Int32Array(cols * rows).fill(-1);
  const closed = new Uint8Array(cols * rows);
  // Binary heap of [fScore, idx] packed into parallel arrays.
  const heapF = [];
  const heapI = [];
  const push = (f, idx) => {
    heapF.push(f); heapI.push(idx);
    let i = heapF.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (heapF[parent] <= heapF[i]) break;
      [heapF[parent], heapF[i]] = [heapF[i], heapF[parent]];
      [heapI[parent], heapI[i]] = [heapI[i], heapI[parent]];
      i = parent;
    }
  };
  const pop = () => {
    const top = heapI[0];
    const lastF = heapF.pop();
    const lastI = heapI.pop();
    if (heapF.length) {
      heapF[0] = lastF; heapI[0] = lastI;
      let i = 0;
      for (;;) {
        const left = i * 2 + 1;
        const right = left + 1;
        let smallest = i;
        if (left < heapF.length && heapF[left] < heapF[smallest]) smallest = left;
        if (right < heapF.length && heapF[right] < heapF[smallest]) smallest = right;
        if (smallest === i) break;
        [heapF[smallest], heapF[i]] = [heapF[i], heapF[smallest]];
        [heapI[smallest], heapI[i]] = [heapI[i], heapI[smallest]];
        i = smallest;
      }
    }
    return top;
  };
  const heuristic = (idx) => {
    const dx = (idx % cols) - goal[0];
    const dz = Math.floor(idx / cols) - goal[1];
    return Math.hypot(dx, dz);
  };

  gScore[startIdx] = 0;
  push(heuristic(startIdx), startIdx);
  const DIRS = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
    [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
  let found = false;
  let expansions = 0;
  while (heapF.length) {
    // Cap the search so an unreachable target can never stall a frame, but
    // high enough for cross-campus routes: the old 30k cap made
    // spawn -> shrine1 (~730 m) return null. Game.js also budgets path
    // computations to at most two per frame.
    if (++expansions > 180000) return null;
    const current = pop();
    if (closed[current]) continue;
    closed[current] = 1;
    if (current === goalIdx) { found = true; break; }
    const cx = current % cols;
    const cz = Math.floor(current / cols);
    for (const [dx, dz, cost] of DIRS) {
      const nx = cx + dx;
      const nz = cz + dz;
      if (nx < 0 || nz < 0 || nx >= cols || nz >= rows) continue;
      const nIdx = nz * cols + nx;
      if (blocked[nIdx] || closed[nIdx]) continue;
      // No cutting corners through a blocked orthogonal neighbour.
      if (dx && dz && (blocked[cz * cols + nx] || blocked[nz * cols + cx])) continue;
      const tentative = gScore[current] + cost;
      if (tentative < gScore[nIdx]) {
        gScore[nIdx] = tentative;
        cameFrom[nIdx] = current;
        push(tentative + heuristic(nIdx), nIdx);
      }
    }
  }
  if (!found) return null;

  const cells = [];
  for (let idx = goalIdx; idx !== -1; idx = cameFrom[idx]) cells.push(idx);
  cells.reverse();
  let points = cells.map((idx) => ({
    x: grid.minX + ((idx % cols) + 0.5) * grid.cell,
    z: grid.minZ + (Math.floor(idx / cols) + 0.5) * grid.cell,
  }));
  points.push({ x: goalX, z: goalZ });
  // Smooth: drop waypoints we can walk straight past.
  const smoothed = [];
  let anchor = { x: startX, z: startZ };
  for (let i = 0; i < points.length; i += 1) {
    const next = points[i + 1];
    if (!next || !navLineClear(grid, anchor.x, anchor.z, next.x, next.z)) {
      smoothed.push(points[i]);
      anchor = points[i];
    }
  }
  return smoothed;
}
