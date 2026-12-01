import assert from "node:assert/strict";
import { datasets } from "../layout.js";
import { pathPickState } from "../pathControls.js";
import { analyzePaths, pathRouteMembership } from "../pathAnalysis.js";
import { createIncrementalLayoutSession, updateIncrementalLayoutSession } from "../taskAwareLayout.js";

function sessionFor(datasetId) {
  return createIncrementalLayoutSession(datasetId, { optimizeBudgetMs: 5000 });
}

function angleBetween(u, v) {
  return Math.atan2(Math.abs(u.x*v.y-u.y*v.x), u.x*v.x+u.y*v.y);
}

function direction(positions, a, b) {
  return { x: positions.get(b).x - positions.get(a).x, y: positions.get(b).y - positions.get(a).y };
}

function totalTurn(positions, route) {
  return route.slice(2).reduce((sum, id, i) => sum +
    angleBetween(direction(positions, route[i], route[i+1]), direction(positions, route[i+1], id)), 0);
}

// Check the actual geometry, independently of the weighted optimization objective.
function runExample(dataset, mode) {
  const session = sessionFor(dataset);
  const before = new Map(session.target);
  const treeBefore = JSON.stringify(datasets[dataset].root);
  const { task, aware } = updateIncrementalLayoutSession(session, { mode, paths: datasets[dataset].suggestedPaths });
  assert.ok(task.valid, task.summary);
  assert.equal(JSON.stringify(datasets[dataset].root), treeBefore);
  assert.ok(aware.report.changedIds.length > 0);
  for (const [id, pos] of before) {
    assert.equal(session.target.get(id).y, pos.y);
    if (!aware.report.region.movableNodes.has(id) || ["U","U1","U2","U3"].includes(id)) {
      assert.deepEqual(session.target.get(id), pos, "fixed node moved: " + id);
    }
  }
  return { session, before, after: session.target, analysis: task.analysis };
}

{
  const { session, before, after, analysis } = runExample("pathTraceCase", "trace");
  const route = ["S","L","V","A","B","C","T"];
  assert.deepEqual(analysis.paths, [route]);
  assert.equal(analysis.lcaId, "V");
  assert.deepEqual(analyzePaths(session.index, [["T","S"]], "trace").paths, [[...route].reverse()]);
  assert.ok(totalTurn(after,route) < totalTurn(before,route));
}

{
  const { session, before, after, analysis } = runExample("pathRelationCase", "pathRelation");
  assert.equal(analysis.lcaId, "S");
  assert.ok(analysis.sharedSegments.some(s => s.nodes.join() === "S,J,K" && s.pathIndices.length === 3));
  assert.ok(analysis.sharedSegments.some(s => s.nodes.join() === "K,Q" && s.pathIndices.length === 2));
  assert.deepEqual(analysis.junctions.filter(j => j.kind === "split").map(j => j.id).sort(), ["K","Q"]);
  assert.ok(totalTurn(after, ["S","J","K"]) < totalTurn(before, ["S","J","K"]));
  for (const [center, a, b] of [["K","E","Q"],["Q","Y","Z"]]) {
    const opening = pos => angleBetween(direction(pos, center, a), direction(pos, center, b));
    assert.ok(opening(after) > opening(before), "exits did not separate at " + center);
  }
  const contact = analyzePaths(session.index, [["E","Q"],["KS1","KS2"]], "pathRelation");
  assert.equal(contact.sharedSegments.length, 0);
  assert.deepEqual(contact.nodePaths.get("K"), [0, 1]);
  const reversed = analyzePaths(session.index, [["S","X"],["X","S"]], "pathRelation");
  assert.equal(reversed.sharedSegments.length, 1);
  assert.equal(reversed.junctions.length, 0);
  const disjoint = analyzePaths(session.index, [["U","U1"],["K","Q"]], "pathRelation");
  assert.equal(disjoint.lcaId, "R");
  assert.equal(disjoint.sharedSegments.length, 0);
  const invalid = [[["S","S"]], [["?","X"],["S","Z"]], [["S","X"],["S","X"]]];
  for (const paths of invalid) {
    const coords = new Map(session.target);
    assert.equal(updateIncrementalLayoutSession(session,{ mode:"pathRelation",paths }).task.valid, false);
    assert.deepEqual(session.target, coords);
  }
}

