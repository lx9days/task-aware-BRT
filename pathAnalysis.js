import { compareGroupColors, prepareLayoutGroups } from "./comparisonDiff.js";
import { maximumWeightAssignment } from "./structureMatching.js";

// Walk upwards to the LCA, keeping the requested start-to-end direction.
function connect(index, start, end) {
  let a = start, b = end;
  const left = [], right = [];
  while (a !== b) {
    const depthA = index.depth.get(a), depthB = index.depth.get(b);
    if (depthA >= depthB) {
      left.push(a);
      a = index.parent.get(a);
    }
    if (depthB >= depthA) {
      right.push(b);
      b = index.parent.get(b);
    }
  }
  return { nodes: [...left, a, ...right.reverse()], ancestor: a };
}

function record(map, id, route) {
  if (!map.has(id)) map.set(id, []);
  map.get(id).push(route);
}

function edgeChild(index, a, b) {
  return index.parent.get(a) === b ? a : b;
}

function relations(index, paths) {
  const nodePaths = new Map(), edgePaths = new Map(), visits = new Map();
  paths.forEach((path, route) => {
    path.forEach((id, i) => {
      record(nodePaths, id, route);
      if (!visits.has(id)) visits.set(id, { incoming: new Set(), outgoing: new Set(), starts: new Set(), ends: new Set() });
      const visit = visits.get(id);
      if (i > 0) {
        visit.incoming.add(path[i - 1]);
        record(edgePaths, edgeChild(index, path[i - 1], id), route);
      }
      if (i + 1 < path.length) visit.outgoing.add(path[i + 1]);
      if (i === 0) visit.starts.add(path[i + 1]);
      if (i === path.length - 1) visit.ends.add(path[i - 1]);
    });
  });

  // Report each maximal edge run with the same participants once, in the
  // direction of its first route. A single shared node is not a shared edge.
  const sharedSegments = [];
  paths.forEach((path, route) => {
    let segment = null;
    for (let i = 1; i < path.length; i++) {
      const owners = edgePaths.get(edgeChild(index, path[i - 1], path[i]));
      if (owners.length < 2 || owners[0] !== route) {
        segment = null;
        continue;
      }
      if (!segment || owners.length !== segment.pathIndices.length ||
          owners.some((id, j) => id !== segment.pathIndices[j])) {
        segment = { nodes: [path[i - 1]], pathIndices: owners };
        sharedSegments.push(segment);
      }
      segment.nodes.push(path[i]);
    }
  });

  const junctions = [];
  for (const [id, visit] of visits) {
    const incoming = [...visit.incoming], outgoing = [...visit.outgoing];
    const neighbors = [...new Set([...incoming, ...outgoing])];
    // Retracing a chain backwards alone is not a split or merge.
    if (neighbors.length < 3 && visit.starts.size < 2 && visit.ends.size < 2) continue;
    const kind = incoming.length > 1 && outgoing.length > 1 ? "crossing"
      : outgoing.length > 1 ? "split" : "merge";
    junctions.push({ id, neighbors, incoming, outgoing, kind });
  }
  return { nodePaths, edgePaths, sharedSegments, junctions };
}

function matchSideForests(index, reference, peer) {
  // Match unambiguous roles first, then exact unordered shapes, then the
  // relative size of the supported skeleton. The bonuses are larger than
  // the total possible lower-priority gain across the smaller forest.
  const role = id => index.nodeMap.get(id).comparisonKey;
  function roleCounts(ids) {
    const counts = new Map();
    for (const id of ids) counts.set(role(id), (counts.get(role(id)) || 0) + 1);
    return counts;
  }
  const leftRoles = roleCounts(reference), rightRoles = roleCounts(peer);
  const exactBonus = Math.min(reference.length, peer.length) + 1;
  const candidates = reference.map(a => peer.map(b => {
    const structural = index.structureMatcher.match(a, b);
    const [mapped] = prepareLayoutGroups(index, [structural]);
    if (!mapped.pairs.has(a)) return { weight: 0 };
    const size = index.subtreeNodes.get(a).length + index.subtreeNodes.get(b).length;
    const common = mapped.layoutMatches.length;
    const exact = 2 * common === size;
    const key = role(a);
    const knownRole = key != null && key === role(b) && leftRoles.get(key) === 1 && rightRoles.get(key) === 1;
    const weight = (knownRole ? exactBonus ** 2 : 0) + (exact ? exactBonus : 0) + (2 * common) / size;
    return { weight, group: mapped };
  }));
  const assignment = maximumWeightAssignment(candidates.map(row => row.map(c => c.weight)));
  return new Map(assignment.map(([i, j]) => [reference[i], candidates[i][j].group]));
}

