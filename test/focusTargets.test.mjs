import assert from "node:assert/strict";
import { buildSearchHighlight } from "../patternHighlight.js";
import { resolveFocusTargets } from "../focusTargets.js";
import { createIncrementalLayoutSession, updateIncrementalLayoutSession } from "../taskAwareLayout.js";
import { datasets } from "../layout.js";

function expectOnly(actual, ids) {
  assert.deepEqual(actual, new Set(ids));
}

const compare = createIncrementalLayoutSession("multiComparisons");
{
  const roots = ["A", "B", "C", "D"];
  const expected = roots.flatMap(root => compare.index.subtreeNodes.get(root));
  const { task } = updateIncrementalLayoutSession(compare, { mode: "compare", rootIds: roots });
  for (const options of [{ task }, { task, inspectId: "C" }]) {
    const { focusIds, contextIds } = resolveFocusTargets(compare.index, { mode: "compare", ...options });
    expectOnly(focusIds, expected);
    assert.ok(contextIds.has(compare.index.rootId));
    assert.ok(!contextIds.has("U"));
    assert.ok([...contextIds].every(id => !focusIds.has(id)));
  }
  for (const draft of [["A"], roots]) {
    expectOnly(resolveFocusTargets(compare.index, { mode: "compare", compareRoots: draft }).focusIds, []);
    expectOnly(resolveFocusTargets(compare.index, { mode: "compare", task, compareRoots: ["U"] }).focusIds, expected);
  }
  const extra = resolveFocusTargets(compare.index, { mode: "compare", task, inspectId: "U" });
  expectOnly(extra.focusIds, compare.index.subtreeNodes.get("U"));
  assert.ok(expected.every(id => extra.contextIds.has(id)));
  const partial = resolveFocusTargets(compare.index, { mode: "compare", task, inspectId: "B-P" });
  expectOnly(partial.focusIds, ["A-P", "B-P", "C-P"].flatMap(id => compare.index.subtreeNodes.get(id)));
  expectOnly(partial.peerIds, ["A-P", "C-P"]);
  const unique = resolveFocusTargets(compare.index, { mode: "compare", task, inspectId: "D-X" });
  expectOnly(unique.focusIds, compare.index.subtreeNodes.get("D-X"));
  assert.match(unique.description, /未找到对应/);
  assert.equal(unique.peerIds.size, 0);
  const empty = resolveFocusTargets(compare.index, { mode: "trace", task });
  assert.equal(empty.focusIds.size + empty.contextIds.size, 0);
  expectOnly(resolveFocusTargets(compare.index, { inspectId: "B" }).focusIds, compare.index.subtreeNodes.get("B"));
}

{
  const session = createIncrementalLayoutSession("shapeZoo");
  const mode = "compare";
  const run = options => updateIncrementalLayoutSession(session, { mode, ...options }).task;
  const inspected = (task, inspectId) => resolveFocusTargets(session.index, { mode, task, inspectId });
  const task = run({rootIds: ["ZB", "ZC"]});
  const branch = inspected(task, "ZC-c3");
  expectOnly(branch.peerIds, ["ZB-c1"]);
  expectOnly(branch.focusIds, ["ZB-c1", "ZC-c3"].flatMap(id => session.index.subtreeNodes.get(id)));
  const overlap = inspected(run({rootIds: ["ZB", "ZB-c1"]}), "ZB-c1");
  expectOnly(overlap.peerIds, []);
  assert.match(overlap.description, /重叠/);
  const auto = run({ autoCompare: true });
  assert.ok(auto.compare.groups.length > 1);
  for (const {rootA, rootB} of auto.compare.groups) {
    expectOnly(inspected(auto, rootB).peerIds, [rootA]);
  }
}

for (const [mode, dataset] of [["trace", "pathTraceCase"], ["pathRelation", "pathRelationCase"], ["pathPattern", "pathPatternCase"]]) {
  const session = createIncrementalLayoutSession(dataset);
  const pathPairs = datasets[dataset].suggestedPaths;
  const { task } = updateIncrementalLayoutSession(session, { mode, paths: pathPairs });
  const targets = inspectId => resolveFocusTargets(session.index, { task, mode, inspectId });
  const draft = resolveFocusTargets(session.index, { mode, pathPairs: [pathPairs[0], ["U", null]] });
  expectOnly(draft.focusIds, []);
  expectOnly(resolveFocusTargets(session.index, { mode, pathPairs }).focusIds, []);
  expectOnly(resolveFocusTargets(session.index, { mode, task, pathPairs: [["U", null]] }).focusIds, targets().focusIds);
  if (mode === "trace") {
    expectOnly(targets().focusIds, task.analysis.paths[0]);
    const focused = targets("V");
    expectOnly(focused.focusIds, ["L", "V", "A"]);
    assert.ok(focused.contextIds.has("T"));
    const outside = targets("U");
    expectOnly(outside.focusIds, session.index.subtreeNodes.get("U"));
    assert.ok(outside.contextIds.has("V"));
  } else if (mode === "pathRelation") {
    const { focusIds, contextIds } = targets();
    for (const id of ["S", "J", "K", "Q", "E", "Y", "Z"]) assert.ok(focusIds.has(id));
    assert.ok(contextIds.has("X"));
    assert.ok(!contextIds.has("U"));
  } else {
    for (const inspectId of ["A1", "BH1"]) {
      const { focusIds, contextIds } = targets(inspectId);
      for (const id of ["A1", "B1", "C1", "AH1", "BG1", "CH1"]) assert.ok(focusIds.has(id));
      assert.ok(contextIds.has("C3"));
      assert.match(targets(inspectId).description, /第 1 步/);
      assert.ok(!focusIds.has("BX"));
      assert.ok(!focusIds.has("U"));
    }
    // The additional B-side leaf belongs to the comparison just as the shared forks do.
    assert.ok(targets("C2").focusIds.has("BX"));
    expectOnly(targets("U").focusIds, session.index.subtreeNodes.get("U"));
  }
}