{
  const { session, before, after, analysis } = runExample("pathPatternCase","pathPattern");
  assert.deepEqual(analysis.steps.map(s => s.nodes), [0,1,2,3].map(i=>["A"+i,"B"+i,"C"+i]));
  assert.ok(analysis.sideGroups.some(g=>g.roots.join() === "AF,BF,CF"));
  assert.ok(analysis.sideGroups.some(g=>g.roots.join() === "AH,BH,CH"));
  const expectedRoots = [
    ["AF", "BF", "CF", "AG", "BG", "CG", "AK", "CK"],
    ["AH", "BH", "CH", "BK"],
    ["BX"]
  ];
  assert.equal(analysis.sidePatterns.length, expectedRoots.length);
  assert.equal(new Set(analysis.sidePatterns.map(pattern => pattern.className)).size, expectedRoots.length);
  for (const roots of expectedRoots) {
    const pattern = analysis.sidePatterns.find(pattern => pattern.roots.includes(roots[0]));
    assert.ok(pattern?.label, "missing legend entry for " + roots[0]);
    assert.deepEqual([...pattern.roots].sort(), [...roots].sort());
    for (const root of roots) {
      assert.equal(analysis.sideEdges.get(root), pattern.className, "wrong attachment color at " + root);
    }
  }
  // The edges are keyed by their child: no route, inner branch, or unrelated edge gets a pattern.
  assert.deepEqual(new Set(analysis.sideEdges.keys()), new Set(expectedRoots.flat()));
  const stepError = points => analysis.steps.slice(1).reduce((sum,step) => {
    const offsets = step.nodes.map((id, i) => points.get(id).x - points.get(analysis.paths[i][0]).x);
    return sum + offsets.slice(1).reduce((err,x) => err + Math.abs(x-offsets[0]),0);
  },0);
  assert.ok(stepError(after) < stepError(before));
  for (const peer of ["B", "C"]) {
    for (const [side, continuation] of [["F", "1"], ["G", "2"], ["H", "2"]]) {
      const sideOfPath = prefix => Math.sign(after.get(prefix + side).x - after.get(prefix + continuation).x);
      assert.equal(sideOfPath(peer), sideOfPath("A"), peer + side + " sits on the wrong side of the path");
    }
  }
  const unequal = analyzePaths(session.index,[["A0","A3"],["B0","B1"]],"pathPattern");
  assert.deepEqual(unequal.steps.at(-1).nodes, ["A3",null]);
  const reversed = analyzePaths(session.index,[["A3","A0"],["A0","A3"]],"pathPattern");
  assert.ok(reversed.valid);
  const roots = reversed.sidePatterns.flatMap(pattern => pattern.roots);
  assert.deepEqual(roots.sort(), ["AF", "AG", "AH", "AK"]);
  assert.deepEqual(new Set(reversed.sideEdges.keys()), new Set(roots));

  const bare = analyzePaths(session.index, [["AF", "AF1"], ["AF", "AF2"]], "pathPattern");
  assert.ok(bare.valid);
  assert.deepEqual(bare.sidePatterns, []);
  assert.equal(bare.sideEdges.size, 0);
}

{
  // Both G1 branches are whole isomorphic subtrees with shuffled siblings.
  // The two G5 branches have equal per-level counts, heights and leaf counts,
  // yet their internal edges differ. All four are side branches of these paths.
  const index = sessionFor("comparisonCases").index;
  const analysis = analyzePaths(index, [["comparison-root", "G1"], ["comparison-root", "G5"]], "pathPattern");
  for (const id of ["A1", "B1", "A5", "B5"]) assert.ok(analysis.sideEdges.has(id));
  assert.equal(analysis.sideEdges.get("A1"), analysis.sideEdges.get("B1"));
  assert.notEqual(analysis.sideEdges.get("A5"), analysis.sideEdges.get("B5"));
}

