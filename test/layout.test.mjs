import { compareGroupColors, compareSubtreeColors, prepareLayoutGroups } from "../comparisonDiff.js";
import assert from "node:assert/strict";
import { buildLayout, datasets, summarizeTree } from "../layout.js";
import {
  createIncrementalLayoutSession,
  originalBrt,
  taskAwareBrt,
  updateIncrementalLayoutSession
} from "../taskAwareLayout.js";

function getNode(layout, id) {
  const node = layout.nodes.find((item) => item.id === id);
  assert.ok(node, `expected node ${id} to exist`);
  return node;
}

function approxEqual(left, right, epsilon = 1e-6) {
  return Math.abs(left - right) <= epsilon;
}

{
  const layout = buildLayout("balanced", {
    scenario: "tree-identify",
    alignment: "center",
    lambda: 0.85,
    weightInfluence: 0.8
  });
  const root = getNode(layout, "A");
  const left = getNode(layout, "B");
  const right = getNode(layout, "C");
  assert.ok(approxEqual(root.x, (left.x + right.x) / 2));
}

{
  const stats = summarizeTree(datasets.largeIrregular.root);
  assert.ok(stats.nodeCount >= 240);
  assert.ok(stats.maxBreadth >= 95 && stats.maxBreadth <= 110);
  assert.ok(stats.maxDepth >= 8);
}

{
  const baseline = originalBrt("balanced");
  const overview = taskAwareBrt("balanced", { mode: "overview" });
  assert.deepEqual(
    overview.nodes.map((node) => [node.id, node.x]),
    baseline.nodes.map((node) => [node.id, node.x])
  );
}

{
  const session = createIncrementalLayoutSession("triForkConflict", { optimizeBudgetMs: 80 });
  const before = updateIncrementalLayoutSession(session, { mode: "overview" });
  const compare = updateIncrementalLayoutSession(session, { mode: "compare", nodeAId: "BB", nodeBId: "BH" });
  assert.ok(compare.aware.report.acceptedActions.length > 0, "compare should accept local actions");
  assert.ok(compare.aware.metrics.task < before.baselineMetrics.task || compare.aware.metrics.task < compare.aware.report.lossesBefore.task);
  assert.ok(compare.aware.report.acceptedActions.some((action) => action.type === "anchor" || action.type === "gap"));
}

{
  const session = createIncrementalLayoutSession("balanced", { optimizeBudgetMs: 80 });
  const trace = updateIncrementalLayoutSession(session, { mode: "trace", targetId: "F" });
  assert.deepEqual(trace.aware.policy.path, ["A", "C", "F"]);
  assert.ok(trace.aware.report.acceptedActions.length > 0, "trace should accept local actions on balanced tree");
  assert.ok(trace.aware.metrics.task <= trace.aware.report.lossesBefore.task + 1e-9);
}

{
  const session = createIncrementalLayoutSession("balanced", { optimizeBudgetMs: 80 });
  const invalid = updateIncrementalLayoutSession(session, { mode: "compare", nodeAId: "A", nodeBId: "B" });
  assert.equal(invalid.aware.report.acceptedActions.length, 0);
  assert.equal(invalid.aware.report.stopReason, "missing-correspondence");
}

{
  const sourceOrder = datasets.triForkConflict.root.children.map((node) => node.id);
  const session = createIncrementalLayoutSession("triForkConflict", { optimizeBudgetMs: 80 });
  updateIncrementalLayoutSession(session, { mode: "compare", nodeAId: "BB", nodeBId: "BH" });
  assert.deepEqual(datasets.triForkConflict.root.children.map((node) => node.id), sourceOrder, "input data should remain immutable");
}

