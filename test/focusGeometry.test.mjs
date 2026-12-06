import assert from "node:assert/strict";
import { buildFocusProjection } from "../focusGeometry.js";

const node = (id, x, y) => ({ id, x, y, radius: 18 });
const nodes = [
  node("r", 350, 0),
  node("a", 100, 100), node("a1", 130, 200),
  node("b", 600, 100), node("b1", 630, 200),
  node("u", 300, 100), node("u1", 370, 200), node("u2", 380, 350)
];
const byId = new Map(nodes.map(n => [n.id, n]));
const links = [["r","a"], ["a","a1"], ["r","b"], ["b","b1"], ["r","u"], ["u","u1"], ["u1","u2"]]
  .map(([a,b]) => ({ source: byId.get(a), target: byId.get(b) }));
const layout = { nodes, links };
const original = structuredClone(layout);
const focus = new Set(["a", "a1", "b", "b1"]), context = new Set(["r"]);
const projection = options => buildFocusProjection(layout, focus, context, options);
const delta = (map, a, b, axis) => map.get(b)[axis] - map.get(a)[axis];
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`);

const zoomed = projection({ zoom: true });
const gain = zoomed.get("a").scale;
assert.ok(gain > 1.1 && zoomed.get("u").scale < 1);
for (const [from, to] of [["a","a1"], ["b","b1"]]) {
  for (const axis of ["x","y"]) close(delta(zoomed, from, to, axis), gain * delta(byId, from, to, axis));
}
assert.ok(delta(zoomed, "u","u1","x") < delta(byId, "u","u1","x")); // Gap between independent foci compresses.
for (const p of zoomed.values()) assert.equal(p.opacity, 1);
const dimmed = projection({ dim: true });
for (const n of nodes) {
  const p = dimmed.get(n.id);
  assert.deepEqual([p.x,p.y,p.scale], [n.x,n.y,1]);
}
assert.equal(dimmed.get("a").opacity, 1);
assert.ok(dimmed.get("r").opacity < 1 && dimmed.get("r").opacity > dimmed.get("u").opacity);
assert.ok(dimmed.get("u").opacity > dimmed.get("u1").opacity);
assert.ok(dimmed.get("u1").opacity > dimmed.get("u2").opacity);
const both = projection({ dim:true, zoom:true });
for (const n of nodes) assert.deepEqual(both.get(n.id), {...zoomed.get(n.id), opacity:dimmed.get(n.id).opacity});
for (const opts of [{}, {zoom:true, dim:true}]) {
  const restored = buildFocusProjection(layout, ["no-such-node"], context, opts);
  for (const n of nodes) assert.deepEqual(restored.get(n.id), {x:n.x, y:n.y, scale:1, opacity:1});
}
assert.deepEqual(buildFocusProjection({nodes:[]}, [], [], { zoom:true, dim:true }), new Map());
const only = buildFocusProjection({nodes:[nodes[0]]}, ["r"], [], {zoom:true}).get("r");
assert.deepEqual([only.x, only.y], [nodes[0].x, nodes[0].y]);
assert.ok(only.scale > 1);
for (const how of [new Set(["a1"]), focus, new Set(byId.keys())]) {
  const map = buildFocusProjection(layout, how, context, {zoom:true});
  for (const axis of ["x","y"]) {
    const sorted = nodes.slice().sort((a,b) => a[axis]-b[axis]);
    for (let i = 1; i < sorted.length; i++) {
      assert.equal(Math.sign(delta(map,sorted[i-1].id,sorted[i].id,axis)),
        Math.sign(sorted[i][axis]-sorted[i-1][axis]));
    }
  }
}
assert.deepEqual(layout, original);
// Magnifying B at the full requested gain used to cover the oblique A→C
// edge. Keep some magnification, with enough room for the visible circle.
{
  const r = node("R", 10, -100), a = node("A", 0, 0), b = node("B", 85, 0);
  const c = node("C", 350, 100), d = node("D", 550, 200);
  const tree = {nodes: [r, a, b, c, d],
    links: [[r, a], [r, b], [a, c], [c, d]].map(([source, target]) => ({source, target}))};
  const p = buildFocusProjection(tree, ["B"], [], {zoom: true, dim: true});
  const start = p.get("A"), end = p.get("C"), center = p.get("B");
  const dx = end.x - start.x, dy = end.y - start.y;
  const distance = Math.abs(dx * (start.y - center.y) - dy * (start.x - center.x)) / Math.hypot(dx, dy);
  assert.ok(center.scale > 1.1);
  assert.ok(distance >= (b.radius + 2) * center.scale - 1e-5);
}
console.log("Focus projection tests passed.");
