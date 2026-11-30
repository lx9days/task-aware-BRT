import assert from "node:assert/strict";
import { createIncrementalLayoutSession, updateIncrementalLayoutSession } from "../taskAwareLayout.js";

function session(overrides) {
  return createIncrementalLayoutSession("structuralPatterns", { optimizeBudgetMs: 5000, ...overrides });
}

function shapeError(points, matches) {
  return matches.reduce((sum, { a, b, rootA, rootB }) => sum + Math.abs(
    (points.get(a).x - points.get(rootA).x) - (points.get(b).x - points.get(rootB).x)
  ), 0) / matches.length;
}

// Compute separation directly from node rectangles at matching levels, independently
// of the contour representation and the search objective.
function clearance(index, points, left, right) {
  let gap = Infinity;
  for (const a of index.subtreeNodes.get(left)) {
    for (const b of index.subtreeNodes.get(right)) {
      if (index.depth.get(a) !== index.depth.get(b)) continue;
      gap = Math.min(gap, points.get(b).x - points.get(a).x -
        (index.nodeMap.get(a).width + index.nodeMap.get(b).width) / 2);
    }
  }
  return gap;
}

for (const kind of ["exact", "similar"]) {
  const s = session(), before = new Map(s.target);
  const selection = { mode: "patternSearch", referenceId: "A", kind, threshold: 0.8 };
  const { task, aware } = updateIncrementalLayoutSession(s, selection);
  const hits = kind === "exact" ? ["B", "C"] : ["B", "C", "D"];
  assert.deepEqual(task.pattern.alignedIds, hits);
  assert.ok(aware.report.acceptedActions.length > 0);
  const movable = new Set(hits.flatMap(id => s.index.subtreeNodes.get(id).slice(1)));
  for (const [id, p] of s.target) {
    assert.equal(p.y, before.get(id).y);
    if (!movable.has(id)) assert.deepEqual(p, before.get(id), id);
  }
  for (const hit of hits) {
    const { matches } = s.index.structureMatcher.match("A", hit);
    const error = shapeError(s.target, matches);
    assert.ok(error < shapeError(before, matches), hit + " should align more closely");
    if (hit !== "D") assert.ok(error < 1e-6, hit + " must reproduce the reference geometry in this fixture");
  }
  if (kind === "exact") {
    const again = updateIncrementalLayoutSession(s, selection);
    assert.deepEqual(again.aware.report.changedIds, []);
  }
}

{
  const s = session(), before = new Map(s.target);
  const { task, aware } = updateIncrementalLayoutSession(s, { mode: "patternOutlier", parentId: "P", threshold: 0.8 });
  assert.deepEqual(task.pattern.layoutParentIds, ["P"]);
  assert.deepEqual(task.pattern.cohorts[0].outliers.map(row => row.id), ["X"]);
  assert.ok(aware.report.lossesAfter.taskByFamily.clearance < aware.report.lossesBefore.taskByFamily.clearance);
  for (const [a, b] of [["B", "X"], ["X", "C"]]) {
    assert.ok(clearance(s.index, s.target, a, b) > clearance(s.index, before, a, b));
  }
  for (const id of ["R", "P", "U", "U1"]) assert.deepEqual(s.target.get(id), before.get(id));
  for (const child of s.index.nodeMap.get("P").children) {
    for (const id of s.index.subtreeNodes.get(child)) {
      assert.equal(s.target.get(id).y, before.get(id).y);
      assert.ok(Math.abs((s.target.get(id).x - s.target.get(child).x) -
        (before.get(id).x - before.get(child).x)) < 1e-6, "branch distorted: " + id);
    }
  }
  for (const [id, order] of s.policy.order) assert.deepEqual(order, s.index.nodeMap.get(id).children);
}

{
  const s = session(), baseline = new Map(s.target);
  for (const input of [
    { mode: "patternSearch" },
    { mode: "patternSearch", referenceId: "R", kind: "exact" },
    { mode: "patternSearch", referenceId: "AL", kind: "exact" },
    { mode: "patternOutlier", parentId: "AF" },
    { mode: "patternOutlier", parentId: "P", threshold: 0 }
  ]) {
    const { task, aware } = updateIncrementalLayoutSession(s, input);
    assert.ok(task.valid, input.mode);
    assert.deepEqual(aware.report.changedIds, []);
  }
  for (const input of [
    { mode: "patternSearch", referenceId: "missing" },
    { mode: "patternSearch", kind: "missing" },
    { mode: "patternSearch", kind: "similar", threshold: NaN },
    { mode: "patternOutlier", parentId: "missing" }
  ]) assert.equal(updateIncrementalLayoutSession(s, input).task.valid, false);
  assert.deepEqual(s.target, baseline);
}

{
  const s = session({ maxMovableNodes: 0 });
  for (const request of [
    { mode: "patternSearch", referenceId: "A" },
    { mode: "patternOutlier", parentId: "P" }
  ]) {
    const { task, aware } = updateIncrementalLayoutSession(s, request);
    assert.deepEqual(task.pattern.alignedIds || task.pattern.layoutParentIds, []);
    assert.deepEqual(aware.report.changedIds, []);
  }
}

console.log("structural pattern layout tests passed");