// Isolate the anchored shape solver to check its original local movement closure.
// Use a generous deadline for algorithm regressions; wall-clock performance
// is checked separately so scheduler jitter cannot change the expected result.
for (const [nodeAId, nodeBId] of [["MA", "MB"], ["MA1", "MB1"]]) {
  const session = createIncrementalLayoutSession("mediumIrregular", { optimizeBudgetMs: 5000 });
  const previous = new Map(session.target);
  const result = updateIncrementalLayoutSession(session, { mode: "compare", nodeAId, nodeBId, placeSubtrees: false });
  const report = result.aware.report;
  assert.ok(report.changedIds.length > 0, `${nodeAId}/${nodeBId} should change layout`);
  assert.ok(report.lossesAfter.task < report.lossesBefore.task, "comparison must improve task loss");
  assert.ok(report.lossesAfter.J < report.lossesBefore.J, "comparison must improve total loss");
  const selected = new Set([nodeAId, nodeBId].flatMap(id => session.index.subtreeNodes.get(id)));
  for (const id of report.region.movableNodes) assert.ok(selected.has(id), "movement must stay inside the selection");
  for (const id of [nodeAId, nodeBId]) assert.deepEqual(session.target.get(id), previous.get(id));
  for (const id of report.changedIds) assert.ok(report.region.movableNodes.has(id));
  for (const id of report.region.blockRoots) assert.deepEqual(session.target.get(id), previous.get(id));
  for (const node of result.aware.nodes) assert.equal(node.y, previous.get(node.id).y);
}

{
  const session = createIncrementalLayoutSession("largeIrregular", { optimizeBudgetMs: 5000 });
  const previous = new Map(session.target);
  const { report } = updateIncrementalLayoutSession(session, {
    mode: "compare", nodeAId: "HP019", nodeBId: "MG145"
  }).aware;
  assert.ok(report.region.movableNodes.size <= session.config.maxMovableNodes);
  for (const root of report.region.blockRoots) {
    for (const id of session.index.subtreeNodes.get(root)) assert.ok(report.region.movableNodes.has(id));
  }
  for (const id of report.region.fixedBoundaryNodes) assert.deepEqual(session.target.get(id), previous.get(id));
  for (const id of report.changedIds) assert.ok(report.region.movableNodes.has(id));
}

{
  const session = createIncrementalLayoutSession("mediumIrregular", { maxMovableNodes: 0 });
  const previous = new Map(session.target);
  const result = updateIncrementalLayoutSession(session, { mode: "compare", nodeAId: "MA1", nodeBId: "MB1" });
  assert.equal(result.aware.report.changedIds.length, 0);
  assert.deepEqual(session.target, previous);
}

// Measure actual root-relative geometry, independently of weighted objective
// values, so a weight change alone cannot pass the shape regression.
for (const [nodeAId, nodeBId] of [["MA", "MB"], ["MA1", "MB1"]]) {
  const session = createIncrementalLayoutSession("mediumIrregular", { optimizeBudgetMs: 5000 });
  const before = new Map(session.target);
  const result = updateIncrementalLayoutSession(session, { mode: "compare", nodeAId, nodeBId });
  const matches = result.task.compare.matches;
  const shapeError = (positions) => matches.reduce((sum, { a, b }) => sum + Math.abs(
    (positions.get(a).x - positions.get(nodeAId).x) -
    (positions.get(b).x - positions.get(nodeBId).x)
  ), 0) / matches.length;
  assert.ok(shapeError(session.target) < shapeError(before), "root-relative shape error must decrease");
  assert.equal(result.aware.report.metricVersions.compareShape, "log-v2");
}

// The anchored solver must stop when the relative shapes already agree. Final
// placement can separately improve the viewing distance between these roots.
{
  const session = createIncrementalLayoutSession("fiveComparisons");
  const previous = new Map(session.target);
  const report = updateIncrementalLayoutSession(session, {
    mode: "compare", nodeAId: "A1-F", nodeBId: "B1-F", placeSubtrees: false
  }).aware.report;
  assert.equal(report.stopReason, "already-aligned");
  assert.equal(report.acceptedActions.length, 0);
  assert.deepEqual(session.target, previous);
}

