import { profile, outline, band } from "./subtreeScale.js?v=sketch-1";
import { pathRouteMembership } from "./pathAnalysis.js?v=comparison-rules-3";

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// Use the visible projection, including focus, packing and zoom. Exclude the
// incoming edge: a subtree starts at its root, not at its parent's position.
export function selectionGeometry(index, nodes, camera) {
  const points = new Map(nodes.map(n => [n.id, {
    id: n.id, x: camera.tx + n.x * camera.scale, y: camera.ty + n.y * camera.scale,
    r: Math.max(4, (n.viewScale ?? 1) * n.radius * camera.scale) + 3
  }]));
  const cache = new Map();
  function contour(root) {
    if (!cache.has(root)) {
      const nodes = index.subtreeNodes.get(root).map(id => points.get(id));
      const edges = nodes.slice(1).map(p => [points.get(index.parent.get(p.id)), p]);
      const rows = profile({ root: { x: 0, y: 0 }, nodes, edges }, 1);
      cache.set(root, { rows, path: outline(rows) });
    }
    return cache.get(root);
  }
  return { index, points, contour };
}

// Even-odd fill supports concave lassos and multiple intervals per scan line.
function scan(points, y) {
  const xs = [];
  let a = points.at(-1);
  for (const b of points) {
    if ((a.y > y) !== (b.y > y)) xs.push(a.x + (b.x-a.x) * (y-a.y) / (b.y-a.y));
    a = b;
  }
  return xs.sort((a,b) => a-b);
}

function lasso(points, { index, contour, points: nodes }) {
  const hits = new Set();
  for (const p of nodes.values()) {
    if (scan(points, p.y).filter(x => x < p.x).length % 2) hits.add(p.id);
  }
  if (!hits.size) return null;
  const rows = new Map();
  let area = 0;
  const ys = points.map(p => p.y);
  for (let k = Math.floor(Math.min(...ys)/band); k <= Math.floor(Math.max(...ys)/band); k++) {
    const xs = scan(points, (k+.5)*band);
    rows.set(k,xs);
    for (let i=0; i<xs.length; i+=2) area += xs[i+1]-xs[i];
  }
  if (!area) return null;

  const covered = new Map();
  for (let i=index.preorder.length-1; i>=0; i--) {
    const id = index.preorder[i];
    covered.set(id, Number(hits.has(id)) +
      index.nodeMap.get(id).children.reduce((s,c) => s+covered.get(c), 0));
  }
  const candidates = [];
  for (const id of index.preorder) {
    const count = covered.get(id);
    if (!count) continue;
    const coverage = count / index.subtreeNodes.get(id).length;
    if (coverage < .45 || (!hits.has(id) && count < 2)) continue;
    let intersection = 0, size = 0;
    for (const [k,[l,r]] of contour(id).rows) {
      size += r-l;
      const xs = rows.get(k) ?? [];
      for (let i=0; i<xs.length; i+=2) intersection += Math.max(0, Math.min(r,xs[i+1])-Math.max(l,xs[i]));
    }
    const iou = intersection / (size + area - intersection);
    const purity = count / hits.size;
    const score = .25*iou + .28*coverage + .37*purity + .1*Number(hits.has(id));
    candidates.push({ id, score, coverage, purity });
  }
  candidates.sort((a,b) => b.score-a.score);
  const best = candidates[0];
  if (!best) return null;
  // Prefer separate branches when the common parent was deliberately left out.
  // A stray leaf beside a nearly complete larger subtree should not add a root.
  const roots = [];
  const collect = id => {
    if (!covered.get(id)) return;
    if (hits.has(id) && covered.get(id) / index.subtreeNodes.get(id).length >= .55) roots.push(id);
    else index.nodeMap.get(id).children.forEach(collect);
  };
  collect(index.rootId);
  const dominant = hits.has(best.id) && best.purity >= .8 && best.coverage >= .6;
  if (dominant || roots.length < 2) {
    if (best.score < .48) return null;
    return { roots: [best.id] };
  }
  return { roots };
}

export function recognizeStroke(points, geometry) {
  if (points.length < 2) return null;
  const first = points[0], last = points.at(-1);
  let length = 0, twiceArea = 0;
  points.forEach((p,i) => {
    const q = points[(i+1)%points.length];
    if (i) length += distance(points[i-1], p);
    twiceArea += p.x*q.y - p.y*q.x;
  });
  if (length < 6) return null;
  if (points.length >= 3 && distance(first,last) <= Math.min(55, length*.19)
      && Math.abs(twiceArea) > Math.max(80,length*length*.012)) {
    return lasso(points, geometry);
  }
  function snap(p) {
    let nearest, min = Infinity;
    for (const node of geometry.points.values()) {
      const d = distance(p,node);
      if (d < min && d <= Math.max(22,node.r+10)) { min = d; nearest = node.id; }
    }
    return nearest;
  }
  const a = snap(first), b = snap(last);
  return a && b && a !== b ? { paths: [[a,b]] } : null;
}

export function intentFor(index, stroke, previous) {
  if (stroke.paths) {
    const paths = [...(previous?.paths ?? []), ...stroke.paths];
    const { nodePaths } = pathRouteMembership(index, paths);
    if (paths.length > 1 && paths.slice(0,-1).some(([a,b]) => a === paths.at(-1)[0] && b === paths.at(-1)[1]))
      return { error: "这条路径已选中，请画另一条路径。" };
    const shared = [...nodePaths.values()].some(ids => ids.length > 1);
    return { mode: paths.length === 1 ? "trace" : shared ? "pathRelation" : "pathPattern", paths };
  }
  const group = stroke.roots;
  const parentId = index.parent.get(group[0]);
  if (group.length >= 3 && group.every(id => index.parent.get(id) === parentId)) {
    return { mode: "patternOutlier", roots: group, patternOptions: { parentId, memberIds: group, threshold: .8 } };
  }
  const prior = previous?.mode === "patternOutlier" ? [] : previous?.roots ?? [];
  const roots = [...new Set([...prior, ...group])];
  if (roots.length > 4) return { error: "最多对齐 4 棵子树。点「新一组」可重新圈选。" };
  if (roots.length === prior.length) return { error: "已圈选这棵子树，请圈另一棵或点「新一组」。" };
  if (roots.length === 1) return { mode: "patternSearch", roots,
    patternOptions: { referenceId: roots[0], kind: "similar", threshold: .8 } };
  return { mode: "compare", roots };
}
