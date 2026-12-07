import { buildSearchHighlight } from "./patternHighlight.js";

function addSubtree(index, root, nodes) {
  for (const id of index.subtreeNodes.get(root) ?? []) nodes.add(id);
}

function containingRoot(index, roots, id) {
  for (let p = id; p != null; p = index.parent.get(p)) {
    if (roots.has(p)) return p;
  }
  return null;
}

// The layout already computed these correspondences. Index each row from every
// member, so choosing either side reuses exactly the same submitted match.
const comparisonRows = new WeakMap();
function rowsFor(comparison) {
  if (comparisonRows.has(comparison)) return comparisonRows.get(comparison);
  const byNode = new Map();
  const groups = comparison.groups;
  const selections = comparison.rootIds ? [groups] : groups.map(group => [group]);
  for (const selection of selections) {
    const byReference = new Map();
    for (const group of selection) {
      for (const [id, peer] of group.pairs) {
        if (!byReference.has(id)) byReference.set(id, [id]);
        byReference.get(id).push(peer);
      }
    }
    for (const row of byReference.values()) {
      for (const id of row) byNode.set(id, row);
    }
  }
  comparisonRows.set(comparison, byNode);
  return byNode;
}

function focusComparison(index, comparison, inspect, focus, context, peers) {
  const roots = new Set(comparison.rootIds ?? comparison.groups.flatMap(g => [g.rootA, g.rootB]));
  if (inspect == null || containingRoot(index, roots, inspect) == null) {
    for (const root of roots) addSubtree(index, root, inspect == null ? focus : context);
    return inspect == null ? "" : "比较范围外，查看这棵子树";
  }
  for (const root of roots) context.add(root);
  addSubtree(index, inspect, focus);
  if (comparison.overlap) return "所选范围重叠，查看点选位置的子树";
  for (const id of rowsFor(comparison).get(inspect) ?? []) {
    if (id === inspect) continue;
    peers.add(id);
    addSubtree(index, id, focus);
  }
  if (!peers.size) return "本次比较未找到对应节点";
  return "对应 " + [...peers].join("、");
}

function focusPaths(index, mode, analysis, inspect, focus, context, peers) {
  for (const id of analysis.nodePaths.keys()) context.add(id);
  if (mode === "pathPattern") {
    // A clicked descendant is a side branch only if its root is actually
    // listed at this step. A route may change direction or start mid-tree.
    const owner = inspect == null ? null : containingRoot(index, new Set([
      ...context, ...analysis.sideEdges.keys()
    ]), inspect);
    const steps = inspect == null ? analysis.steps : analysis.steps.filter(step =>
      owner != null && (step.nodes.includes(owner) || step.branches.some(branches => branches.includes(owner)))
    );
    for (const step of steps) {
      for (const id of step.nodes) {
        if (id == null) continue;
        focus.add(id);
        if (inspect != null && id !== inspect) peers.add(id);
      }
      for (const roots of step.branches) for (const root of roots) addSubtree(index, root, focus);
    }
    if (!steps.length) return "路径与侧枝范围外，查看这棵子树";
    return inspect == null ? "" : "第 " + steps.map(s => s.index).join("、") + " 步的路径节点及侧枝";
  }

  if (inspect != null) {
    const routes = analysis.nodePaths.get(inspect);
    if (!routes) return "路径外，查看这棵子树";
    for (const route of routes) {
      const path = analysis.paths[route], i = path.indexOf(inspect);
      for (const id of path.slice(Math.max(0, i - 1), i + 2)) focus.add(id);
    }
    const junction = analysis.junctions.find(item => item.id === inspect);
    const kind = {split: "分歧点", merge: "汇合点", crossing: "交汇点"}[junction?.kind];
    if (kind) return kind + " · 相连路径节点 " + junction.neighbors.join("、");
    const neighbors = [...focus].filter(id => id !== inspect);
    return (routes.length > 1 ? routes.length + " 条路径共享 · " : "") + "路径相邻节点 " + neighbors.join("、");
  }
  if (mode === "pathRelation") {
    for (const [id, routes] of analysis.nodePaths) if (routes.length > 1) focus.add(id);
    for (const junction of analysis.junctions) {
      focus.add(junction.id);
      for (const id of junction.neighbors) focus.add(id);
    }
  }
  if (!focus.size) for (const id of context) focus.add(id);
  return "";
}

function focusOutliers(index, task, inspect, focus, context, peers) {
  const groups = task.pattern.cohorts.filter(group => group.outliers.length);
  const selectedGroup = containingRoot(index, new Set(groups.map(g => g.parentId)), inspect);
  for (const group of groups) {
    for (const id of group.typicalIds) addSubtree(index, id, context);
    const members = group.outliers.map(entry => entry.id);
    const active = inspect == null || selectedGroup === group.parentId;
    for (const id of [...members, group.referenceId]) addSubtree(index, id, active ? focus : context);
    if (inspect != null && active) {
      for (const id of [...members, group.referenceId]) if (id !== inspect) peers.add(id);
    }
  }
  if (inspect != null) {
    return selectedGroup == null ? "查看这棵子树" : "查看 " + selectedGroup + " 下的异常分支和典型代表";
  }
  if (!focus.size) addSubtree(index, task.parentId, focus);
  return "";
}

function focusSearch(index, pattern, inspect, focus, peers) {
  const { nodeClasses } = buildSearchHighlight(index, pattern);
  const roots = new Set();
  for (const [id, color] of nodeClasses) {
    focus.add(id);
    if (color.endsWith(" pattern-root")) roots.add(id);
  }
  if (inspect == null) return "";
  const root = containingRoot(index, roots, inspect);
  if (root == null) return "查看这棵子树，保留搜索结果";
  if (root !== inspect) peers.add(root);
  const kind = pattern.discovery ? "候选" : root === pattern.referenceId ? "参考" :
    nodeClasses.get(root).startsWith("pattern-exact") ? "完全相同" : "近似";
  return kind + "子树 " + root + " · 保留全部搜索结果";
}

export function resolveFocusTargets(index, { mode = "overview", task, inspectId } = {}) {
  const focusIds = new Set(), contextIds = new Set(), peerIds = new Set();
  const inspect = index.nodeMap.has(inspectId) ? inspectId : null;
  const result = task?.mode === mode ? task : null;
  let detail = "查看这棵子树";
  if (mode === "compare" && result?.compare) {
    detail = focusComparison(index, result.compare, inspect, focusIds, contextIds, peerIds);
  } else if (mode === "patternSearch" && result?.pattern) {
    detail = focusSearch(index, result.pattern, inspect, focusIds, peerIds);
  } else if (mode === "patternOutlier" && result?.pattern) {
    detail = focusOutliers(index, result, inspect, focusIds, contextIds, peerIds);
  } else if (result?.analysis?.valid) {
    detail = focusPaths(index, mode, result.analysis, inspect, focusIds, contextIds, peerIds);
  }
  if (inspect != null && !focusIds.has(inspect)) addSubtree(index, inspect, focusIds);

  // Preserve the chain from the visible targets back to the tree. Walk each edge at most once.
  const connected = new Set();
  for (const root of [...focusIds, ...contextIds]) {
    for (let id = root; id != null && !connected.has(id); id = index.parent.get(id)) connected.add(id);
  }
  for (const id of connected) if (!focusIds.has(id)) contextIds.add(id);
  for (const id of focusIds) contextIds.delete(id);
  const description = inspect == null ? "" : inspect + " · " + detail;
  return { focusIds, contextIds, peerIds, description };
}
