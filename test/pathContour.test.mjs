import assert from "node:assert/strict";
import { datasets } from "../layout.js";
import { createIncrementalLayoutSession, updateIncrementalLayoutSession } from "../taskAwareLayout.js";

function run(dataset, mode, paths, fitContours) {
  const session = createIncrementalLayoutSession(dataset, { optimizeBudgetMs: 5000 });
  const { aware } = updateIncrementalLayoutSession(session, { mode, paths, fitContours });
  const { region, evaluatedCount } = aware.report;
  assert.ok(evaluatedCount <= session.config.maxCandidateEvaluationsPerEvent);
  for (const id of [...region.fixedBoundaryNodes, ...region.blockRoots]) {
    assert.deepEqual(session.initial.get(id), session.target.get(id), 'moved boundary ' + id);
  }
  for (const n of aware.nodes) {
    assert.equal(n.y, session.initial.get(n.id).y);
    assert.deepEqual([...n.childIds].sort(), [...session.index.nodeMap.get(n.id).children].sort());
  }
  return { session, aware };
}

function turn(points, route) {
  let sum = 0;
  for (let i = 2; i < route.length; i++) {
    const [p, q, r] = route.slice(i - 2, i + 1).map(id => points.get(id));
    const ux = q.x - p.x, uy = q.y - p.y, vx = r.x - q.x, vy = r.y - q.y;
    sum += Math.atan2(Math.abs(ux * vy - uy * vx), ux * vx + uy * vy);
  }
  return sum;
}

const examples = [
  ["pathPattern", [["Z", "ZA-hornnn"], ["Z-right", "Z-antenna" + "n".repeat(6)]]],
  ["trace", [["ZA", "ZA-tip-2"]]],
  ["pathRelation", [["Z", "ZA-c3-1"], ["Z", "Z-wing-3"]]]
];
for (const [mode, paths] of examples) {
  const before = run("shapeZoo", mode, paths, false);
  const after = run("shapeZoo", mode, paths, true);
  const action = after.aware.report.acceptedActions.find(a => a.family === "contour");
  assert.ok(action?.fitted.length, mode + " did not reshape any flank");
  // Detect a changed outline, independently of a translation of the whole flank.
  assert.ok(action.fitted.some(root => after.session.index.subtreeNodes.get(root).some(id => {
    const offset = session => session.target.get(id).x - session.target.get(root).x;
    return Math.abs(offset(after.session) - offset(before.session)) > 1;
  })));
  const routes = after.aware.task.analysis.paths;
  const total = points => routes.reduce((sum, route) => sum + turn(points, route), 0);
  assert.ok(total(after.session.target) < total(before.session.target) - 1e-4, mode + " route still bent");
  if (mode === "pathPattern") {
    for (const p of routes) assert.ok(turn(after.session.target, p) < 1e-6);
    assert.ok(after.aware.metrics.taskByFamily.stepOffset <= before.aware.metrics.taskByFamily.stepOffset);
  }
  if (mode === "pathRelation") {
    assert.ok(after.aware.metrics.taskByFamily.separation <= before.aware.metrics.taskByFamily.separation);
  }
}

// Preserve the comparator's already-matched side ordering when different path
// blocks cannot be packed vertically without crossing one another.
const paths = datasets.pathPatternCase.suggestedPaths;
const aligned = run("pathPatternCase", "pathPattern", paths, true);
assert.equal(aligned.aware.metrics.taskByFamily.ordering, 0);
const side = (prefix, child, continuation) => Math.sign(aligned.session.target.get(prefix + child).x -
  aligned.session.target.get(prefix + continuation).x);
for (const prefix of ["B", "C"]) {
  for (const [child, next] of [["F", "1"], ["G", "2"], ["H", "2"]]) {
    assert.equal(side(prefix, child, next), side("A", child, next));
  }
}
console.log("Path contour tests passed.");
