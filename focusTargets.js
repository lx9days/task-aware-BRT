import { pathRouteMembership } from "./pathAnalysis.js";

function addSubtree(index, root, nodes) {
  for (const id of index.subtreeNodes.get(root) ?? []) nodes.add(id);
}

function containingRoot(index, roots, id) {
  // Nested search hits can both contain a clicked node. The nearer hit wins.
  for (let p = id; p != null; p = index.parent.get(p)) {
    if (roots.has(p)) return p;
  }
  return null;
}

function focusPaths(index, mode, analysis, inspectId, focus, context) {
  for (const id of analysis.nodePaths.keys()) context.add(id);
  if (mode === "pathPattern") {
    // A sidebar selection or click can point into a side branch rather than at its attachment.
    const attachment = containingRoot(index, context, inspectId);
    const selectedSteps = analysis.steps.filter(step => step.nodes.includes(attachment) && attachment != null);
    const steps = selectedSteps.length ? selectedSteps : analysis.steps;
    for (const step of steps) {
      for (const id of step.nodes) if (id != null) focus.add(id);
      for (const roots of step.branches) for (const root of roots) addSubtree(index, root, focus);
    }
    return;
  }

  for (const path of analysis.paths) {
    const i = path.indexOf(inspectId);
    if (i >= 0) {
      for (const id of path.slice(Math.max(0, i - 1), i + 2)) focus.add(id);
    }
  }
  if (focus.size) return;

  if (mode === "pathRelation") {
    for (const [id, routes] of analysis.nodePaths) if (routes.length > 1) focus.add(id);
    for (const junction of analysis.junctions) {
      focus.add(junction.id);
      for (const id of junction.neighbors) focus.add(id);
    }
  }
  // Disjoint routes and a single traced route have no shared nodes to emphasize.
  if (!focus.size) for (const id of context) focus.add(id);
}

function focusSearch(index, pattern, reference, inspectId, focus, context) {
  addSubtree(index, reference, focus);
  const roots = new Set(pattern?.hits.map(hit => hit.id) ?? []);
  for (const example of pattern?.examples ?? []) {
    for (const id of example.ids) roots.add(id);
  }
  for (const root of roots) context.add(root);
  const candidate = containingRoot(index, roots, inspectId);
  if (candidate != null) addSubtree(index, candidate, focus);
  else if (roots.size === 1) addSubtree(index, [...roots][0], focus);
  else if (pattern?.discovery) for (const root of roots) focus.add(root);
}

function focusOutliers(index, pattern, parentId, inspectId, focus, context) {
  const groups = pattern?.cohorts.filter(cohort => cohort.outliers.length) ?? [];
  const selectedGroup = containingRoot(index, new Set(groups.map(g => g.parentId)), inspectId);
  for (const group of groups) {
    for (const id of group.typicalIds) addSubtree(index, id, context);
    const members = group.outliers.map(entry => entry.id);
    const selected = selectedGroup == null || selectedGroup === group.parentId;
    for (const id of members) addSubtree(index, id, selected ? focus : context);
    if (selected) addSubtree(index, group.referenceId, focus);
  }
  if (inspectId != null) addSubtree(index, inspectId, focus);
  if (!focus.size) addSubtree(index, parentId, focus);
}

export function resolveFocusTargets(index, {
  mode = "overview", task, compareRoots = [], pathPairs = [], patternNode, inspectId
} = {}) {
  const focusIds = new Set(), contextIds = new Set();
  const inspect = index.nodeMap.has(inspectId) ? inspectId : null;
  const result = task?.mode === mode ? task : null;
  if (mode === "compare") {
    const comparison = result?.compare;
    const roots = comparison?.rootIds ?? (comparison?.groups
      ? comparison.groups.flatMap(group => [group.rootA, group.rootB]) : compareRoots);
    // Unique and shared descendants are equally important for a comparison.
    for (const root of roots) addSubtree(index, root, focusIds);
  } else if (mode === "patternSearch") {
    focusSearch(index, result?.pattern, result?.pattern?.referenceId ?? patternNode, inspect, focusIds, contextIds);
  } else if (mode === "patternOutlier") {
    focusOutliers(index, result?.pattern, patternNode, inspect, focusIds, contextIds);
  } else if (mode === "trace" || mode === "pathRelation" || mode === "pathPattern") {
    if (result?.analysis?.valid) focusPaths(index, mode, result.analysis, inspect, focusIds, contextIds);
    else {
      const preview = pathRouteMembership(index, pathPairs);
      for (const id of preview.nodePaths.keys()) focusIds.add(id);
      for (const id of pathPairs.flat()) if (index.nodeMap.has(id)) focusIds.add(id);
    }
  }
  // An explicit inspection outside the automatic scope still needs to be visible.
  if (inspect != null && !focusIds.has(inspect)) addSubtree(index, inspect, focusIds);

  // Preserve the chain from the visible targets back to the tree. Walk each edge at most once.
  const connected = new Set();
  for (const root of [...focusIds, ...contextIds]) {
    for (let id = root; id != null && !connected.has(id); id = index.parent.get(id)) connected.add(id);
  }
  for (const id of connected) if (!focusIds.has(id)) contextIds.add(id);
  for (const id of focusIds) contextIds.delete(id);
  return { focusIds, contextIds };
}
