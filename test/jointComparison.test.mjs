import assert from "node:assert/strict";
import { createIncrementalLayoutSession, updateIncrementalLayoutSession } from "../taskAwareLayout.js";
import { comparisonSlots, slotIntrusion } from "../comparisonSlots.js";

// Exercise the anchored matching/contour stage independently of whole-subtree placement.
function run(dataset, rootIds, config) {
  const session = createIncrementalLayoutSession(dataset, { optimizeBudgetMs: 3000, ...config });
  const { aware } = updateIncrementalLayoutSession(session, { mode: "compare", rootIds, fitContours: true, placeSubtrees: false });
  return { session, report: aware.report };
}
const roots = ["ZB-comb", "ZB-tail"];
const { session, report } = run("shapeZoo", roots);
const old = report.beforeJoint, current = session.target, { index } = session;
const slot = comparisonSlots(index, session.policy, roots)[0];
assert.equal(slot.root, "ZB-neck");
assert.ok(report.acceptedActions.some(action => action.family === "jointComparisonContours"));

function offsetDifference(points, a, b) {
  return Math.abs((points.get(a).x - points.get(roots[0]).x) - (points.get(b).x - points.get(roots[1]).x));
}
// The old view already packed the neck. Moving the two matched hubs and their
// five common leaves brings them to identical offsets about their own roots.
for (const { a, b } of report.task.compare.matches.filter(pair => pair.relativeDepth > 0)) {
  assert.ok(offsetDifference(old, a, b) > index.nodeMap.get(a).width);
  assert.ok(offsetDifference(current, a, b) < 0.01);
}
assert.ok(slotIntrusion(index, current, slot, session.config.minGap) <
  slotIntrusion(index, old, slot, session.config.minGap));
const allowed = new Set([...roots, slot.root].flatMap(id => index.subtreeNodes.get(id)));
for (const [id, point] of current) {
  assert.equal(old.get(id).y, point.y);
  if (!allowed.has(id) || [...roots, slot.root].includes(id)) assert.deepEqual(old.get(id), point);
}
assert.ok(report.evaluatedCount <= session.config.maxCandidateEvaluationsPerEvent);

const adjacent = run("fiveComparisons", ["A3", "B3"]);
assert.ok(adjacent.report.beforeJoint);
assert.equal(comparisonSlots(adjacent.session.index, adjacent.session.policy, ["A3", "B3"]).length, 0);

const multi = run("multiComparisons", ["A", "B", "C", "D"]);
for (const id of multi.session.index.subtreeNodes.get("A")) {
  assert.deepEqual(multi.session.target.get(id), multi.session.initial.get(id));
}
const aligned = run("fiveComparisons", ["A1", "B1"]);
assert.ok(!aligned.report.acceptedActions.some(action => action.family === "jointComparisonContours"));
assert.equal(run("shapeZoo", roots, { maxScans: 0 }).report.changedIds.length, 0);
console.log("Joint comparison layout tests passed.");
