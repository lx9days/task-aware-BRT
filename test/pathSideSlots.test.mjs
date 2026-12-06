import assert from "node:assert/strict";
import { createIncrementalLayoutSession, updateIncrementalLayoutSession } from "../taskAwareLayout.js";
import { datasets } from "../layout.js";

function run(dataset, paths, config = {}) {
  const session = createIncrementalLayoutSession(dataset, { optimizeBudgetMs: 5000, ...config });
  const { aware, task } = updateIncrementalLayoutSession(session, { mode: "pathPattern", paths, fitContours: true });
  const before = aware.report.beforeJoint;
  const after = session.target;
  assert.ok(aware.report.evaluatedCount <= session.config.maxCandidateEvaluationsPerEvent);
  if (before) {
    for (const id of task.analysis.nodePaths.keys()) {
      assert.deepEqual(after.get(id), before.get(id), "route vertex moved during side comparison: " + id);
    }
    for (const id of aware.report.region.fixedBoundaryNodes) assert.deepEqual(after.get(id), session.initial.get(id));
  }
  return { session, task, before, after, actions: aware.report.acceptedActions.filter(a => a.family === "pathSideFit") };
}
const offset = (points, node, parent) => points.get(node).x - points.get(parent).x;
const paths = [["Z", "ZA-hornnn"], ["Z-right", "Z-antenna" + "n".repeat(6)]];
{
  const { task, before, after, actions, session } = run("shapeZoo", paths);
  assert.ok(before);
  const a = actions.find(a => a.root === "Z-control");
  assert.equal(a.neighborRoot, "Z-spikes");
  assert.equal(a.matched, false);
  assert.notEqual(task.analysis.sideEdges.get("Z-control"), task.analysis.sideEdges.get("ZB"));
  assert.ok(Math.abs(offset(after, "Z-control", "Z")) + 100 < Math.abs(offset(before, "Z-control", "Z")));
  assert.ok(Math.abs(offset(after, "Z-spikes", "Z-left")) + 80 < Math.abs(offset(before, "Z-spikes", "Z-left")));
  // The six independent stems collectively get shorter. No source/target edge or depth changes.
  const links = ["Z-control", "ZB", "Z-spikes", "ZA-comb", "ZA-tail", "ZA-eyes"];
  const reach = points => links.reduce((sum, id) => sum + Math.abs(offset(points, id, session.index.parent.get(id))), 0);
  assert.ok(reach(after) + 300 < reach(before));
  for (const id of session.index.preorder) assert.equal(after.get(id).y, before.get(id).y);
}
{
  const { before, after, session, actions } = run("pathPatternCase", datasets.pathPatternCase.suggestedPaths);
  for (const [a, b] of [["AG", "BG"], ["AH", "BH"]]) {
    assert.ok(actions.some(edit => edit.root === b && edit.matched));
    const mismatch = points => Math.abs(offset(points, a, "A1") - offset(points, b, "B1"));
    assert.ok(mismatch(before) > 1);
    assert.ok(mismatch(after) < 1e-6);
    for (const id of session.index.subtreeNodes.get(b)) {
      assert.ok(Math.abs(offset(after, id, b) - offset(before, id, b)) < 1e-6);
    }
  }
}
assert.equal(run("shapeZoo", paths, { maxCandidateEvaluationsPerEvent: 0 }).actions.length, 0);
console.log("Joint path-side comparisons passed.");