function mergeColor(map, id, style) {
  // The same physical side branch can appear at distinct steps on overlapping routes.
  if (map.get(id) !== "compare-different") map.set(id, style);
}

function branchPattern(index, paths, pathNodes) {
  const covered = new Set();
  for (const node of pathNodes) {
    let id = node;
    while (id != null && !covered.has(id)) {
      covered.add(id);
      id = index.parent.get(id);
    }
  }
  const steps = [], sideGroups = [], sideNodes = new Map(), sideEdges = new Map();
  const length = Math.max(...paths.map(path => path.length));
  for (let i = 0; i < length; i++) {
    const nodes = paths.map(path => path[i] ?? null);
    // A child's entire branch must be off every route, including routes
    // deeper in its subtree. Incoming parent edges are never side branches.
    const branches = nodes.map(id => id == null ? [] : index.nodeMap.get(id).children.filter(child => !covered.has(child)));
    const groups = [];
    const classified = new Set();
    if (branches.every(roots => roots.length)) {
      const [reference, ...others] = branches;
      const mappings = others.map(peer => matchSideForests(index, reference, peer));
      for (const root of reference) {
        if (!mappings.every(mapping => mapping.has(root))) continue;
        const comparisons = prepareLayoutGroups(index, mappings.map(mapping => mapping.get(root)));
        const roots = [root, ...comparisons.map(g => g.rootB)];
        const family = { step: i, roots, groups: comparisons };
        groups.push(family);
        sideGroups.push(family);
        const colors = compareGroupColors(index, comparisons);
        for (const [id, color] of colors.nodes) mergeColor(sideNodes, id, color);
        for (const [id, color] of colors.edges) mergeColor(sideEdges, id, color);
        for (const id of roots) {
          classified.add(id);
          mergeColor(sideEdges, id, colors.nodes.get(id));
        }
      }
    }
    for (const roots of branches) {
      for (const root of roots) {
        if (classified.has(root)) continue;
        for (const id of index.subtreeNodes.get(root)) {
          mergeColor(sideNodes, id, "compare-different");
          mergeColor(sideEdges, id, "compare-different");
        }
      }
    }
    steps.push({ index: i, nodes, branches, groups });
  }
  return { steps, sideGroups, sideNodes, sideEdges };
}

export function analyzePaths(index, endpointPairs, mode) {
  const single = mode === "trace";
  if (!Array.isArray(endpointPairs) || (single ? endpointPairs.length !== 1 : endpointPairs.length < 2)) {
    return { valid: false, message: single ? "请选择一条路径。" : "请至少指定两条路径。" };
  }
  const seen = new Set(), paths = [], pathLcas = [];
  for (const pair of endpointPairs) {
    if (!Array.isArray(pair) || pair.length !== 2 || !pair.every(id => index.nodeMap.has(id))) {
      return { valid: false, message: "请为每条路径选择有效的起点和终点。" };
    }
    if (pair[0] === pair[1]) return { valid: false, message: "路径的起点与终点应不同。" };
    const key = JSON.stringify(pair);
    if (seen.has(key)) return { valid: false, message: "各条路径的起终点不能完全重复。" };
    seen.add(key);
    const part = connect(index, ...pair);
    paths.push(part.nodes);
    pathLcas.push(part.ancestor);
  }
  const lcaId = pathLcas.reduce((a, b) => connect(index, a, b).ancestor);
  const relationship = relations(index, paths);
  const sides = mode === "pathPattern"
    ? branchPattern(index, paths, relationship.nodePaths.keys())
    : { steps: [], sideGroups: [], sideNodes: new Map(), sideEdges: new Map() };
  return { valid: true, paths, pathLcas, lcaId, ...relationship, ...sides };
}
