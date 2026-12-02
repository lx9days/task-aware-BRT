import { buildFocusProjection } from "./focusGeometry.js";

const neutral = { dx: 0, dy: 0, scale: 1, opacity: 1 };
const sameIds = (left, right) => left.size === right.size && [...left].every(id => right.has(id));

// Keep display offsets separate from the optimizer's animated coordinates.
export function createFocusDisplay() {
  let focusIds = new Set(), contextIds = new Set();
  let options = { zoom: false, dim: false };
  let offsets = new Map();
  let transition = null;
  return {
    configure(targets, nextOptions, duration) {
      if (options.zoom === nextOptions.zoom && options.dim === nextOptions.dim &&
          sameIds(focusIds, targets.focusIds) && sameIds(contextIds, targets.contextIds)) return;
      focusIds = targets.focusIds;
      contextIds = targets.contextIds;
      options = nextOptions;
      transition = duration ? { from: offsets, start: performance.now(), duration } : null;
    },
    get animating() { return Boolean(transition); },
    project(layout) {
      const active = focusIds.size > 0 && (options.zoom || options.dim);
      if (!active && !transition) { offsets.clear(); return layout; }
      const target = active ? buildFocusProjection(layout, focusIds, contextIds, options) : null;
      const t = transition ? Math.min(1, (performance.now() - transition.start) / transition.duration) : 1;
      const mix = t * t * (3 - 2 * t);
      const next = new Map();
      const nodes = layout.nodes.map(node => {
        const p = target?.get(node.id);
        const dest = p ? { dx: p.x - node.x, dy: p.y - node.y, scale: p.scale, opacity: p.opacity } : neutral;
        const view = { ...dest };
        if (transition && t < 1) {
          const from = transition.from.get(node.id) ?? neutral;
          for (const key of Object.keys(view)) view[key] = from[key] + (dest[key] - from[key]) * mix;
        }
        next.set(node.id, view);
        return { ...node, x: node.x + view.dx, y: node.y + view.dy, viewScale: view.scale, viewOpacity: view.opacity };
      });
      if (t === 1) transition = null;
      offsets = next;
      const byId = new Map(nodes.map(node => [node.id, node]));
      const links = layout.links.map(edge => ({source: byId.get(edge.source.id), target: byId.get(edge.target.id)}));
      return { ...layout, nodes, links };
    }
  };
}