const patterns = createIncrementalLayoutSession("structuralPatterns");
for (const mode of ["patternSearch", "patternOutlier"]) {
  expectOnly(resolveFocusTargets(patterns.index, {mode, patternNode: "P"}).focusIds, []);
}
{
  const mode = "patternSearch";
  const { task } = updateIncrementalLayoutSession(patterns, { mode, referenceId: "A", kind: "similar", threshold: 0.8 });
  const matches = ["A", "B", "C", "D"].flatMap(id => patterns.index.subtreeNodes.get(id));
  for (const inspectId of [undefined, "D", "DF"]) {
    const targets = resolveFocusTargets(patterns.index, { mode, task, inspectId });
    expectOnly(targets.focusIds, matches);
    assert.ok(targets.contextIds.has("P") && !targets.focusIds.has("U"));
  }
  const highlight = buildSearchHighlight(patterns.index, task.pattern);
  const searched = resolveFocusTargets(patterns.index, { mode, task, inspectId: "DF" });
  expectOnly(searched.peerIds, ["D"]);
  assert.match(searched.description, /近似子树 D/);
  assert.equal(highlight.nodeClasses.get("B"), "pattern-exact pattern-root");
  assert.equal(highlight.nodeClasses.get("DF"), "pattern-similar");
  assert.equal(highlight.edgeClasses.get("DF"), "pattern-similar");
  assert.ok(!highlight.edgeClasses.has("D"));
}
{
  // The two-leaf fork in the default demo occurs eight times including the reference.
  const session = createIncrementalLayoutSession("shapeZoo");
  const mode = "patternSearch";
  const { task } = updateIncrementalLayoutSession(session, { mode, referenceId: "ZA-c1", kind: "exact" });
  const highlight = buildSearchHighlight(session.index, task.pattern);
  const roots = ["ZA-c1", "ZA-eyes", "ZA-tip", "ZB-c3", "ZB-eyes", "ZC-c1", "ZC-eyes", "ZC-tip"];
  const targets = resolveFocusTargets(session.index, { mode, task });
  expectOnly(targets.focusIds, roots.flatMap(root => session.index.subtreeNodes.get(root)));
  expectOnly(new Set(highlight.nodeClasses.keys()), targets.focusIds);
  assert.equal(highlight.edgeClasses.size, 16);
  for (const root of roots) assert.ok(!highlight.edgeClasses.has(root));
}
{
  const mode = "patternSearch";
  const { task } = updateIncrementalLayoutSession(patterns, { mode });
  const highlight = buildSearchHighlight(patterns.index, task.pattern);
  const roots = task.pattern.examples.flatMap(example => example.ids);
  const expected = roots.flatMap(root => patterns.index.subtreeNodes.get(root));
  expectOnly(resolveFocusTargets(patterns.index, { mode, task }).focusIds, expected);
  assert.equal(highlight.nodeClasses.get("AF"), "pattern-candidate pattern-root");
  assert.equal(highlight.edgeClasses.get("AF"), "pattern-candidate");
  assert.ok(!highlight.nodeClasses.has("P"));
}
{
  const mode = "patternSearch";
  const { task } = updateIncrementalLayoutSession(patterns, { mode, referenceId: "A", kind: "similar", threshold: 0.48 });
  const highlight = buildSearchHighlight(patterns.index, task.pattern);
  assert.ok(!task.pattern.alignedIds.includes("AF"));
  assert.equal(highlight.nodeClasses.get("AF"), "pattern-similar pattern-root");
  assert.equal(highlight.edgeClasses.get("AF"), "pattern-reference");
  assert.equal(highlight.edgeClasses.get("AF1"), "pattern-similar");
}
{
  const mode = "patternOutlier";
  const { task } = updateIncrementalLayoutSession(patterns, { mode, parentId: "P", threshold: 0.8 });
  const { focusIds, contextIds } = resolveFocusTargets(patterns.index, { mode, task });
  assert.ok(focusIds.has("X"));
  assert.ok(focusIds.has(task.pattern.cohorts[0].referenceId));
  assert.ok(contextIds.has("D"));
}

console.log("focus target tests passed");
