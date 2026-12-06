// Pair only exact unordered shapes already matched at the same relative step.
// Repeated patterns at unrelated steps are not interchangeable.
export function sideAttachmentGoals(index, analysis, positions, editable, normalGap) {
  const goals = new Map(), references = new Set();
  function add(root, parent, target, exact) {
    if (!editable.has(parent) || index.parent.get(root) !== parent || goals.get(root)?.exact) return;
    goals.set(root, { root, parent, target, exact });
  }

  for (const step of analysis.steps) {
    for (const family of step.groups) {
      for (const match of family.groups) {
        if (match.similarity < 1 || match.rootA === match.rootB) continue;
        references.add(match.rootA);
        const refParent = index.parent.get(match.rootA), parent = index.parent.get(match.rootB);
        const offset = positions.get(match.rootA).x - positions.get(refParent).x;
        add(match.rootB, parent, offset, true);
      }
    }
  }
  for (const step of analysis.steps) {
    for (const [route, roots] of step.branches.entries()) {
      const parent = step.nodes[route];
      for (const root of roots) {
        if (goals.has(root) || references.has(root)) continue;
        const dx = positions.get(root).x - positions.get(parent).x;
        // Long attachment edges can visually detach a unique pattern from its step.
        // A short, visible stem preserves its side of the route and leaves its shape intact.
        if (Math.abs(dx) > 2 * normalGap) add(root, parent, Math.sign(dx) * normalGap * 1.5, false);
      }
    }
  }
  const error = g => Math.abs(positions.get(g.root).x - positions.get(g.parent).x - g.target);
  return [...goals.values()].filter(g => !references.has(g.root) && error(g) > 1e-6)
    .sort((a, b) => Number(b.exact) - Number(a.exact) || error(b) - error(a));
}

// The two neighbors can be different on each level. Store their inside edges
// including clearance, as the physical slot remains fixed while a flank moves.
export function attachmentSlot(index, positions, root, minGap) {
  const ids = new Set(index.subtreeNodes.get(root));
  const rows = new Map();
  for (const id of ids) {
    const { depth, width } = index.nodeMap.get(id), x = positions.get(id).x;
    const row = rows.get(depth) || { min: Infinity, max: -Infinity, left: -Infinity, right: Infinity };
    row.min = Math.min(row.min, x - width / 2);
    row.max = Math.max(row.max, x + width / 2);
    rows.set(depth, row);
  }
  for (const id of index.preorder) {
    if (ids.has(id)) continue;
    const { depth, width } = index.nodeMap.get(id), x = positions.get(id).x, row = rows.get(depth);
    if (!row) continue;
    if (x < row.min && x + width / 2 + minGap > row.left) { row.left = x + width / 2 + minGap; row.leftId = id; }
    if (x > row.max && x - width / 2 - minGap < row.right) { row.right = x - width / 2 - minGap; row.rightId = id; }
  }
  return rows;
}

export function shiftInsideSlot(index, points, root, slot, desired) {
  let lo = -Infinity, hi = Infinity;
  for (const id of index.subtreeNodes.get(root)) {
    const { depth, width } = index.nodeMap.get(id);
    const row = slot.get(depth), x = points.get(id).x;
    lo = Math.max(lo, row.left - (x - width / 2));
    hi = Math.min(hi, row.right - (x + width / 2));
  }
  if (hi < lo - 1e-6) return null;
  const shift = Math.min(hi, Math.max(lo, desired));
  const moved = new Map(points);
  for (const id of index.subtreeNodes.get(root)) {
    const p = points.get(id);
    moved.set(id, { x: p.x + shift, y: p.y });
  }
  return { moved, shift };
}
