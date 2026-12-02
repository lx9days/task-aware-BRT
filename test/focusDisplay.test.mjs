import assert from "node:assert/strict";
import { mock } from "node:test";
import { createFocusDisplay } from "../focusDisplay.js";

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

console.log("Focus display transition tests passed.");
