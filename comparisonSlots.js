// Find background branches between selected arms, including selections below a
// common fork. Only the actual selected silhouettes contribute slot walls.
export function comparisonSlots(index, policy, rootIds, includeAdjacent = false) {
  const byFork = new Map();
  for (const root of rootIds) {
    for (let arm = root, fork = index.parent.get(arm); fork != null; arm = fork, fork = index.parent.get(arm)) {
      if (!byFork.has(fork)) byFork.set(fork, new Map());
      const arms = byFork.get(fork);
      if (!arms.has(arm)) arms.set(arm, []);
      arms.get(arm).push(root);
    }
  }
  const slots = [];
  for (const [fork, arms] of byFork) {
    if (arms.size < 2) continue;
    let left = null, middle = [];
    for (const arm of policy.order.get(fork)) {
      if (arms.has(arm)) {
        if (left) {
          for (const root of middle) {
            if (index.nodeMap.get(root).children.length) slots.push({ root, left, right: arms.get(arm) });
          }
          if (includeAdjacent && !middle.length) slots.push({ root: null, left, right: arms.get(arm) });
        }
        left = arms.get(arm);
        middle = [];
      } else if (left) {
        middle.push(arm);
      }
    }
  }
  return slots;
}

export function comparisonWalls(index, positions, slot, minGap) {
  const walls = new Map();
  for (const side of ["left", "right"]) {
    for (const root of slot[side]) {
      for (const id of index.subtreeNodes.get(root)) {
        const {depth, width} = index.nodeMap.get(id);
        const x = positions.get(id).x;
        if (!walls.has(depth)) walls.set(depth, {});
        const row = walls.get(depth);
        // Reserve an extra node diameter next to the selection for visual separation.
        const margin = width + minGap;
        if (side === "left") row.left = Math.max(row.left ?? -Infinity, x + width / 2 + margin);
        else row.right = Math.min(row.right ?? Infinity, x - width / 2 - margin);
      }
    }
  }
  return walls;
}


// Squared penetration of the background silhouette into the selected glyph
// clearances. Walls move with the candidate drawing, not with last frame.
export function slotIntrusion(index, points, slot, minGap) {
  const walls = comparisonWalls(index, points, slot, minGap);
  if (slot.root === null) {
    let intrusion = 0;
    for (const { left, right } of walls.values()) {
      if (left !== undefined && right !== undefined) intrusion += Math.max(0, left - right) ** 2;
    }
    return intrusion;
  }
  const rows = new Map();
  for (const id of index.subtreeNodes.get(slot.root)) {
    const {depth, width} = index.nodeMap.get(id);
    const wall = walls.get(depth);
    if (!wall) continue;
    const row = rows.get(depth) || { left: 0, right: 0 };
    const x = points.get(id).x;
    row.left = Math.max(row.left, (wall.left ?? -Infinity) - x + width / 2);
    row.right = Math.max(row.right, x + width / 2 - (wall.right ?? Infinity));
    rows.set(depth, row);
  }
  return [...rows.values()].reduce((sum, row) => sum + row.left ** 2 + row.right ** 2, 0);
}
