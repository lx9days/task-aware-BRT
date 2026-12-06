// Find background branches between selected arms, including selections below a
// common fork. Only the actual selected silhouettes contribute slot walls.
export function comparisonSlots(index, policy, rootIds) {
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
          for (const root of middle) slots.push({ root, left, right: arms.get(arm) });
        }
        left = arms.get(arm);
        middle = [];
      } else if (left && index.nodeMap.get(arm).children.length) {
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
