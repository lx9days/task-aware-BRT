import assert from "node:assert/strict";
import { datasets } from "../layout.js";
import { createIncrementalLayoutSession } from "../taskAwareLayout.js";
import { analyzePatternOutliers, analyzePatternSearch, discoverPatternExamples } from "../patternAnalysis.js";

const leaf = [];
const stem = [leaf];
const fork = [leaf, leaf];
const chain = size => size === 1 ? leaf : [chain(size - 1)];

function branch(id, children) {
  return { id, label: id, comparisonKey: id, children: children.map((shape, i) => branch(id + "-" + i, shape)) };
}

function treeIndex(shapes) {
  const datasetId = "__patternAnalysisTest";
  const root = { id: "P", children: shapes.map((shape, i) => branch(String.fromCharCode(65 + i), shape)) };
  datasets[datasetId] = { id: datasetId, root };
  try {
    return createIncrementalLayoutSession(datasetId).index;
  } finally {
    delete datasets[datasetId];
  }
}

// A, B and C have the same unordered shape, D adds one leaf and E is a chain.
const index = treeIndex([[stem, fork], [fork, stem], [stem, fork], [stem, [leaf, leaf, leaf]], chain(6)]);
const search = options => analyzePatternSearch(index, { referenceId: "A", ...options });
assert.deepEqual(search({ kind: "exact" }).hits.map(h => h.id), ["B", "C"]);
const matches = search({ kind: "similar", threshold: 12 / 13 }).hits;
assert.deepEqual(matches.map(h => h.id), ["B", "C", "D"]);
assert.deepEqual(matches.map(h => h.exact), [true, true, false]);
assert.equal(matches[2].similarity, 12 / 13);
assert.deepEqual(search({ kind: "similar", threshold: 1 }).hits, search({ kind: "exact" }).hits);
const all = search({ kind: "similar", threshold: 0 }).hits;
assert.equal(all.length, index.preorder.length - 1);
for (const id of ["P", "A-0", "A-0-0"]) assert.equal(all.find(h => h.id === id).overlapsReference, true);
assert.equal(all.find(h => h.id === "B").overlapsReference, false);
const leaves = index.preorder.filter(id => !index.nodeMap.get(id).children.length);
assert.equal(search({ referenceId: leaves[0] }).hits.length, leaves.length - 1);
assert.equal(search({ referenceId: "P" }).hits.length, 0);
assert.equal(search({ referenceId: "missing" }).valid, false);
assert.equal(search({ kind: "similar", threshold: NaN }).valid, false);

const proposals = discoverPatternExamples(index);
assert.deepEqual(discoverPatternExamples(index, { kind: "similar", threshold: -1 }), []);
assert.deepEqual(discoverPatternExamples(index, { kind: "other" }), []);
assert.ok(proposals.some(p => p.ids.join() === "A,B,C" && p.size === 6));
assert.ok(proposals.every(p => p.size >= 2 && p.ids.length >= 2));
for (const p of discoverPatternExamples(index, { kind: "similar", threshold: 0.8 })) {
  assert.ok(p.similarity >= 0.8);
  assert.ok(search({ referenceId: p.referenceId, kind: "similar", threshold: 0.8 }).hits.some(h => h.id === p.ids[1]));
}

function siblings(index, threshold = 0.8) {
  const result = analyzePatternOutliers(index, { parentId: "P", threshold });
  assert.ok(result.valid);
  assert.equal(result.cohorts.length, 1);
  return result.cohorts[0];
}
const cohort = siblings(index);
assert.deepEqual(cohort.typicalIds, ["A", "B", "C", "D"]);
assert.equal(cohort.referenceId, "A");
assert.equal(cohort.status, "outliers");
assert.deepEqual(cohort.outliers.map(x => x.id), ["E"]);
assert.match(cohort.outliers[0].reason, /高度/);
assert.equal(siblings(index, 0).status, "uniform");
const scan = analyzePatternOutliers(index);
assert.deepEqual(scan.cohorts.map(c => c.parentId), ["P", "D-1"]);
assert.equal(scan.cohorts[1].status, "uniform");
assert.equal(analyzePatternOutliers(index, { parentId: "A" }).cohorts[0].status, "insufficient");
assert.equal(analyzePatternOutliers(index, { parentId: "unknown" }).valid, false);
assert.equal(analyzePatternOutliers(index, { threshold: 1.01 }).valid, false);
assert.deepEqual(analyzePatternOutliers(treeIndex([leaf, leaf])).cohorts, []);

// At equal support, a different choice of reference must never change who is red.
for (const [shapes, threshold, expected] of [
  [[fork, fork, stem, stem], 1, "no-majority"],
  [[2, 3, 4, 6].map(chain), 0.77, "ambiguous"],
  [[fork, fork, fork], 1, "uniform"]
]) {
  const result = siblings(treeIndex(shapes), threshold);
  assert.equal(result.status, expected);
  assert.deepEqual(result.outliers, []);
}

// Shift a terminal edge between two arms while retaining all descriptive counts.
const shapeA = [[stem, leaf], stem];
const shapeB = [fork, [stem]];
const topologyOnly = siblings(treeIndex([shapeA, shapeB, shapeA]), 1);
assert.deepEqual(topologyOnly.outliers.map(x => x.id), ["B"]);
assert.match(topologyOnly.outliers[0].reason, /内部父子连接不同/);

console.log("pattern analysis tests passed");
