import { getShapeCatalog } from "./patternAnalysis.js?v=f38333b6";
import { maximumWeightAssignment } from "./structureMatching.js";

const shared = "compare-shared";
const different = "compare-different";

function groupBy(ids, getKey) {
  const groups = new Map();
  for (const id of ids) {
    const key = getKey(id);
    if (key == null) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(id);
  }
  return groups;
}

function matchRoles(index, idsA, idsB) {
  const key = id => index.nodeMap.get(id).comparisonKey;
  const left = groupBy(idsA, key);
  const right = groupBy(idsB, key);
  const pairs = new Map();
  for (const [role, list] of left) {
    const other = right.get(role);
    if (list.length === 1 && other?.length === 1) pairs.set(list[0], other[0]);
  }
  return pairs;
}

// Match topology in immutable source order. The reverse query uses the inverse
// of exactly this mapping, including ties among indistinguishable siblings.
function matchShapes(index, rootA, rootB, seedPath) {
  if (!seedPath && index.subtreeRange.get(rootA)[0] > index.subtreeRange.get(rootB)[0]) {
    return new Map([...matchShapes(index, rootB, rootA)].map(([a, b]) => [b, a]));
  }
  const { stats } = getShapeCatalog(index);
  const children = id => index.nodeMap.get(id).children;
  const shape = id => stats.get(id).shape;
  const pairs = new Map(seedPath), used = new Set(pairs.values());
  function bind(a, b) {
    pairs.set(a, b);
    used.add(b);
  }

  function bindExact(a, b) {
    bind(a, b);
    const byShape = groupBy(children(b), shape);
    for (const list of byShape.values()) list.reverse();
    for (const child of children(a)) bindExact(child, byShape.get(shape(child)).pop());
  }
  // First maximize the number of nodes in a common parent-child skeleton
  // whose terminal pairs are leaves in both source trees. On a tie prefer
  // nodes inside complete isomorphic branches. The smaller tree bounds the
  // second count, so one more skeleton node always beats every such bonus.
  const unit = 1 + Math.min(stats.get(rootA).size, stats.get(rootB).size);
  const scores = new Map();
  function childPairs(a, b) {
    const ac = children(a), bc = children(b);
    const weights = ac.map(x => bc.map(y => score(x, y)));
    return maximumWeightAssignment(weights).map(([i, j]) => [ac[i], bc[j]]);
  }
  function score(a, b) {
    const sa = shape(a), sb = shape(b);
    if (sa === sb) return stats.get(a).size * (unit + 1);
    if (!children(a).length || !children(b).length) return 0;
    const key = sa < sb ? sa + "," + sb : sb + "," + sa;
    if (!scores.has(key)) {
      const pairs = childPairs(a, b);
      scores.set(key, pairs.length ? unit + pairs.reduce((total, [x, y]) => total + score(x, y), 0) : 0);
    }
    return scores.get(key);
  }
  function bindSkeleton(a, b) {
    if (shape(a) === shape(b)) return bindExact(a, b);
    if (!children(a).length || !children(b).length) return;
    const matched = childPairs(a, b);
    if (matched.length) {
      bind(a, b);
      for (const [x, y] of matched) bindSkeleton(x, y);
    }
  }
  if (!seedPath) bindSkeleton(rootA, rootB);

  // On both sides keep the remaining intact branches. Larger shapes consume
  // their nested occurrences first. Match repeated copies up to the smaller
  // count. Isolated leaves alone do not identify a detached branch.
  const idsA = index.subtreeNodes.get(rootA), idsB = index.subtreeNodes.get(rootB);
  if (pairs.size === idsA.length || used.size === idsB.length) return pairs;
  const intact = (ids, occupied) => {
    const free = new Set();
    for (let i = ids.length - 1; i >= 0; i--) {
      const id = ids[i];
      if (!occupied.has(id) && children(id).every(child => free.has(child))) free.add(id);
    }
    return groupBy(ids.filter(id => free.has(id) && children(id).length), shape);
  };
  const left = intact(idsA, pairs), right = intact(idsB, used);
  const bySize = [...left.keys()].filter(key => right.has(key)).sort((a, b) =>
    stats.get(left.get(b)[0]).size - stats.get(left.get(a)[0]).size);
  for (const key of bySize) {
    const a = left.get(key).filter(id => !pairs.has(id));
    const b = right.get(key).filter(id => !used.has(id));
    for (let i = 0; i < Math.min(a.length, b.length); i++) bindExact(a[i], b[i]);
  }
  return pairs;
}

