import assert from "node:assert/strict";
import { test } from "node:test";
import { compareGroupColors, prepareLayoutGroups } from "../comparisonDiff.js";
import { datasets } from "../layout.js";
import { createIncrementalLayoutSession, updateIncrementalLayoutSession } from "../taskAwareLayout.js";

const shared = "compare-shared", different = "compare-different";

function compare(index, roots) {
  const [first, ...others] = roots;
  const groups = prepareLayoutGroups(index, others.map(id => index.structureMatcher.match(first, id)));
  return { ...compareGroupColors(index, groups), groups };
}

function checkBothDirections(index, a, b) {
  const forward = compare(index, [a, b]);
  const backward = compare(index, [b, a]);
  assert.deepEqual(forward.nodes, backward.nodes, "the shared nodes must not depend on selection order");
  assert.deepEqual(forward.edges, backward.edges, "the shared edges must not depend on selection order");
  assert.deepEqual(forward.groups[0].pairs, new Map([...backward.groups[0].pairs].map(([y, x]) => [x, y])));
  return forward;
}

function sharedIds(marks) {
  return new Set([...marks].filter(([, color]) => color === shared).map(([id]) => id));
}

test("pair a direct leaf with a direct leaf when the other root also has a chain", () => {
  const { index } = createIncrementalLayoutSession("multiComparisons");
  const { nodes, edges } = checkBothDirections(index, "A-H", "U");
  assert.deepEqual(sharedIds(nodes), new Set(["A-H", "A-J", "U", "U-U3"]));
  assert.deepEqual(sharedIds(edges), new Set(["A-J", "U-U3"]));
  const three = compare(index, ["A-F", "A-H", "U"]);
  // A-F has interchangeable leaves. Exactly one must serve as the third copy.
  assert.equal(sharedIds(three.edges).size, 3);
  assert.equal(three.edges.get("A-J"), shared);
  assert.equal(three.edges.get("U-U3"), shared);
});

test("the neck and tail share a three-edge path from their roots to leaves", () => {
  const { index } = createIncrementalLayoutSession("shapeZoo");
  const result = checkBothDirections(index, "ZA-neck", "ZA-tail");
  assert.equal(result.groups[0].layoutMatches.length, 4);
  assert.ok(sharedIds(result.edges).size >= 6);
});

test("a lone leaf matches a leaf, while a leaf and an internal root have no supported edge", () => {
  const { index } = createIncrementalLayoutSession("multiComparisons");
  const leaves = checkBothDirections(index, "A-J", "U-U3");
  assert.equal(sharedIds(leaves.nodes).size, 2);
  assert.equal(leaves.edges.size, 0);
  const unequal = checkBothDirections(index, "A-J", "U");
  assert.equal(sharedIds(unequal.nodes).size, 0);
  assert.equal(sharedIds(unequal.edges).size, 0);
});

// Use opaque node IDs unrelated to sibling order or roles, and a constant label.
// Each row has the same motifs, optionally attached one level lower via wrappers.
function forkRows(specs) {
  let serial = 0;
  const node = (...children) => ({ id: "n" + ((++serial * 97) % 997), label: "x", children });
  const rows = specs.map(([count, wrapped]) => {
    const forks = Array.from({ length: count }, () => node(node(), node()));
    const root = node(...forks.map(fork => wrapped ? node(fork) : fork));
    return { root, forks };
  });
  const id = "comparisonForkFixture";
  datasets[id] = { id, root: node(...rows.map(row => row.root)) };
  try {
    return { index: createIncrementalLayoutSession(id).index, rows };
  } finally {
    delete datasets[id];
  }
}

test("two forks at different depths have four common internal edges on each side", () => {
  const { index, rows } = forkRows([[2, false], [2, true]]);
  const { edges } = checkBothDirections(index, rows[0].root.id, rows[1].root.id);
  for (const { forks } of rows) {
    for (const fork of forks) {
      assert.equal(edges.get(fork.id), different, "the fork has a different attachment");
      for (const leaf of fork.children) assert.equal(edges.get(leaf.id), shared);
    }
  }
});

test("all selected rows must contain a copy before its internal edges can be shared", () => {
  for (const counts of [[3, 3, 3], [3, 2, 3], [3, 2, 1, 2], [3, 2, 1, 0]]) {
    const { index, rows } = forkRows(counts.map((count, i) => [count, i % 2 === 1]));
    const roots = rows.map(row => row.root.id);
    const baseline = compare(index, roots);
    // Exercise each possible first selection as the layout reference.
    for (let i = 0; i < rows.length; i++) {
      const order = [...roots.slice(i), ...roots.slice(0, i)];
      const { nodes, edges } = compare(index, order);
      assert.deepEqual(nodes, baseline.nodes);
      assert.deepEqual(edges, baseline.edges);
      for (const { forks } of rows) {
        const whole = forks.filter(fork => fork.children.every(leaf => edges.get(leaf.id) === shared));
        assert.equal(whole.length, Math.min(...counts), "wrong shared multiplicity for " + counts);
        for (const fork of forks) {
          assert.equal(edges.get(fork.children[0].id), edges.get(fork.children[1].id), "half-colored intact fork");
        }
      }
    }
  }
});

