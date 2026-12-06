import { attachmentSlot, shiftInsideSlot } from "./pathSideSlots.js";

// A fork owns only the arms which may participate in this comparison. Descendants
// of each arm retain their drawing while the roots and the intervening background
// are placed together. All horizontal lengths here are in layout coordinates.
export function comparisonForks(index, roots, pivot) {
  const byParent = new Map();
  for (const root of roots) {
    for (let arm = root; arm !== pivot; arm = index.parent.get(arm)) {
      const parent = index.parent.get(arm);
      if (parent == null) break;
      if (!byParent.has(parent)) byParent.set(parent, new Map());
      const arms = byParent.get(parent);
      if (!arms.has(arm)) arms.set(arm, []);
      arms.get(arm).push(root);
    }
  }
  return [...byParent].filter(([id]) => index.nodeMap.get(id).children.length > 1)
    .sort(([a, aa], [b, bb]) => bb.size - aa.size || index.depth.get(b) - index.depth.get(a));
}

export function rootDistances(positions, roots) {
  const xs = roots.map(id => positions.get(id).x);
  let total = 0;
  for (let i = 1; i < xs.length; i++) {
    for (let j = 0; j < i; j++) total += Math.abs(xs[i] - xs[j]);
  }
  return { span: Math.max(...xs) - Math.min(...xs), mean: 2 * total / (xs.length * (xs.length - 1)) };
}

function contourRows(index, positions, root) {
  const rows = new Map();
  const x0 = positions.get(root).x;
  for (const id of index.subtreeNodes.get(root)) {
    const { depth, width } = index.nodeMap.get(id);
    const x = positions.get(id).x - x0, row = rows.get(depth);
    if (row) {
      row.left = Math.min(row.left, x - width / 2);
      row.right = Math.max(row.right, x + width / 2);
    } else rows.set(depth, { left: x - width / 2, right: x + width / 2 });
  }
  return rows;
}

function ordersForInterval(interval, selected, fixed) {
  const alternatives = [interval];
  if (fixed) return alternatives;
  const focus = interval.filter(id => selected.has(id)), rest = interval.filter(id => !selected.has(id));
  const focusOrders = [focus, [...focus].reverse()];
  if (focus.length > 2) {
    for (let i = 1; i < focus.length; i++) {
      const swapped = [...focus];
      [swapped[i - 1], swapped[i]] = [swapped[i], swapped[i - 1]];
      focusOrders.push(swapped);
    }
  }
  // Alternate arrangements stay bounded (at most four selected roots).
  // Existing sibling order wins equivalent placements by minimum displacement.
  for (const cut of new Set([0, rest.length, Math.floor(rest.length / 2)])) {
    for (const sequence of focusOrders) {
      const order = [...rest.slice(0, cut), ...sequence, ...rest.slice(cut)];
      if (!alternatives.some(other => other.every((id, i) => id === order[i]))) alternatives.push(order);
    }
  }
  return alternatives;
}

// Candidate with every background coordinate pinned, including both parents
// when the selected roots lie on different arms. Hold the parent between its
// outside children; extra room at a selected/selected boundary separates the
// two colored silhouettes, while a background neighbor needs normal clearance.
export function slideSelectedRoots(index, points, policy, roots, inside, minGap) {
  const center = roots.reduce((sum, id) => sum + points.get(id).x, 0) / roots.length;
  const sorted = [...roots].sort((a, b) =>
    Math.abs(points.get(b).x - center) - Math.abs(points.get(a).x - center));
  let current = points;
  for (let pass = 0; pass < 2; pass++) {
    for (const root of sorted) {
      const parent = index.parent.get(root), children = policy.order.get(parent);
      const x = current.get(root).x, parentX = current.get(parent).x;
      let desired = center - x;
      if (root === children[0]) desired = Math.min(desired, parentX - x);
      if (root === children.at(-1)) desired = Math.max(desired, parentX - x);
      if (Math.abs(desired) < 1e-6) continue;
      const slot = attachmentSlot(index, current, root, minGap);
      const radius = index.nodeMap.get(parent).width / 2;
      for (const row of slot.values()) {
        if (inside.has(row.leftId)) row.left += radius;
        if (inside.has(row.rightId)) row.right -= radius;
      }
      const slide = shiftInsideSlot(index, current, root, slot, desired);
      if (slide && Math.sign(slide.shift) === Math.sign(desired) && Math.abs(slide.shift) <= Math.abs(desired) + 1e-6) {
        current = slide.moved;
      }
    }
  }
  return current;
}