// Each manual group compares the first selection against one other selection.
function mapGroup(index, group) {
  if (group.pairs) return group;
  const { rootA, rootB } = group;
  const keyA = index.nodeMap.get(rootA).comparisonKey;
  const keyed = keyA != null && keyA === index.nodeMap.get(rootB).comparisonKey;
  const idsA = index.subtreeNodes.get(rootA), idsB = index.subtreeNodes.get(rootB);
  const pairs = keyed ? matchRoles(index, idsA, idsB) : matchShapes(index, rootA, rootB);
  return { ...group, pairs, basis: keyed ? "role" : "structure" };
}

// A node's own incoming edge is common only when its two endpoints map
// together. An intact motif can therefore have a changed attachment and
// still have shared edges inside it.
function commonReference(index, groups) {
  const root = groups[0].rootA;
  const ids = index.subtreeNodes.get(root);
  const topology = groups.some(group => group.basis !== "role");
  const shared = new Set();
  for (let i = ids.length - 1; i >= 0; i--) {
    const id = ids[i], children = index.nodeMap.get(id).children;
    if (!groups.every(({ rootB, pairs }) => {
      const other = pairs.get(id);
      if (other == null) return false;
      if (id === root) return other === rootB;
      return other !== rootB && pairs.get(index.parent.get(id)) === index.parent.get(other);
    })) continue;
    // Intersecting three rooted skeletons may leave a dead end at an
    // internal node. Require the *same* supported continuation in all of
    // them; a leaf/leaf correspondence supports its own incoming edge.
    if (!topology || children.some(child => shared.has(child)) ||
        (!children.length && groups.every(g => !index.nodeMap.get(g.pairs.get(id)).children.length))) {
      shared.add(id);
    }
  }
  return ids.filter(id => shared.has(id));
}

function connectedToRoot(index, ids, root) {
  const connected = new Set();
  for (const id of ids) {
    if (id === root || connected.has(index.parent.get(id))) connected.add(id);
  }
  return connected;
}

// For 3–4 roots, pairwise optimal maps can offer different intersections
// depending on their pivot. Try every pivot in *source* order. Maximize the
// common connected skeleton first, then all conserved edges, including
// detached motifs. The common-depth path candidate below supplies a floor.
// This search is bounded and need not solve general multi-tree assignment.
function consensusGroups(index, groups) {
  const first = groups[0].rootA;
  const roots = [first, ...groups.map(g => g.rootB)];
  if (groups.length === 1 || groups.every(g => g.basis === "role") ||
      new Set(roots).size !== roots.length) return groups;

  const maps = new Map(roots.map(root => [root, new Map()]));
  function save(a, b, group) {
    maps.get(a).set(b, group);
    maps.get(b).set(a, {rootA: b, rootB: a, basis: group.basis,
      pairs: new Map([...group.pairs].map(([x, y]) => [y, x]))});
  }
  for (const g of groups) save(first, g.rootB, g);
  const sorted = roots.slice().sort((a, b) => index.subtreeRange.get(a)[0] - index.subtreeRange.get(b)[0]);
  const roles = [];
  for (let i = 0; i < sorted.length; i++) {
    for (const b of sorted.slice(i + 1)) {
      const a = sorted[i];
      if (!maps.get(a).has(b)) save(a, b, mapGroup(index, {rootA: a, rootB: b}));
      const pair = maps.get(a).get(b);
      if (pair.basis === "role") roles.push(pair);
    }
  }
  let winner;
  function consider(pivot, candidate) {
    const common = commonReference(index, candidate);
    const connected = connectedToRoot(index, common, pivot);
    const edges = common.length - Number(connected.has(pivot));
    if (!winner || connected.size > winner.connected ||
        (connected.size === winner.connected && edges > winner.edges)) {
      winner = { pivot, candidate, connected: connected.size, edges };
    }
  }
  for (const pivot of sorted) {
    const peers = roots.filter(id => id !== pivot).map(id => maps.get(pivot).get(id));
    const project = (root, id) => root === pivot ? id : maps.get(pivot).get(root).pairs.get(id);
    // In a mixed selection, enforce every explicit role correspondence,
    // even if neither of the two keyed trees happens to be the pivot.
    const allowed = id => roles.every(g => {
      const a = project(g.rootA, id), b = project(g.rootB, id);
      return a == null || b == null || g.pairs.get(a) === b;
    });
    const candidate = roles.length ? peers.map(g => ({...g,
      pairs: new Map([...g.pairs].filter(([id]) => allowed(id)))
    })) : peers;
    consider(pivot, candidate);
  }
  // Different pairwise optima can all miss the same feasible path. In
  // topology-only groups, a leaf at equal depth in every tree certifies a
  // common root-to-leaf path. Use the deepest such path as a lower bound
  // and complete it with the same unused intact motifs as the pair matcher.
  if (!roles.length) {
    const ends = roots.map(root => {
      const firstLeaf = new Map();
      for (const id of index.subtreeNodes.get(root)) {
        const depth = index.depth.get(id) - index.depth.get(root);
        if (!index.nodeMap.get(id).children.length && !firstLeaf.has(depth)) firstLeaf.set(depth, id);
      }
      return firstLeaf;
    });
    const depths = [...ends[0].keys()].filter(depth => ends.every(leaves => leaves.has(depth)));
    const depth = depths.reduce((longest, d) => Math.max(longest, d), -1);
    if (depth >= 0) {
      const paths = new Map(roots.map((root, i) => {
        const path = [];
        for (let id = ends[i].get(depth); id !== root; id = index.parent.get(id)) path.push(id);
        return [root, [...path, root].reverse()];
      }));
      const pivot = sorted[0];
      consider(pivot, roots.filter(id => id !== pivot).map(rootB => {
        const seed = paths.get(pivot).map((a, i) => [a, paths.get(rootB)[i]]);
        return {rootA: pivot, rootB, basis: "structure", pairs: matchShapes(index, pivot, rootB, seed)};
      }));
    }
  }
  const {pivot, candidate} = winner;
  if (pivot === first) return groups.map((g, i) => ({...g, pairs: candidate[i].pairs}));
  const fromPivot = new Map(candidate.map(g => [g.rootB, g.pairs]));
  // Keep the user's first root as the geometric reference for layout.
  return groups.map(group => {
    const pairs = new Map();
    for (const [id, a] of fromPivot.get(first)) {
      const b = group.rootB === pivot ? id : fromPivot.get(group.rootB).get(id);
      if (b != null) pairs.set(a, b);
    }
    return {...group, pairs};
  });
}

