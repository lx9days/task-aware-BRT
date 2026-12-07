// A single paint server per tree, shared by all highlighted nodes.
const SVG = "http://www.w3.org/2000/svg";
const gradients = new WeakMap();
const surfaces = new WeakMap();
let nextGradient = 0;

function glazeGradient(svg) {
  const existing = gradients.get(svg);
  if (existing?.defs.parentNode === svg) return existing.id;

  const defs = document.createElementNS(SVG, "defs");
  const gradient = document.createElementNS(SVG, "radialGradient");
  const id = "brt-focus-glaze-" + ++nextGradient;
  gradient.id = id;
  gradient.setAttribute("cx", "34%");
  gradient.setAttribute("cy", "30%");
  gradient.setAttribute("r", "77%");
  // The clear center lets the original selection or task color show through.
  for (const [offset, color, opacity] of [
    ["0%", "#ffffff", "0.82"],
    ["15%", "#ffffff", "0.48"],
    ["39%", "#ffffff", "0.06"],
    ["58%", "#8095ac", "0.04"],
    ["87%", "#354d68", "0.19"],
    ["100%", "#ffffff", "0.12"]
  ]) {
    const stop = document.createElementNS(SVG, "stop");
    stop.setAttribute("offset", offset);
    stop.setAttribute("stop-color", color);
    stop.setAttribute("stop-opacity", opacity);
    gradient.appendChild(stop);
  }
  defs.appendChild(gradient);
  svg.insertBefore(defs, svg.firstChild);
  gradients.set(svg, { defs, id });
  return id;
}

const inspectionRings = new WeakMap();

function updateInspectionRing(group, node) {
  let ring = inspectionRings.get(group);
  if (!group.classList.contains("inspect-anchor") && !group.classList.contains("inspect-peer")) {
    if (ring) {
      ring.remove();
      inspectionRings.delete(group);
    }
    return;
  }
  if (!ring) {
    ring = document.createElementNS(SVG, "ellipse");
    ring.setAttribute("class", "inspection-ring");
    ring.setAttribute("aria-hidden", "true");
    group.prepend(ring);
    inspectionRings.set(group, ring);
  }
  const radius = node.radius + 8;
  ring.setAttribute("rx", radius);
  ring.setAttribute("ry", radius);
}

export function updateFocusSurface(group, node) {
  updateInspectionRing(group, node);
  const strength = Math.max(0, Math.min(1, node.viewGlaze || 0));
  let surface = surfaces.get(group);
  if (!surface) {
    if (!strength) return;
    // Use an ellipse with equal radii: the existing circle is the semantic
    // glyph and stays the sole target of the renderers' circle styles/joins.
    const ellipse = document.createElementNS(SVG, "ellipse");
    ellipse.setAttribute("class", "focus-glaze");
    ellipse.setAttribute("aria-hidden", "true");
    ellipse.setAttribute("fill", "url(#" + glazeGradient(group.ownerSVGElement) + ")");
    group.querySelector("circle").after(ellipse);
    surface = { ellipse, radius: null, strength: null };
    surfaces.set(group, surface);
  }
  if (surface.radius !== node.radius) {
    const radius = Math.max(0, node.radius - 2);
    surface.ellipse.setAttribute("rx", radius);
    surface.ellipse.setAttribute("ry", radius);
    surface.radius = node.radius;
  }
  if (surface.strength !== strength) {
    surface.ellipse.setAttribute("opacity", strength);
    // Modulate the interior only; labels and topology outlines retain contrast.
    const body = group.querySelector("circle");
    if (strength) body.setAttribute("fill-opacity", 1 - 0.22 * strength);
    else body.removeAttribute("fill-opacity");
    surface.strength = strength;
  }
}
