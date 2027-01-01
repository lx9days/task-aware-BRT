import assert from "node:assert/strict";
import { createIncrementalLayoutSession, updateIncrementalLayoutSession } from "../taskAwareLayout.js";
import { selectionGeometry, recognizeStroke, intentFor } from "../gestureSelection.js";
import { analyzePatternOutliers } from "../patternAnalysis.js";

const session = createIncrementalLayoutSession("structuralPatterns");
const { index, baseline } = session;
const camera = { tx: 33, ty: -17, scale: .42 };
const geometry = selectionGeometry(index, baseline.nodes, camera);
const p = id => geometry.points.get(id);
function box(l,t,r,b) {
  return recognizeStroke([{x:l,y:t},{x:r,y:t},{x:r,y:b},{x:l,y:b},{x:l+4,y:t+3}],geometry);
}
const first = box(p("AF1").x-12,p("A").y-15,p("AL").x+12,p("AF1").y+12);
assert.deepEqual(first, {roots:["A"]});
assert.ok(geometry.contour("A").path.endsWith("Z"));
// Miss one leaf, then include one leaf from a neighbouring subtree.
assert.deepEqual(box(p("AF1").x+7,p("A").y-12,p("AL").x+7,p("AF1").y+9),first);
assert.deepEqual(box(p("AF1").x-12,p("A").y-12,p("BL").x+2,p("AF1").y+9),first);
assert.equal(box(10,10,24,24),null);
assert.equal(recognizeStroke([p("A"),p("A")],geometry),null);
assert.equal(recognizeStroke([p("A"),{x:10000,y:20}],geometry),null);
const search = intentFor(index, first);
assert.equal(search.mode,"patternSearch");
const compare = intentFor(index,{roots:["B"]},search);
assert.deepEqual(compare.roots,["A","B"]);
assert.equal(compare.mode,"compare");
assert.ok(intentFor(index,first,compare).error);
const four = intentFor(index,{roots:["X","C"]},compare);
assert.ok(intentFor(index,{ roots:["D"] },four).error);
const siblings = box(p("AF1").x-12,p("A").y-15,p("X").x+10,p("X5").y+12);
assert.deepEqual(siblings.roots,["A","B","X"]);
const group = intentFor(index,siblings,compare);
assert.equal(group.mode,"patternOutlier");
const result = updateIncrementalLayoutSession(session,{ mode: group.mode, ...group.patternOptions });
const [cohort] = result.task.pattern.cohorts;
assert.deepEqual(cohort.typicalIds,["A","B"]);
assert.deepEqual(cohort.outliers.map(o=>o.id),["X"]);
assert.equal(analyzePatternOutliers(index,{parentId:"P",memberIds:["A","B","X1"]}).valid,false);
assert.equal(analyzePatternOutliers(index,{parentId:"P",memberIds:["A","B","B"]}).valid,false);
const line = recognizeStroke([p("AF1"),p("AF"),p("A")],geometry);
assert.deepEqual(line.paths,[["AF1","A"]]);
const trace = intentFor(index,line,compare);
assert.equal(trace.mode,"trace");
assert.equal(intentFor(index,{paths:[["AF2","A"]]},trace).mode,"pathRelation");
assert.equal(intentFor(index,{paths:[["B","BF1"]]},trace).mode,"pathPattern");
assert.ok(intentFor(index,line,trace).error);
console.log("Gesture selection and scoped comparison tests passed.");