export function prepareLayoutGroups(index, groups) {
  const mapped = consensusGroups(index, groups.map(group => mapGroup(index, group)));
  const root = mapped[0].rootA;
  const commonIds = commonReference(index, mapped);
  const connected = connectedToRoot(index, commonIds, root);
  return mapped.map(group => ({
    ...group, commonIds,
    layoutMatches: [...connected].map(a => ({
      a, b: group.pairs.get(a), rootA: root, rootB: group.rootB,
      relativeDepth: index.depth.get(a) - index.depth.get(root)
    }))
  }));
}

export function compareGroupColors(index, groups) {
  const cached = groups[0].commonIds;
  const mapped = cached && groups.every(g => g.commonIds === cached)
    ? groups : prepareLayoutGroups(index, groups);
  const common = mapped[0].commonIds;
  const nodes = new Map(), edges = new Map(), differentByRoot = new Map();
  function classify(root, commonIds) {
    const ids = index.subtreeNodes.get(root);
    for (const id of ids) {
      const color = commonIds.has(id) ? shared : different;
      // Where selections overlap, a difference from either view takes priority.
      if (nodes.get(id) !== different) nodes.set(id, color);
      if (id !== root && edges.get(id) !== different) edges.set(id, color);
    }
    differentByRoot.set(root, ids.length - commonIds.size);
  }
  classify(mapped[0].rootA, new Set(common));
  for (const { rootB, pairs } of mapped) {
    classify(rootB, new Set(common.map(id => pairs.get(id))));
  }
  const roots = [mapped[0].rootA, ...mapped.map(g => g.rootB)];
  const roleScopes = groupBy(roots, id => index.nodeMap.get(id).comparisonKey);
  let basis = "structure";
  if (mapped.every(g => g.basis === "role")) basis = "role";
  else if ([...roleScopes.values()].some(ids => ids.length > 1)) basis = "mixed";
  return { nodes, edges, groups: mapped, summary: { basis, differentByRoot } };
}

export function compareSubtreeColors(index, rootA, rootB, structuralMatches) {
  const group = mapGroup(index, { rootA, rootB, matches: structuralMatches });
  const { nodes, edges, summary } = compareGroupColors(index, [group]);
  return { nodes, edges, summary: {
    basis: group.basis, paired: group.pairs.size,
    differentA: summary.differentByRoot.get(rootA), differentB: summary.differentByRoot.get(rootB)
  } };
}
