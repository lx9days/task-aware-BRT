import assert from "node:assert/strict";
import { createIncrementalLayoutSession, updateIncrementalLayoutSession } from "../taskAwareLayout.js";

// Isolate contour fitting before the selected subtrees are placed as whole blocks.
// The neck lies between the selected comb and tail in the demo.
const roots = ["ZB-comb", "ZB-tail"];
function compare(fitContours, config = {}) {
  const session = createIncrementalLayoutSession("shapeZoo", { optimizeBudgetMs: 4000, ...config });
  const { aware } = updateIncrementalLayoutSession(session, { mode: "compare", rootIds: roots, fitContours, placeSubtrees: false });
  return { session, report: aware.report };
}

const old = compare(false), next = compare(true);
const { index, initial, target } = next.session;
const middle = index.subtreeNodes.get("ZB-neck");
for (const id of middle) assert.deepEqual(old.session.target.get(id), initial.get(id));
const action = next.report.acceptedActions.find(a => a.family === "contourFit");
assert.equal(action?.parentId, "ZB-neck");
assert.ok(action.costAfter < action.costBefore);
const allowed = new Set([...roots, "ZB-neck"].flatMap(id => index.subtreeNodes.get(id)));
for (const [id, point] of target) {
  assert.equal(point.y, initial.get(id).y);
  if (!allowed.has(id) || [...roots, "ZB-neck"].includes(id)) assert.deepEqual(point, initial.get(id));
}
// Check free space using the actual extents of the node glyphs at the pinch.
function clearance(positions, left, right) {
  const edge = (id, sign) => positions.get(id).x + sign * index.nodeMap.get(id).width / 2;
  return Math.min(...right.map(id => edge(id, -1))) - Math.max(...left.map(id => edge(id, 1)));
}
const atDepth = root => index.subtreeNodes.get(root).filter(id => index.depth.get(id) === 5);
const gap = points => Math.min(clearance(points, atDepth(roots[0]), atDepth("ZB-neck")),
  clearance(points, atDepth("ZB-neck"), atDepth(roots[1])));
const unfitted = new Map(target);
for (const id of middle) unfitted.set(id, initial.get(id));
assert.ok(gap(target) > gap(unfitted) + 10);
assert.ok(next.report.evaluatedCount <= next.session.config.maxCandidateEvaluationsPerEvent);
assert.equal(compare(true, {maxScans: 0}).report.changedIds.length, 0);
assert.equal(compare(true, {maxMovableNodes: 1}).report.changedIds.length, 0);
console.log("Comparison contour layout tests passed.");