// Preview completed rows with their original route indices, even when selected out of order.
{
  const { index } = sessionFor("pathRelationCase");
  const draft = [[null, "Y"], ["S", "X"]];
  const second = pathRouteMembership(index, draft);
  assert.deepEqual(second.nodePaths, new Map(["S", "J", "K", "E", "X"].map(id => [id, [1]])));
  assert.deepEqual(second.edgePaths, new Map(["J", "K", "E", "X"].map(id => [id, [1]])));

  draft[0] = ["S", "Y"];
  const both = pathRouteMembership(index, draft);
  const submitted = analyzePaths(index, draft, "pathPattern");
  assert.deepEqual(both.nodePaths, submitted.nodePaths);
  assert.deepEqual(both.edgePaths, submitted.edgePaths);
  assert.deepEqual(both.edgePaths.get("K"), [0, 1]);
  assert.deepEqual(both.edgePaths.get("Q"), [0]);
  assert.deepEqual(both.edgePaths.get("E"), [1]);

  const skipped = [[null, null], ["S", "?"], ["K", "K"]];
  const empty = pathRouteMembership(index, skipped);
  assert.equal(empty.nodePaths.size, 0);
  assert.equal(empty.edgePaths.size, 0);
  const reverse = pathRouteMembership(index, [["S", "X"], ...skipped, ["S", "X"], ["X", "S"]]);
  for (const ids of [...reverse.nodePaths.values(), ...reverse.edgePaths.values()]) {
    assert.deepEqual(ids, [0, 5]);
  }
  assert.deepEqual(new Set(reverse.edgePaths.keys()), new Set(second.edgePaths.keys()));

  const contact = pathRouteMembership(index, [["E", "Q"], ["KS1", "KS2"]]);
  assert.deepEqual(contact.nodePaths.get("K"), [0, 1]);
  assert.ok([...contact.edgePaths.values()].every(ids => ids.length === 1));
}

// Screen order may differ; both click orders must produce the same directed paths.
{
  const expected = [["A0", "A3"], ["B0", "B3"], ["C0", "C3"]];
  for (const [order, clicks] of [
    ["route", ["A0", "A3", "B0", "B3", "C0", "C3"]],
    ["starts", ["A0", "B0", "C0", "A3", "B3", "C3"]]
  ]) {
    const paths = expected.map(() => [null, null]);
    for (const id of clicks) {
      const { slot, ready } = pathPickState(paths, order);
      assert.equal(ready, false);
      const [row, end] = slot;
      assert.equal(paths[row][end], null);
      paths[row][end] = id;
    }
    assert.deepEqual(paths, expected);
    assert.equal(pathPickState(paths, order).ready, true);
    assert.equal(pathPickState(paths, order).slot, null);
  }

  const partial = [["A0", null], [null, "B3"]];
  assert.deepEqual(pathPickState(partial, "route").slot, [0, 1]);
  assert.deepEqual(pathPickState(partial, "starts").slot, [1, 0]);
  assert.deepEqual(pathPickState(partial, "starts", [1, 1]).slot, [1, 1]);
  assert.deepEqual(partial, [["A0", null], [null, "B3"]]);

  const shared = [["S", "X"], ["S", "Y"]];
  assert.equal(pathPickState(shared, "starts").ready, true);
  assert.deepEqual(pathPickState(shared, "starts", [0, 0]).slot, [0, 0]);
  assert.equal(pathPickState([["S", "X"], ["X", "S"]], "route").ready, true);
  for (const invalid of [[["S", "S"], [null, null]], [["S", "X"], ["S", "X"]]]) {
    const { slot, ready, issue } = pathPickState(invalid, "starts");
    assert.equal(ready, false);
    assert.ok(issue);
    assert.deepEqual(slot, invalid[0][0] === invalid[0][1] ? [0, 1] : [1, 1]);
  }
}

console.log("path analysis tests passed");
