import assert from "node:assert/strict";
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
  for (const id of [...expected, ...compare.index.subtreeNodes.get("U")]) assert.ok(extra.focusIds.has(id));
  const empty = resolveFocusTargets(compare.index, { mode: "trace", task });
  assert.equal(empty.focusIds.size + empty.contextIds.size, 0);
  expectOnly(resolveFocusTargets(compare.index, { inspectId: "B" }).focusIds, compare.index.subtreeNodes.get("B"));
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
      assert.ok(!focusIds.has("BX"));
      assert.ok(!focusIds.has("U"));
    }
    // The additional B-side leaf belongs to the comparison just as the shared forks do.
    assert.ok(targets("C2").focusIds.has("BX"));
  }
}

const patterns = createIncrementalLayoutSession("structuralPatterns");
for (const mode of ["patternSearch", "patternOutlier"]) {
  expectOnly(resolveFocusTargets(patterns.index, {mode, patternNode: "P"}).focusIds, []);
}
{
  const mode = "patternSearch";
  const { task } = updateIncrementalLayoutSession(patterns, { mode, referenceId: "A", kind: "similar", threshold: 0.8 });
  const overview = resolveFocusTargets(patterns.index, { mode, task });
  expectOnly(overview.focusIds, patterns.index.subtreeNodes.get("A"));
  for (const id of ["B", "C", "D"]) assert.ok(overview.contextIds.has(id));
  const candidate = resolveFocusTargets(patterns.index, { mode, task, inspectId: patterns.index.subtreeNodes.get("D").at(-1) });
  expectOnly(candidate.focusIds, ["A", "D"].flatMap(id => patterns.index.subtreeNodes.get(id)));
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
