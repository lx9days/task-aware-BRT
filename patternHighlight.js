// Search colouring and attention share the same set of visible occurrences.
export function buildSearchHighlight(index, pattern) {
  const nodeClasses = new Map(), edgeClasses = new Map();
  if (!pattern?.valid) return { nodeClasses, edgeClasses };

  const roots = new Map();
  if (pattern.discovery) {
    for (const group of pattern.examples) {
      for (const root of group.ids) roots.set(root, "pattern-candidate");
    }
  } else {
    roots.set(pattern.referenceId, "pattern-reference");
    for (const hit of pattern.hits) {
      roots.set(hit.id, hit.exact ? "pattern-exact" : "pattern-similar");
    }
  }
  if (roots.size) {
    const scopes = new Map();
    for (const id of index.preorder) {
      const parentColor = scopes.get(index.parent.get(id));
      // A nested hit owns its subtree. Its incoming edge belongs to its parent.
      if (parentColor) edgeClasses.set(id, parentColor);
      const rootColor = roots.get(id);
      const color = rootColor ?? parentColor;
      if (color) {
        scopes.set(id, color);
        nodeClasses.set(id, rootColor ? color + " pattern-root" : color);
      }
    }
  }
  return { nodeClasses, edgeClasses };
}
