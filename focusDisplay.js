import { backgroundDistances, buildFocusProjection } from "./focusGeometry.js?v=comparison-rules-3";

const neutral = { dx: 0, dy: 0, scale: 1, opacity: 1, glaze: 0 };
const sameIds = (left, right) => left.size === right.size && [...left].every(id => right.has(id));

// All nodes share the same travel curve, so their relative order stays intact.
// A focus brightens first; peripheral branches fade a little later.
function ease(progress, start, end) {
  const t = Math.max(0, Math.min(1, (progress - start) / (end - start)));
  return t * t * (3 - 2 * t);
}

function mix(a, b, amount) { return a + (b - a) * amount; }

// Keep display offsets separate from the optimizer's animated coordinates.
export function createFocusDisplay() {
  let focusIds = new Set(), contextIds = new Set();
  let options = { zoom: false, dim: false };
  let offsets = new Map();
  let distances;
  let transition = null;
  return {
    configure(targets, nextOptions, duration) {
      if (options.zoom === nextOptions.zoom && options.dim === nextOptions.dim &&
          sameIds(focusIds, targets.focusIds) && sameIds(contextIds, targets.contextIds)) return;
      focusIds = targets.focusIds;
      contextIds = targets.contextIds;
      options = nextOptions;
      distances = undefined;
      transition = duration ? { from: offsets, start: performance.now(), duration } : null;
    },
    get animating() { return Boolean(transition); },
    project(layout) {
      const active = focusIds.size > 0 && (options.zoom || options.dim);
      if (!active && !transition) { offsets.clear(); return layout; }
      if (active && options.dim) distances ??= backgroundDistances(layout.links, focusIds);
      const target = active ? buildFocusProjection(layout, focusIds, contextIds, options, distances) : null;
      const t = transition ? Math.min(1, (performance.now() - transition.start) / transition.duration) : 1;
      const travel = ease(t, 0, 0.94);
      const reveal = ease(t, 0, 0.68);
      const recede = ease(t, 0.16, 1);
      const next = new Map();
      const nodes = layout.nodes.map(node => {
        const p = target?.get(node.id);
        const dest = p ? {
          dx: p.x - node.x, dy: p.y - node.y, scale: p.scale,
          opacity: p.opacity, glaze: focusIds.has(node.id) ? 1 : 0
        } : neutral;
        const view = { ...dest };
        if (transition && t < 1) {
          const from = transition.from.get(node.id) ?? neutral;
          view.dx = mix(from.dx, dest.dx, travel);
          view.dy = mix(from.dy, dest.dy, travel);
          view.scale = mix(from.scale, dest.scale, travel);
          view.opacity = mix(from.opacity, dest.opacity, dest.opacity >= from.opacity ? reveal : recede);
          view.glaze = mix(from.glaze, dest.glaze, dest.glaze >= from.glaze ? reveal : recede);
        }
        next.set(node.id, view);
        return { ...node, x: node.x + view.dx, y: node.y + view.dy, viewScale: view.scale, viewOpacity: view.opacity, viewGlaze: view.glaze };
      });
      if (t === 1) transition = null;
      offsets = next;
      const byId = new Map(nodes.map(node => [node.id, node]));
      const links = layout.links.map(edge => ({source: byId.get(edge.source.id), target: byId.get(edge.target.id)}));
      return { ...layout, nodes, links };
    }
  };
}
