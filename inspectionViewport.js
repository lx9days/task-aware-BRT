// Compute a temporary camera from displayed positions; the layout and the entry
// camera remain untouched so returning from inspection restores the same view.
export function inspectionCamera(nodes, focusIds, { width, height }, camera, { allowMagnify = true } = {}) {
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  let smallestGlyphScale = Infinity;
  for (const node of nodes) {
    if (!focusIds.has(node.id)) continue;
    const glyphScale = node.viewScale ?? 1;
    const radius = node.radius ?? 18;
    // SVG labels use a centered 13-unit font below the circle. Allow one em
    // per character plus the text outline; this also accommodates CJK labels.
    const halfLabel = Array.from(String(node.label ?? node.id)).length * 6.5 + 2;
    const halfWidth = Math.max(radius + 3, halfLabel) * glyphScale;
    left = Math.min(left, node.x - halfWidth);
    right = Math.max(right, node.x + halfWidth);
    top = Math.min(top, node.y - (radius + 3) * glyphScale);
    bottom = Math.max(bottom, node.y + (radius + 23) * glyphScale);
    smallestGlyphScale = Math.min(smallestGlyphScale, glyphScale);
  }
  if (left === Infinity || width <= 0 || height <= 0) {
    return { tx: camera.tx, ty: camera.ty, scale: camera.scale };
  }

  const margin = Math.min(24, width * 0.08, height * 0.08);
  const fit = Math.min((width - 2 * margin) / (right - left), (height - 2 * margin) / (bottom - top));
  let desired = camera.scale;
  const labelPixels = 13 * smallestGlyphScale * camera.scale;
  if (allowMagnify && labelPixels < 10) {
    desired = camera.scale * Math.min(3, 12 / labelPixels);
  }
  const scale = Math.min(fit, desired);

  // Zoom around the subject's previous screen position. Pan only as far as
  // needed to get the whole group (including its labels) inside the viewport.
  function offset(min, max, size, previous) {
    const anchored = previous + (min + max) / 2 * (camera.scale - scale);
    return Math.max(margin - min * scale, Math.min(size - margin - max * scale, anchored));
  }
  return { tx: offset(left, right, width, camera.tx), ty: offset(top, bottom, height, camera.ty), scale };
}
