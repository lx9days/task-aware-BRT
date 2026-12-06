import { pointSegmentDistance } from "./edgeGeometry.js";

// These factors are display settings. Positions used by the BRT solver never change.
const maxFocusScale = 1.65;
const minBackgroundScale = 0.70;

function measureAxis(nodes, focusNodes, focusEdges, axis) {
  // Integrate the union of focused intervals, then sample it at every node.
  // An interval connects two foci only when they share a focused tree edge.
  const events = new Map(nodes.map(node => [node[axis], 0]));
  let min = Infinity, max = -Infinity;
  for (const coordinate of events.keys()) {
    min = Math.min(min, coordinate);
    max = Math.max(max, coordinate);
  }
  function include(left, right) {
    const start = Math.max(left, min), end = Math.min(right, max);
    if (start >= end) return;
    events.set(start, (events.get(start) || 0) + 1);
    events.set(end, (events.get(end) || 0) - 1);
  }
  for (const node of focusNodes) {
    const halo = Math.max(36, (node.radius ?? 18) * 2);
    include(node[axis] - halo, node[axis] + halo);
  }
  for (const { source, target } of focusEdges) {
    include(Math.min(source[axis], target[axis]), Math.max(source[axis], target[axis]));
  }

  const coveredAt = new Map();
  let previous = min, coverage = 0, active = 0;
  for (const coordinate of [...events.keys()].sort((a, b) => a - b)) {
    if (active > 0) coverage += coordinate - previous;
    coveredAt.set(coordinate, coverage);
    active += events.get(coordinate);
    previous = coordinate;
  }
  const span = max - min;
  const remaining = Math.max(0, span - coverage);
  // Allow a little expansion into the existing fit-to-tree padding, including
  // layouts in which every branch is selected and there is nothing to compress.
  const extra = Math.min(120, span * 0.25);
  const capacity = coverage ? 1 + ((1 - minBackgroundScale) * remaining + extra) / coverage : maxFocusScale;
  return { min, span, coverage, remaining, coveredAt, capacity };
}

function coordinateMap(axis, focusScale) {
  const growth = (focusScale - 1) * axis.coverage;
  const backgroundScale = axis.remaining
    ? Math.max(minBackgroundScale, 1 - growth / axis.remaining)
    : 1;
  const newSpan = axis.coverage * focusScale + axis.remaining * backgroundScale;
  const offset = axis.min + (axis.span - newSpan) / 2;
  return coordinate => {
    const covered = axis.coveredAt.get(coordinate);
    return offset + covered * focusScale + (coordinate - axis.min - covered) * backgroundScale;
  };
}

// The lens can enlarge a selected glyph near an unrelated shallow edge.
// Only rows inside an edge's vertical range can contain an obstruction.
function fitZoomToEdges(nodes, links, proposed) {
  if (!links.length) return proposed;
  const rows = new Map();
  for (const n of nodes) {
    if (!rows.has(n.y)) rows.set(n.y, []);
    rows.get(n.y).push(n);
  }
  const bands = [...rows.values()].map(row => ({
    row, reach: Math.max(...row.map(n => ((n.radius ?? 18) + 2) * Math.max(1, proposed.get(n.id).scale)))
  }));
  function fits(view) {
    for (const { source, target } of links) {
      const a = view.get(source.id), b = view.get(target.id);
      const top = Math.min(a.y, b.y), bottom = Math.max(a.y, b.y);
      const left = Math.min(a.x, b.x), right = Math.max(a.x, b.x);
      for (const {row, reach} of bands) {
        const y = view.get(row[0].id).y;
        if (y + reach < top || y - reach > bottom) continue;
        for (const n of row) {
          if (n.id === source.id || n.id === target.id) continue;
          const q = view.get(n.id);
          const radius = (n.radius ?? 18) + 2;
          const r = radius * q.scale;
          if (q.x + r < left || q.x - r > right || y + r < top || y - r > bottom) continue;
          const distance = pointSegmentDistance(q, a, b) / q.scale;
          if (distance + 1e-6 < radius && distance + 1e-6 < pointSegmentDistance(n, source, target)) return false;
        }
      }
    }
    return true;
  }
  if (fits(proposed)) return proposed;

  // Reduce all lens offsets by the same fraction. This retains a common
  // magnification for the foci and preserves the requested opacity.
  function blend(fraction) {
    return new Map(nodes.map(n => {
      const p = proposed.get(n.id);
      return [n.id, {x: n.x + fraction * (p.x - n.x), y: n.y + fraction * (p.y - n.y),
        scale: 1 + fraction * (p.scale - 1), opacity: p.opacity}];
    }));
  }
  let lo = 0, hi = 1, best = blend(0);
  for (let i = 0; i < 8; i++) {
    const mid = (lo + hi) / 2, trial = blend(mid);
    if (fits(trial)) {
      lo = mid;
      best = trial;
    } else hi = mid;
  }
  return best;
}

// Nearby siblings stay more legible than distant branches. Distances depend
// only on topology, so the view can reuse them throughout an animation.
export function backgroundDistances(links, focus) {
  const neighbors = new Map();
  for (const {source, target} of links) {
    if (!neighbors.has(source.id)) neighbors.set(source.id, []);
    if (!neighbors.has(target.id)) neighbors.set(target.id, []);
    neighbors.get(source.id).push(target.id);
    neighbors.get(target.id).push(source.id);
  }
  const queue = [...focus], distances = new Map(queue.map(id => [id, 0]));
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i], depth = distances.get(id);
    if (depth >= 5) continue;
    for (const adjacent of neighbors.get(id) ?? []) {
      if (distances.has(adjacent)) continue;
      distances.set(adjacent, depth + 1);
      queue.push(adjacent);
    }
  }
  return distances;
}

export function buildFocusProjection(layout, focusIds, contextIds, { zoom = false, dim = false } = {}, distances) {
  const { nodes, links = [] } = layout;
  const focus = focusIds instanceof Set ? focusIds : new Set(focusIds);
  const context = contextIds instanceof Set ? contextIds : new Set(contextIds);
  const focusNodes = nodes.filter(node => focus.has(node.id));
  const active = focusNodes.length > 0;
  if (dim && active) distances ??= backgroundDistances(links, focus);
  let mapX = x => x, mapY = y => y;
  let focusScale = 1;
  if (zoom && active) {
    const focusEdges = links.filter(edge => focus.has(edge.source.id) && focus.has(edge.target.id));
    const x = measureAxis(nodes, focusNodes, focusEdges, "x");
    const y = measureAxis(nodes, focusNodes, focusEdges, "y");
    // One gain for both axes and all foci keeps angles and corresponding
    // internal edges comparable between two or more selected subtrees.
    focusScale = Math.min(maxFocusScale, x.capacity, y.capacity);
    mapX = coordinateMap(x, focusScale);
    mapY = coordinateMap(y, focusScale);
  }
  const result = new Map();
  for (const node of nodes) {
    let scale = 1, opacity = 1;
    if (active && focus.has(node.id)) {
      scale = focusScale;
    } else if (active) {
      const connector = context.has(node.id);
      if (zoom) scale = connector ? 0.88 : minBackgroundScale;
      if (dim) {
        const distance = distances.get(node.id) ?? 6;
        opacity = connector ? 0.70 : 0.24 + 0.30 * Math.exp(-(distance - 1) / 1.6);
      }
    }
    result.set(node.id, { x: mapX(node.x), y: mapY(node.y), scale, opacity });
  }
  return zoom && active ? fitZoomToEdges(nodes, links, result) : result;
}
