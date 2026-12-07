import assert from "node:assert/strict";
import { mock } from "node:test";
import { createFocusDisplay } from "../focusDisplay.js";
import { inspectionCamera } from "../inspectionViewport.js";

const nodes = ["A", "B", "C"].map((id, i) => ({ id, x: i * 100, y: 0, radius: 16 }));
const layout = { nodes, links: [] };
const target = id => ({ focusIds: new Set([id]), contextIds: new Set() });
const both = { zoom: true, dim: true };
const view = createFocusDisplay();
let clock = 0;
const now = mock.method(performance, "now", () => clock);
try {
  view.configure(target("A"), both, 500);
  const initial = view.project(layout);
  assert.equal(initial.nodes[0].viewGlaze, 0);
  clock = 50;
  const early = view.project(layout);
  assert.ok(early.nodes[0].viewGlaze > 0 && early.nodes[0].viewGlaze < 1);
  assert.equal(early.nodes[1].viewOpacity, 1, "background waits while focus catches the light");
  clock = 220;
  const mid = view.project(layout);
  assert.ok(mid.nodes[1].viewOpacity < 1);
  view.configure(target("B"), both, 500);
  assert.deepEqual(view.project(layout), mid, "changing focus starts at the last rendered frame");
  clock += 500;
  const settled = view.project(layout);
  assert.deepEqual(settled.nodes.map(n => n.viewGlaze), [0, 1, 0]);
  assert.equal(settled.nodes[1].viewOpacity, 1);
  assert.ok(settled.nodes[0].viewOpacity > 0 && settled.nodes[0].viewOpacity < 0.4);
  assert.equal(settled.nodes[0].viewOpacity, settled.nodes[2].viewOpacity);
  assert.equal(view.animating, false);
  view.configure(target("C"), { zoom: true, dim: false }, 0);
  const instant = view.project(layout);
  assert.deepEqual(instant.nodes.map(n => n.viewOpacity), [1, 1, 1]);
  assert.deepEqual(instant.nodes.map(n => n.viewGlaze), [0, 0, 1]);
  view.configure(target("C"), { zoom: false, dim: false }, 500);
  clock += 500;
  assert.ok(view.project(layout).nodes.every(n => n.viewGlaze === 0));
  assert.equal(view.project(layout), layout);
} finally {
  now.mock.restore();
}

// Inspecting a target that is already in view and legible must not pan or zoom.
const viewport = { width: 600, height: 400 };
const base = { scale: 1, tx: 80, ty: 60 };
const subjects = new Set(["A", "B"]);
assert.deepEqual(inspectionCamera(nodes, subjects, viewport, base), base);
assert.deepEqual(inspectionCamera(nodes, new Set(), viewport, base), base);

const small = { scale: 0.1, tx: 80, ty: 60 };
const enlarged = inspectionCamera(nodes, subjects, viewport, small);
assert.ok(Math.abs(enlarged.scale - 0.3) < 1e-10, "a tiny group can grow by at most three times");
assert.deepEqual(inspectionCamera(nodes, subjects, viewport, small, { allowMagnify: false }), small);

const spread = [
  { id: "A", x: -4000, y: -1600, radius: 20, viewScale: 1.4, label: "较远的第一棵子树" },
  { id: "B", x: 3000, y: 1000, radius: 24, viewScale: 1.5, label: "the other subtree" },
  { id: "outside", x: 50000, y: 10000, radius: 110 }
];
for (const size of [viewport, { width: 28, height: 20 }]) {
  const camera = inspectionCamera(spread, subjects, size, base);
  assert.ok(camera.scale > 0 && camera.scale < base.scale, "both distant sides fit");
  for (const n of spread.slice(0, 2)) {
    const x = n.x * camera.scale + camera.tx, y = n.y * camera.scale + camera.ty;
    const glyph = camera.scale * n.viewScale;
    const halfWidth = Math.max(n.radius + 3, n.label.length * 6.5 + 2) * glyph;
    assert.ok(x - halfWidth > 0 && x + halfWidth < size.width);
    assert.ok(y - n.radius * glyph > 0 && y + (n.radius + 23) * glyph < size.height);
  }
  assert.deepEqual(inspectionCamera(spread.slice(0, 2), subjects, size, base), camera);
}

const panned = inspectionCamera(nodes, subjects, viewport, { ...base, tx: -200 });
assert.equal(panned.scale, base.scale);
assert.equal(panned.ty, base.ty);
assert.ok(panned.tx > 0 && panned.tx < base.tx, "offscreen hits require only the minimum pan");
console.log("Focus display and inspection camera tests passed.");