// A changed incoming edge must not color the unchanged interior of a moved branch.
{
  const { index } = createIncrementalLayoutSession("comparisonCases");
  for (const [i, redA, redB] of [[1,0,0], [2,0,2], [3,0,5], [4,0,2], [5,2,2], [6,4,7]]) {
    const { rootA, rootB, matches } = index.structureMatcher.match("A" + i, "B" + i);
    const { nodes, edges, summary } = compareSubtreeColors(index, rootA, rootB, matches);
    assert.equal(summary.differentA, redA);
    assert.equal(summary.differentB, redB);
    assert.equal(nodes.size, index.subtreeNodes.get(rootA).length + index.subtreeNodes.get(rootB).length);
    assert.equal(edges.size, nodes.size - 2);
    if (i === 5) {
      for (const root of [rootA, rootB]) {
        for (const id of ["C", "D"]) {
          assert.equal(nodes.get(root + "-" + id), "compare-different");
          assert.equal(edges.get(root + "-" + id), "compare-different");
        }
        for (const id of ["C1", "D1", "D2"]) {
          assert.equal(nodes.get(root + "-" + id), "compare-shared");
          assert.equal(edges.get(root + "-" + id), "compare-shared");
        }
      }
    }
  }
}

// A five-leaf fan in the other tree's comb must not steal the tail fan.
{
  const { index } = createIncrementalLayoutSession("shapeZoo");
  const extra = new Set(["ZB-c1-6", "ZB-tip-3", "ZB-tip-4", "ZB-tip-5"]);
  for (const [a, b] of [["ZB", "ZC"], ["ZC", "ZB"]]) {
    const match = index.structureMatcher.match(a, b);
    const [group] = prepareLayoutGroups(index, [match]);
    const { nodes, edges } = compareGroupColors(index, [group]);
    assert.equal(group.pairs.size, 29);
    assert.equal(new Set(group.pairs.values()).size, 29);
    const pairs = a === "ZB" ? group.pairs : new Map([...group.pairs].map(([x, y]) => [y, x]));
    assert.equal(pairs.get("ZB-c1"), "ZC-c3");
    assert.equal(pairs.get("ZB-c3"), "ZC-c1");
    assert.equal(pairs.get("ZB-tip"), "ZC-tip");
    assert.equal(group.layoutMatches.length, 29);
    for (const marks of [nodes, edges]) {
      assert.deepEqual(new Set([...marks].filter(([, color]) => color === "compare-different").map(([id]) => id)), extra);
      assert.ok(!marks.has("Z-antenna"));
    }
    assert.equal(edges.size, nodes.size - 2);
    assert.ok(!edges.has(a) && !edges.has(b));
  }
}

// A complete motif at a different depth is still visible when the surrounding
// branches do not match. Only the attachment differs, not its internal edges.
{
  const { index } = createIncrementalLayoutSession("fiveComparisons");
  const [group] = prepareLayoutGroups(index, [index.structureMatcher.match("A5", "B5")]);
  const { nodes, edges } = compareGroupColors(index, [group]);
  for (const root of ["A5-M", "B5-M"]) {
    assert.equal(nodes.get(root), "compare-different");
    assert.equal(edges.get(root), "compare-different");
    for (const id of index.subtreeNodes.get(root).slice(1)) {
      assert.equal(nodes.get(id), "compare-shared");
      assert.equal(edges.get(id), "compare-shared");
    }
  }
}

