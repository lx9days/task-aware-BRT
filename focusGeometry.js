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
  return result;
}
