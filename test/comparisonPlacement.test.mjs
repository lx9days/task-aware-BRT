import assert from "node:assert/strict";
import { datasets } from "../layout.js";
import { createIncrementalLayoutSession, updateIncrementalLayoutSession } from "../taskAwareLayout.js";

const tolerance = 1e-5;
function run(dataset, rootIds, task = {}, config = {}) {
  const session = createIncrementalLayoutSession(dataset, { optimizeBudgetMs: 5000, ...config });
  const result = updateIncrementalLayoutSession(session, { mode: "compare", rootIds, ...task });
  return { session, aware: result.aware, report: result.aware.report };
}

function rootSpan(points, roots) {
  const xs = roots.map(id => points.get(id).x);
  return Math.max(...xs) - Math.min(...xs);
}

// Check coordinates and parent links independently of the searcher's own checks.
function checkDrawing(session, aware, previous = session.initial) {
  const rows = new Map();
  for (const node of aware.nodes) {
    const info = session.index.nodeMap.get(node.id);
    assert.deepEqual([...node.childIds].sort(), [...info.children].sort(), 'topology: ' + node.id);
    assert.equal(node.y, session.initial.get(node.id).y);
    const byX = [...node.childIds].sort((a, b) => session.target.get(a).x - session.target.get(b).x);
    assert.deepEqual(node.childIds, byX, "policy disagrees with drawing: " + node.id);
    if (info.orderPolicy === "fixed") assert.deepEqual(node.childIds, info.children);
    for (const [a, b] of info.precedence) assert.ok(byX.indexOf(a) < byX.indexOf(b));
    if (!rows.has(node.depth)) rows.set(node.depth, []);
    rows.get(node.depth).push(node);
  }
  for (const row of rows.values()) {
    row.sort((a, b) => a.x - b.x);
    for (let i = 1; i < row.length; i++) {
      const l = row[i-1], r = row[i];
      assert.ok(r.x - l.x >= (l.width + r.width) / 2 + session.config.minGap - tolerance,
        "same-level clearance: " + l.id + " / " + r.id);
      if (l.parentId !== r.parentId) {
        assert.ok(session.target.get(l.parentId).x < session.target.get(r.parentId).x,
          "crossing on edges to " + l.id + " / " + r.id);
      }
    }
  }
  for (const id of aware.report.region.fixedBoundaryNodes) {
    assert.deepEqual(session.target.get(id), previous.get(id), "moved boundary: " + id);
  }
  assert.ok(aware.report.evaluatedCount <= session.config.maxCandidateEvaluationsPerEvent);
  assert.ok(aware.report.acceptedActions.length <= session.config.maxAcceptedActions);
  assert.ok(aware.report.region.movableNodes.size <= session.config.maxMovableNodes);
  assert.ok(aware.report.region.editableParents.size <= session.config.maxEditableParents);
}

function checkPlacement(dataset, roots, task = {}) {
  const { session, aware, report } = run(dataset, roots, task);
  const before = report.beforePlacement;
  assert.ok(report.acceptedActions.some(a => a.family === "comparisonPlacement"), dataset);
  assert.ok(before, "missing anchored coordinates");
  assert.deepEqual(report.placement.rootIds, roots);
  assert.ok(Math.abs(report.placement.spanBefore - rootSpan(before, roots)) < tolerance);
  assert.ok(Math.abs(report.placement.spanAfter - rootSpan(session.target, roots)) < tolerance);
  const pairs = roots.flatMap((a, i) => roots.slice(i + 1).map(b => [a, b]));
  const meanDistance = points => pairs.reduce((sum, [a, b]) =>
    sum + Math.abs(points.get(a).x - points.get(b).x), 0) / pairs.length;
  assert.ok(Math.abs(report.placement.meanDistanceBefore - meanDistance(before)) < tolerance);
  assert.ok(Math.abs(report.placement.meanDistanceAfter - meanDistance(session.target)) < tolerance);
  const selected = new Set(roots.flatMap(root => session.index.subtreeNodes.get(root)));
  const displaced = session.index.preorder.filter(id => !selected.has(id) &&
    Math.abs(session.target.get(id).x - before.get(id).x) > tolerance);
  assert.deepEqual(new Set(report.placement.movedOutsideSelection), new Set(displaced));
  const improvement = rootSpan(before, roots) - rootSpan(session.target, roots);
  assert.ok(improvement > session.config.minGap, dataset + ": expect movement visible at the normal node spacing");
  // Moving selected blocks preserves the actual already-achieved shape in
  // every subtree, including the first reference of a three/four-way group.
  for (const root of roots) {
    const dx = session.target.get(root).x - before.get(root).x;
    for (const id of session.index.subtreeNodes.get(root)) {
      assert.ok(Math.abs(session.target.get(id).x - before.get(id).x - dx) < tolerance,
        "distorted selection: " + id);
    }
  }
  checkDrawing(session, aware);
  return { session, before, improvement };
}