// Compare colors are the intersection over the complete manual selection.
for (const rootIds of [["A", "B", "C"], ["A", "B", "C", "D"]]) {
  const session = createIncrementalLayoutSession("multiComparisons", { optimizeBudgetMs: 5000 });
  const previous = new Map(session.target);
  const { task, aware } = updateIncrementalLayoutSession(session, { mode: "compare", rootIds });
  assert.deepEqual(task.compare.rootIds, rootIds);
  assert.equal(task.compare.groups.length, rootIds.length - 1);
  const { nodes, edges } = compareGroupColors(session.index, task.compare.groups);
  const inside = new Set(rootIds.flatMap(id => session.index.subtreeNodes.get(id)));
  assert.equal(nodes.size, inside.size);
  assert.equal(edges.size, inside.size - rootIds.length);
  for (const [id, pt] of previous) {
    if (!inside.has(id)) {
      if (aware.report.region.fixedBoundaryNodes.has(id)) assert.deepEqual(session.target.get(id), pt);
      assert.ok(!nodes.has(id) && !edges.has(id));
    }
  }
  for (const id of rootIds) {
    assert.equal(nodes.get(id + "-F1"), "compare-shared");
    assert.equal(edges.get(id + "-F1"), "compare-shared");
    assert.ok(!edges.has(id));
  }
  const colorP = rootIds.includes("D") ? "compare-different" : "compare-shared";
  for (const id of ["A", "B", "C"]) {
    assert.equal(nodes.get(id + "-P"), colorP);
    assert.equal(edges.get(id + "-P1"), colorP);
  }
  for (const id of ["B-F3", "C-F3", "C-V"]) assert.equal(nodes.get(id), "compare-different");
  for (const id of aware.report.changedIds) assert.ok(aware.report.region.movableNodes.has(id));
  // The first subtree supplies the reference shape even if its root slides.
  const root = rootIds[0];
  const dx = session.target.get(root).x - previous.get(root).x;
  for (const id of session.index.subtreeNodes.get(root)) {
    assert.ok(approxEqual(session.target.get(id).x - previous.get(id).x, dx));
  }
  const anchored = aware.report.beforePlacement ?? session.target;
  for (const id of rootIds) assert.deepEqual(anchored.get(id), previous.get(id));
  assert.ok(aware.report.lossesAfter.taskByFamily.correspondence < aware.report.lossesBefore.taskByFamily.correspondence);

}

{
  const session = createIncrementalLayoutSession("multiComparisons");
  const before = new Map(session.target);
  const nested = updateIncrementalLayoutSession(session, { mode: "compare", rootIds: ["A", "A-F", "B"] });
  assert.ok(nested.task.compare.overlap);
  assert.deepEqual(session.target, before);
  assert.equal(nested.aware.report.acceptedActions.length, 0);
  const colors = compareGroupColors(session.index, nested.task.compare.groups);
  assert.ok(colors.nodes.has("A-F1") && !colors.nodes.has("C"));
  for (const rootIds of [["A", "A", "B"], ["A", "missing", "C"]]) {
    const invalid = updateIncrementalLayoutSession(session, { mode: "compare", rootIds });
    assert.equal(invalid.task.valid, false);
    assert.deepEqual(session.target, before);
  }
}

{
  const session = createIncrementalLayoutSession("fiveComparisons");
  const reattached = updateIncrementalLayoutSession(session, { mode: "compare", rootIds: ["A4", "B4"] });
  for (const { a, b } of reattached.task.compare.matches) {
    assert.equal(session.index.nodeMap.get(a).comparisonKey, session.index.nodeMap.get(b).comparisonKey);
  }
}

// Only the third P branch has reversed siblings. The shape solver leaves
// the reference and the already aligned peer intact before placement.
{
  const session = createIncrementalLayoutSession("fiveComparisons", { optimizeBudgetMs: 5000 });
  const rootIds = ["A1-P", "A2-P", "B1-P"];
  const before = new Map(session.target);
  const { aware } = updateIncrementalLayoutSession(session, { mode: "compare", rootIds });
  assert.ok(aware.report.changedIds.length > 0);
  const anchored = aware.report.beforePlacement ?? session.target;
  const third = new Set(session.index.subtreeNodes.get("B1-P"));
  for (const [id, point] of before) {
    if (!third.has(id) || id === "B1-P") assert.deepEqual(anchored.get(id), point);
  }
}

console.log("layout tests passed");
