import assert from "node:assert/strict";
import { fitContourToSlot } from "../contourPacking.js";

// R is anchored between A (leaf) and B (fork). The lower right corner
// of the slot cuts into B, while the same fork fits on the left at depth 2.
const nodes = [
  ["R", 0, ["A", "B"]], ["A", 1, []], ["B", 1, ["C", "D"]],
  ["C", 2, []], ["D", 2, []]
];
const index = {
  nodeMap: new Map(nodes.map(([id, depth, children]) => [id, { id, depth, children, width: 8 }])),
  subtreeNodes: new Map([["R", ["R", "A", "B", "C", "D"]], ["A", ["A"]],
    ["B", ["B", "C", "D"]], ["C", ["C"]], ["D", ["D"]]])
};
const policy = { order: new Map([["R", ["A", "B"]]]), anchor: new Map(), gapExtra: new Map() };
function realize(changes) {
  let order = ["A", "B"], alpha = 0.5;
  let extra = policy.gapExtra.get("A__B") || 0;
  for (const change of changes) {
    assert.equal(change.parentId, "R");
    if (change.type === "reorder") order = change.order;
    if (change.type === "anchor") alpha = change.alpha;
    if (change.type === "gap") extra = change.gapExtra;
  }
  const span = 40 + extra;
  const xs = { R: 0, [order[0]]: -alpha * span, [order[1]]: (1 - alpha) * span };
  xs.C = xs.B - 10;
  xs.D = xs.B + 10;
  return new Map(nodes.map(([id, depth]) => [id, { x: xs[id], y: depth * 100 }]));
}
const slot = new Map([[1, { left: -24, right: 24 }], [2, { left: -40, right: 4 }]]);
const args = { index, policy, walls: slot, positions: realize([]), rootId: "R", realize,
  editableParents: new Set(["R"]) };
const fit = fitContourToSlot(args);
assert.equal(fit.costAfter, 0);
assert.deepEqual(fit.changes, [{ type: "reorder", parentId: "R", order: ["B", "A"] }]);
assert.deepEqual(fit.positions, realize(fit.changes));
assert.deepEqual(args.positions, realize([]));
assert.equal(fitContourToSlot({ ...args, walls: new Map([[2, { left: -50, right: 50 }]]) }), null);
assert.equal(fitContourToSlot({ ...args, editableParents: new Set() }), null);

// An outside neighbor can veto the best reorder. A smaller feasible
// improvement in the original order should still be retained.
const fallback = fitContourToSlot({ ...args,
  accept: (points, changes) => !changes.some(action => action.type === "reorder")
});
assert.ok(fallback && fallback.costAfter > fit.costAfter && fallback.costAfter < fit.costBefore);
assert.deepEqual(fallback.changes.map(action => action.type), ["anchor"]);

for (const constraint of [{ orderPolicy: "fixed" }, { precedence: [["A", "B"]] }]) {
  Object.assign(index.nodeMap.get("R"), constraint);
  const constrained = fitContourToSlot(args);
  assert.ok(!constrained || constrained.changes.every(x => x.type !== "reorder"));
  Object.keys(constraint).forEach(key => delete index.nodeMap.get("R")[key]);
}

// An unchanged order, narrowed gaps and a small anchor shift can suffice.
index.nodeMap.get("R").orderPolicy = "fixed";
policy.gapExtra.set("A__B", 60);
const narrow = fitContourToSlot({ ...args, positions: realize([]),
  walls: new Map([[1, { left: -26, right: 22 }]]) });
assert.ok(narrow.costAfter < 1e-6);
assert.deepEqual(narrow.changes.map(x => x.type), ["gap", "anchor"]);
assert.ok(Math.abs(narrow.changes.at(-1).alpha - 0.55) < 1e-5);

let calls = 0;
const counted = { ...args, realize(changes) { calls++; return realize(changes); } };
fitContourToSlot({ ...counted, maxTrials: 1 });
assert.equal(calls, 1);
fitContourToSlot({ ...counted, canContinue: () => false });
assert.equal(calls, 1);
console.log("Contour packing tests passed.");
