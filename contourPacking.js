// Bounds are absolute x coordinates for the OUTSIDE of each level's glyphs.
// An absent wall leaves that side open. Subtree roots retain their positions.
function outline(index, points, ids) {
  const rows = new Map();
  for (const id of ids) {
    const { depth, width } = index.nodeMap.get(id);
    const x = points.get(id).x;
    const left = x - width / 2, right = x + width / 2;
    const row = rows.get(depth);
    if (row) {
      row.left = Math.min(left, row.left);
      row.right = Math.max(right, row.right);
    } else {
      rows.set(depth, { left, right });
    }
  }
  return rows;
}

function overflow(rows, walls) {
  let loss = 0;
  for (const [depth, row] of rows) {
    const wall = walls.get(depth);
    if (!wall) continue;
    const left = Math.max(0, (wall.left ?? -Infinity) - row.left);
    const right = Math.max(0, row.right - (wall.right ?? Infinity));
    loss += left * left + right * right;
  }
  return loss;
}

// Changing the anchor translates all child contours by the same distance.
// Find the best such shift inside the permitted span, using the convex sum
// of squared penetrations of the two walls across all occupied levels.
function bestAnchor(rows, walls, alpha, span) {
  let lo = -(1 - alpha) * span, hi = alpha * span;
  let slopeAtZero = 0;
  const terms = [];
  for (const [depth, row] of rows) {
    const wall = walls.get(depth);
    if (!wall) continue;
    const l = (wall.left ?? -Infinity) - row.left;
    const r = (wall.right ?? Infinity) - row.right;
    slopeAtZero += Math.min(0, -l) + Math.max(0, -r);
    terms.push([l, r]);
  }
  if (!slopeAtZero || span < 1e-6) return alpha;
  // Bias toward the smallest change if the feasible interval is wide.
  if (slopeAtZero < 0) lo = 0;
  else hi = 0;
  for (let iteration = 0; iteration < 22; iteration++) {
    const shift = (lo + hi) / 2;
    let slope = 0;
    for (const [l, r] of terms) slope += Math.min(0, shift - l) + Math.max(0, shift - r);
    if (slope < 0 || (slope === 0 && slopeAtZero > 0)) lo = shift;
    else hi = shift;
  }
  return Math.min(1, Math.max(0, alpha - (lo + hi) / (2 * span)));
}

function childOrders(index, order, parent, points, walls) {
  const alternatives = [order];
  if (parent.orderPolicy === "fixed") return alternatives;
  // Compare the shape of each child at the depths where its siblings must fit.
  // For a tight right wall, a wide/deep contour belongs farther left.
  const weights = order.map(id => {
    const rows = outline(index, points, index.subtreeNodes.get(id));
    let pressure = 0;
    for (const [depth, row] of rows) {
      const wall = walls.get(depth);
      if (!wall) continue;
      const pivot = points.get(parent.id).x;
      const width = row.right - row.left;
      const right = Number.isFinite(wall.right) ? 1 / Math.max(parent.width, wall.right - pivot) : 0;
      const left = Number.isFinite(wall.left) ? 1 / Math.max(parent.width, pivot - wall.left) : 0;
      pressure += width * (right - left);
    }
    return [id, pressure];
  });
  const ranked = weights.sort((a, b) => b[1] - a[1]).map(entry => entry[0]);
  if (ranked.some((id, i) => id !== order[i])) alternatives.push(ranked);
  // A mirror can fit a two-sided asymmetric recess even when total widths tie.
  if (order.some(id => index.nodeMap.get(id).children.length)) alternatives.push([...order].reverse());
  return alternatives.filter((candidate, i) => {
    if (alternatives.slice(0, i).some(other => candidate.every((id, k) => id === other[k]))) return false;
    return (parent.precedence || []).every(([a, b]) => candidate.indexOf(a) < candidate.indexOf(b));
  });
}

// realize(changes) applies the host layout's native reorder/anchor/gap actions
// against the input snapshot. Keep those policies together with the coordinates,
// so a subsequent task sees the same order that the canvas shows.
export function fitContourToSlot({ index, positions, policy, rootId, walls, realize, editableParents,
  maxTrials = 72, canContinue = () => true, accept }) {
  const ids = index.subtreeNodes.get(rootId);
  let trials = 0;
  const withinBudget = () => trials < maxTrials && canContinue();
  if (!ids?.length || !walls.size || !withinBudget()) return null;
  const costBefore = overflow(outline(index, positions, ids), walls);
  if (costBefore < 1e-6) return null;

  let best = { changes: [], positions, costBefore, costAfter: costBefore, movement: 0 };
  const descendants = ids.filter(id => index.nodeMap.get(id).children.length > 1 &&
    (!editableParents || editableParents.has(id)));
  // Give the most obstructing branch first access to the bounded search.
  const pressures = [];
  for (const id of descendants) {
    if (!withinBudget()) break;
    const cost = overflow(outline(index, positions, index.subtreeNodes.get(id).slice(1)), walls);
    if (cost > 0) pressures.push([id, cost]);
  }
  const parents = pressures.sort((a, b) => b[1] - a[1]).slice(0, 8);

  for (const [parentId] of parents) {
    if (!withinBudget()) break;
    const base = best;
    const parent = index.nodeMap.get(parentId);
    const order = policy.order.get(parentId) || parent.children;
    const alpha = policy.anchor.get(parentId) ?? 0.5;
    const childIds = index.subtreeNodes.get(parentId).slice(1);
    function tryChanges(changes) {
      if (!changes.length) return base.positions;
      if (!withinBudget()) return null;
      trials++;
      const combined = [...base.changes, ...changes];
      const points = realize(combined);
      const cost = overflow(outline(index, points, ids), walls);
      if (cost > best.costAfter + 1e-6 || cost >= costBefore - 1e-6) return points;
      let movement = 0;
      for (const id of ids) movement += Math.abs(points.get(id).x - positions.get(id).x);
      if (cost < best.costAfter - 1e-6 || movement < best.movement) {
        if (!accept || accept(points, combined)) {
          best = { changes: combined, positions: points, costBefore, costAfter: cost, movement };
        }
      }
      return points;
    }

    for (const nextOrder of childOrders(index, order, parent, base.positions, walls)) {
      const reordered = nextOrder === order ? [] : [{ type: "reorder", parentId, order: nextOrder }];
      const tighter = [];
      for (let i = 1; i < nextOrder.length; i++) {
        const leftId = nextOrder[i - 1], rightId = nextOrder[i];
        if ((policy.gapExtra.get(leftId + "__" + rightId) || 0) > 1e-6) {
          tighter.push({ type: "gap", parentId, leftId, rightId, gapExtra: 0 });
        }
      }
      for (const changes of tighter.length ? [reordered, reordered.concat(tighter)] : [reordered]) {
        const points = tryChanges(changes);
        if (!points || !withinBudget()) break;
        const span = points.get(nextOrder.at(-1)).x - points.get(nextOrder[0]).x;
        const preferred = bestAnchor(outline(index, points, childIds), walls, alpha, span);
        if (Math.abs(preferred - alpha) > 1e-6) {
          tryChanges([...changes, { type: "anchor", parentId, alpha: preferred }]);
        }
      }
    }
    if (best.costAfter < 1e-6) break;
  }
  return best.changes.length ? best : null;
}