test("equivalent leaves use sibling order even when names suggest a different order", () => {
  const id = "comparisonLeafFixture";
  const leaf = key => ({ id: key, label: "x", children: [] });
  const first = { id: "r1", children: ["z", "q", "a"].map(leaf) };
  const second = { id: "r2", children: ["p", "b"].map(leaf) };
  datasets[id] = { id, root: { id: "r", children: [first, second] } };
  try {
    const { index } = createIncrementalLayoutSession(id);
    const { nodes, edges } = checkBothDirections(index, first.id, second.id);
    assert.deepEqual(sharedIds(edges), new Set(["z", "q", "p", "b"]));
    assert.equal(nodes.get("a"), different);
  } finally {
    delete datasets[id];
  }
});

test("a shared internal root requires a continuation to leaves in every tree", () => {
  // A-F and A-P have a direct leaf. The shortest path from C-H to a leaf
  // has two edges. Pairwise evidence alone cannot make all three roots shared.
  const { index } = createIncrementalLayoutSession("multiComparisons");
  const roots = ["A-F", "A-P", "C-H"];
  const result = compare(index, roots);
  for (const root of roots) assert.equal(result.nodes.get(root), different);
  for (const group of result.groups) assert.equal(group.layoutMatches.length, 0);
});

test("a common leaf depth provides a path even when pairwise best branches disagree", () => {
  let serial = 0;
  const node = (...children) => ({ id: String(++serial), children });
  const a = node(node(), node(node(), node(node())));
  const b = node(node(node()), node(node(), node()));
  const c = node(node(node()), node(node(node())));
  // All three have a leaf at depth two. Their other arms compete with this
  // match in the pairwise assignments, and cannot reach the same leaf depth.
  const id = "comparisonPathWitness";
  datasets[id] = { id, root: node(a, b, c) };
  try {
    const { index } = createIncrementalLayoutSession(id);
    const roots = [a.id, b.id, c.id];
    for (const order of [roots, [b.id, a.id, c.id], [c.id, b.id, a.id]]) {
      for (const group of compare(index, order).groups) {
        assert.equal(group.layoutMatches.length, 3);
      }
    }
  } finally {
    delete datasets[id];
  }
});

// A tree is represented by its ordered list of children. A nonempty forest
// decomposes into its first tree (root + children) and its remaining trees.
function smallTreeShapes(maxNodes) {
  const forests = [[[]]];
  for (let size = 1; size < maxNodes; size++) {
    const next = [];
    for (let first = 1; first <= size; first++) {
      for (const children of forests[first - 1]) {
        for (const rest of forests[size - first]) next.push([children, ...rest]);
      }
    }
    forests.push(next);
  }
  return forests.flat();
}

// Independent oracle: either skip the next child or pair it with each unused
// peer in turn. No scoring, signatures, or assignment code from the solver.
function rootedSize(left, right) {
  if (!left.length || !right.length) return Number(left.length === right.length);
  function childrenSize(i, remaining) {
    if (i === left.length) return 0;
    let best = childrenSize(i + 1, remaining);
    remaining.forEach((peer, j) => {
      const size = rootedSize(left[i], peer);
      const others = remaining.filter((_, k) => k !== j);
      best = Math.max(best, size + childrenSize(i + 1, others));
    });
    return best;
  }
  const children = childrenSize(0, right);
  return children ? 1 + children : 0;
}

test("all ordered tree shapes through five nodes attain the best leaf-supported rooted match", () => {
  const shapes = smallTreeShapes(5);
  assert.equal(shapes.length, 23);
  let serial = 0;
  const make = children => ({ id: String(++serial), children: children.map(make) });
  const left = shapes.map(make), right = shapes.map(make);
  const id = "smallComparisonOracle";
  datasets[id] = { id, root: { id: "all", children: [...left, ...right] } };
  try {
    const { index } = createIncrementalLayoutSession(id);
    for (const [i, a] of shapes.entries()) {
      for (const [j, b] of shapes.entries()) {
        const result = compare(index, [left[i].id, right[j].id]);
        assert.equal(result.groups[0].layoutMatches.length, rootedSize(a, b),
          "nonoptimal rooted match for " + JSON.stringify([a, b]));
      }
    }
  } finally {
    delete datasets[id];
  }
});

test("automatic comparison places only correspondences supported by its displayed colors", () => {
  const session = createIncrementalLayoutSession("shapeZoo");
  const { task } = updateIncrementalLayoutSession(session, { mode: "compare", autoCompare: true });
  assert.ok(task.compare.groups.length > 1);
  for (const group of task.compare.groups) {
    const {nodes, edges} = compareGroupColors(session.index, [group]);
    for (const {a, b, relativeDepth} of group.layoutMatches) {
      assert.equal(nodes.get(a), shared);
      assert.equal(nodes.get(b), shared);
      if (relativeDepth > 0) {
        assert.equal(edges.get(a), shared);
        assert.equal(edges.get(b), shared);
      }
    }
  }
});