// Express all displacement in the same units as inter-root distance. The
// fixed denominator is the size of the selection: distant stationary nodes
// never dilute the price of moving a large background arm through the canvas.
export function placementMotion(points, baseline, inside) {
  let allSquared = 0, outsideSquared = 0;
  for (const [id, point] of points) {
    const dx = point.x - baseline.get(id).x;
    allSquared += dx * dx;
    if (!inside.has(id)) outsideSquared += dx * dx;
  }
  return { rms: Math.sqrt(allSquared / inside.size), outsideRms: Math.sqrt(outsideSquared / inside.size) };
}

// Pack just the contiguous slice from the first to last selected arm. Clamp
// its absolute translation against the untouched siblings at every depth, and
// keep the attachment parent within its outer children's span.
export function* forkPlacements(index, points, policy, parentId, selected, minGap) {
  const children = policy.order.get(parentId);
  const first = children.findIndex(id => selected.has(id));
  const last = children.findLastIndex(id => selected.has(id));
  if (first === last) return;
  const interval = children.slice(first, last + 1), parent = index.nodeMap.get(parentId);
  const contours = new Map(interval.map(id => [id, contourRows(index, points, id)]));
  // A fork can sit beside a cousin's large crown. Record its actual nearest
  // left/right neighbors at each occupied level, including outside this parent.
  const memberIds = new Set(interval.flatMap(root => index.subtreeNodes.get(root)));
  const fixed = new Map();
  for (const id of memberIds) {
    const {depth, width} = index.nodeMap.get(id), x = points.get(id).x;
    const row = fixed.get(depth) || { oldMin: Infinity, oldMax: -Infinity, left: -Infinity, right: Infinity };
    row.oldMin = Math.min(row.oldMin, x - width / 2);
    row.oldMax = Math.max(row.oldMax, x + width / 2);
    fixed.set(depth, row);
  }
  for (const id of index.preorder) {
    if (memberIds.has(id)) continue;
    const {depth, width} = index.nodeMap.get(id), row = fixed.get(depth);
    if (!row) continue;
    const x = points.get(id).x;
    if (x < row.oldMin) row.left = Math.max(row.left, x + width / 2 + minGap);
    if (x > row.oldMax) row.right = Math.min(row.right, x - width / 2 - minGap);
  }
  for (const order of ordersForInterval(interval, selected, parent.orderPolicy === "fixed")) {
    const fullOrder = [...children.slice(0, first), ...order, ...children.slice(last + 1)];
    if (parent.precedence.some(([a, b]) => fullOrder.indexOf(a) >= fullOrder.indexOf(b))) continue;
    const merged = new Map(), offsets = new Map();
    let sum = 0, weight = 0;
    for (const root of order) {
      let offset = 0;
      for (const [d, row] of contours.get(root)) {
        const occupied = merged.get(d);
        if (occupied) {
          // Leave an extra glyph radius between a target and its neighbor, so
          // the compact layout still reads as separate silhouettes.
          const clearance = minGap + (selected.has(root) || occupied.selected ? parent.width / 2 : 0);
          offset = Math.max(offset, occupied.right + clearance - row.left);
        }
      }
      offsets.set(root, offset);
      const mass = index.subtreeNodes.get(root).length;
      sum += mass * (points.get(root).x - offset);
      weight += mass;
      for (const [d, row] of contours.get(root)) {
        const old = merged.get(d);
        merged.set(d, { left: old?.left ?? row.left + offset, right: row.right + offset, selected: selected.has(root) });
      }
    }
    const parentX = points.get(parentId).x;
    let lo = last === children.length - 1 ? parentX - offsets.get(order.at(-1)) : -Infinity;
    let hi = first === 0 ? parentX : Infinity;
    for (const [d, packed] of merged) {
      const wall = fixed.get(d);
      lo = Math.max(lo, wall.left - packed.left);
      hi = Math.min(hi, wall.right - packed.right);
    }
    if (lo > hi + 1e-6) continue;
    const origin = Math.max(lo, Math.min(hi, sum / weight));
    const next = new Map(points);
    for (const root of order) {
      const dx = origin + offsets.get(root) - points.get(root).x;
      for (const id of index.subtreeNodes.get(root)) {
        const {x, y} = points.get(id);
        next.set(id, { x: x + dx, y });
      }
    }
    yield { points: next, order: fullOrder };
  }
}