function checkStationaryContext(session, roots, previous) {
  const selected = new Set(roots.flatMap(id => session.index.subtreeNodes.get(id)));
  for (const id of session.index.preorder) {
    if (!selected.has(id)) assert.deepEqual(session.target.get(id), previous.get(id), "unnecessary context motion: " + id);
  }
}

// Screenshot regression: ZB and ZC have different parents. Both directions
// of selection admit an approach without moving Z-right, Z-control, their
// neighboring antenna/wing, or any other unselected node in the entire task.
for (const roots of [["ZB", "ZC"], ["ZC", "ZB"]]) {
  for (const fitContours of [true, false]) {
    const placed = checkPlacement("shapeZoo", roots, { fitContours });
    assert.ok(placed.improvement > 100);
    checkStationaryContext(placed.session, roots, placed.session.initial);
  }
}

const shapeRoots = ["ZB-comb", "ZB-tail"];
const zoo = checkPlacement("shapeZoo", shapeRoots, { fitContours: true });
for (const id of zoo.session.index.preorder) {
  if (!zoo.session.index.subtreeNodes.get("ZB").includes(id)) {
    assert.deepEqual(zoo.session.target.get(id), zoo.before.get(id), "unrelated context moved: " + id);
  }
}
// A subsequent comparison starts from the complete committed drawing.
const previous = new Map(zoo.session.target);
const again = updateIncrementalLayoutSession(zoo.session, {
  mode: "compare", rootIds: shapeRoots, fitContours: true
});
assert.ok(rootSpan(zoo.session.target, shapeRoots) <= rootSpan(previous, shapeRoots) + tolerance);
checkDrawing(zoo.session, again.aware, previous);
for (const roots of [["A", "B", "C"], ["A", "B", "C", "D"]]) {
  const placed = checkPlacement("multiComparisons", roots);
  assert.ok(Math.abs(placed.session.target.get("A").x - placed.before.get("A").x) > 1,
    "the first-selected reference should also be able to move into the comparison area");
  checkStationaryContext(placed.session, roots, placed.before);
  const root = placed.session.index.rootId;
  assert.deepEqual(placed.session.policy.order.get(root), placed.session.index.nodeMap.get(root).children,
    "do not reverse the selected roots or displace U for a marginal saving in this fixture");
}
// Admitting distant ancestors must not discard a Pareto-superior local plan:
// a small budget already brings these roots together without moving context.
for (const [dataset, roots] of [["mediumIrregular", ["MA1", "MB1"]], ["fiveComparisons", ["A1-F", "B1-F"]]]) {
  const local = run(dataset, roots, {}, { maxMovableNodes: 18 });
  const full = checkPlacement(dataset, roots);
  checkStationaryContext(full.session, roots, full.before);
  const localSpan = rootSpan(local.session.target, roots);
  assert.ok(localSpan < rootSpan(local.session.initial, roots) - local.session.config.minGap);
  assert.ok(rootSpan(full.session.target, roots) <= localSpan + tolerance);
}

// A line drawn between the two SVG circle centers must clear a third circle.
// These probes are at different ends of long, shallow edges on the two trees.
function edgeClearance(session, points, parent, child, third) {
  const start = points.get(parent), end = points.get(child), node = points.get(third);
  const dx = end.x - start.x, dy = end.y - start.y;
  const fraction = ((node.x - start.x) * dx + (node.y - start.y) * dy) / (dx * dx + dy * dy);
  const t = Math.max(0, Math.min(1, fraction));
  return Math.hypot(node.x - start.x - t * dx, node.y - start.y - t * dy) -
    session.index.nodeMap.get(third).radius;
}
for (const [dataset, roots, parent, child, third] of [
  ["pathRelationCase", ["K", "U2"], "K", "Q", "SS1"],
  ["largeIrregular", ["AR243", "SD201", "RF176", "MC135"], "RA187", "RF177", "RF176"]
]) {
  for (const fitContours of [false, true]) {
    const { session, report } = run(dataset, roots, { fitContours });
    assert.ok(edgeClearance(session, session.target, parent, child, third) >= -tolerance,
      dataset + ": rendered edge " + parent + " → " + child + " hits " + third);
    assert.ok(report.placement.meanDistanceAfter < report.placement.meanDistanceBefore);
    if (dataset === "pathRelationCase" && fitContours) {
      // Merely dropping the obstructed full slide only saves 29 units here.
      assert.ok(report.placement.spanBefore - report.placement.spanAfter > 2 * session.config.minGap);
      const limited = report.acceptedActions.find(action => action.limitedSlide)?.limitedSlide;
      if (limited) {
        assert.ok(limited.fraction > 0 && limited.fraction < 1);
        assert.deepEqual(limited.obstruction, { source: "K", target: "Q", node: "SS1" });
      }
    }
    if (dataset === "largeIrregular") {
      const initial = edgeClearance(session, session.initial, "RA187", "RF146", "RF148");
      assert.ok(initial < 0, "the original drawing already contains this separate occlusion");
      assert.ok(edgeClearance(session, session.target, "RA187", "RF146", "RF148") >= initial - tolerance);
    }
  }
}

// Explicit anchored-only operation continues to stop on an already aligned pair.
const pair = ["A1-F", "B1-F"];
const old = run("fiveComparisons", pair, { placeSubtrees: false });
assert.deepEqual(old.session.target, old.session.initial);

// A fixed sibling order and partial precedence are both part of the input. An
// intervening branch may move only within those constraints.
const fixture = "placementTestTree";
const leaves = ["A", "X", "Y", "B"];
try {
  for (const constraints of [{}, { orderPolicy: "fixed" }, { precedence: [["A", "X"], ["X", "B"]] }]) {
    datasets[fixture] = { id: fixture, root: { id: "R", ...constraints, children:
      leaves.map(id => ({ id, children: [{ id: id + "1" }] })) } };
    const { session, aware } = run(fixture, ["A", "B"]);
    checkDrawing(session, aware);
    if (!constraints.orderPolicy && !constraints.precedence) {
      const order = session.policy.order.get("R");
      assert.equal(order.indexOf("B") - order.indexOf("A"), 1, "free order should bring the selections together");
    }
  }

  // Mirrored forks can expose very different trade-offs. With one single
  // leaf per arm, exchanging the roots saved just 19 units in the old solver
  // but made both trees travel past each other. A second leaf makes the
  // inward-facing contours wide enough for the same exchange to pay off.
  const arm = (id, mirrored, leafCount) => {
    const children = Array.from({ length: leafCount }, (_, i) => ({ id: id + "L" + i }));
    children.push({ id: id + "F", children: [{ id: id + "1" }, { id: id + "2" }] });
    return { id, orderPolicy: "fixed", children: mirrored ? children.reverse() : children };
  };
  for (const leafCount of [1, 2]) {
    let fixedSpan;
    for (const orderPolicy of ["fixed", "free"]) {
      datasets[fixture] = { id: fixture, root: { id: "R", orderPolicy, children: [
        arm("A", false, leafCount), arm("B", true, leafCount)
      ] } };
      const { session, aware } = run(fixture, ["A", "B"]);
      checkDrawing(session, aware);
      const span = rootSpan(session.target, ["A", "B"]);
      if (orderPolicy === "fixed") fixedSpan = span;
      else if (leafCount === 1) {
        assert.ok(session.target.get("A").x < session.target.get("B").x, "a marginal gain should not swap both roots");
        assert.ok(Math.abs(fixedSpan - span) < tolerance);
      } else {
        assert.ok(session.target.get("B").x < session.target.get("A").x, "a beneficial swap should remain available");
        assert.ok(fixedSpan - span > session.config.minGap, "swapping should give a visible distance gain");
      }
    }
  }

  // A bounded local budget must not charge an untouched, dense sibling.
  datasets[fixture] = { id: fixture, root: { id: "R", children: [
    { id: "A" }, { id: "B" }, { id: "U", children: Array.from({ length: 18 }, (_, i) => ({ id: "U" + i })) }
  ] } };
  const limited = run(fixture, ["A", "B"], {}, { maxMovableNodes: 2 });
  assert.ok(limited.report.beforePlacement);
  assert.deepEqual(limited.report.region.movableNodes, new Set(["A", "B"]));
  checkDrawing(limited.session, limited.aware);

  // Leaves can approach even though there are no internal branches to align.
  datasets[fixture] = { id: fixture, root: { id: "R", children: [{ id: "L" }, { id: "Q" }] } };
  checkPlacement(fixture, ["L", "Q"]);
  // Once the two glyphs are at minimum clearance no geometry needs changing.
  const s = createIncrementalLayoutSession(fixture);
  const minGap = rootSpan(s.initial, ["L", "Q"]) -
    (s.index.nodeMap.get("L").width + s.index.nodeMap.get("Q").width) / 2;
  const compact = run(fixture, ["L", "Q"], {}, { minGap });
  assert.deepEqual(compact.session.target, compact.session.initial);
  assert.equal(compact.report.acceptedActions.length, 0);
} finally {
  delete datasets[fixture];
}
for (const config of [{ maxScans: 0 }, { maxAcceptedActions: 0 }, { maxCandidateEvaluationsPerEvent: 0 }]) {
  const blocked = run("shapeZoo", shapeRoots, { fitContours: true }, config);
  assert.deepEqual(blocked.session.target, blocked.session.initial);
  assert.equal(blocked.report.acceptedActions.length, 0);
}
console.log("Manual subtree placement tests passed.");
