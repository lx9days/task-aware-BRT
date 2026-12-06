const shared = "compare-shared";
const different = "compare-different";

function groupBy(ids, getKey) {
  const groups = new Map();
  for (const id of ids) {
    const key = getKey(id);
    if (key == null) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(id);
  }
  return groups;
}

function matchRoles(index, idsA, idsB) {
  const key = id => index.nodeMap.get(id).comparisonKey;
  const left = groupBy(idsA, key);
  const right = groupBy(idsB, key);
  const pairs = new Map();
  for (const [role, list] of left) {
    const other = right.get(role);
    if (list.length === 1 && other?.length === 1) pairs.set(list[0], other[0]);
  }
  return pairs;
}

function matchShapes(index, idsA, idsB, matches) {
  const children = id => index.nodeMap.get(id).children;
  // Equal signatures mean exact unordered subtree isomorphism. Interning the
  // sorted child signatures also keeps keys short for long chains.
  const signature = new Map(), intern = new Map();
  for (const ids of [idsA, idsB]) {
    for (let i = ids.length - 1; i >= 0; i--) {
      const id = ids[i];
      const key = children(id).map(child => signature.get(child)).sort((x, y) => x - y).join(",");
      if (!intern.has(key)) intern.set(key, intern.size);
      signature.set(id, intern.get(key));
    }
  }
  const shape = id => signature.get(id);
  const pairs = new Map(), used = new Set();
  function bind(a, b) {
    pairs.set(a, b);
    used.add(b);
  }

  // Within corresponding parents, equivalent siblings have interchangeable
  // topology. Source order provides a deterministic tie break.
  function bindExact(a, b) {
    bind(a, b);
    const byShape = groupBy(children(b), shape);
    for (const list of byShape.values()) list.reverse();
    for (const child of children(a)) bindExact(child, byShape.get(shape(child)).pop());
  }
  const rootA = idsA[0], rootB = idsB[0];
  if (shape(rootA) === shape(rootB)) {
    bindExact(rootA, rootB);
    return pairs;
  }
  if (!children(rootA).length || !children(rootB).length) return pairs;
  bind(rootA, rootB);

  // An approximate pair must have a corresponding path to at least one
  // leaf on both sides. Pairing a leaf with a fork by itself is no evidence.
  const supported = new Set();
  for (let i = matches.length - 1; i >= 0; i--) {
    const { a, b } = matches[i];
    if (shape(a) === shape(b) || (children(b).length && children(a).some(id => supported.has(id)))) {
      supported.add(a);
    }
  }
  for (const { a, b } of matches) {
    if (pairs.has(a) || used.has(b) || !supported.has(a)) continue;
    if (pairs.get(index.parent.get(a)) === index.parent.get(b)) {
      if (shape(a) === shape(b)) bindExact(a, b);
      else bind(a, b);
    }
  }
  if (pairs.size === idsA.length || used.size === idsB.length) return pairs;

  // Search for intact structures at different attachment points only in the
  // still-unpaired portions. A matching fan elsewhere must never take a fan
  // away from a corresponding parent that already has a supported match.
  const left = groupBy(idsA, shape), right = groupBy(idsB, shape);
  const bySize = [...left.keys()].sort((a, b) =>
    index.subtreeNodes.get(left.get(b)[0]).length - index.subtreeNodes.get(left.get(a)[0]).length);
  for (const key of bySize) {
    if (!right.has(key) || !children(left.get(key)[0]).length) continue;
    const availableA = left.get(key).filter(id => index.subtreeNodes.get(id).every(n => !pairs.has(n)));
    const availableB = right.get(key).filter(id => index.subtreeNodes.get(id).every(n => !used.has(n)));
    if (availableA.length === 1 && availableB.length === 1) bindExact(availableA[0], availableB[0]);
  }
  if (pairs.size === 1) pairs.clear(); // Root selection alone does not establish a common structure.
  return pairs;
}

// Each manual group compares the first selection against one other selection.
function mapGroup(index, group) {
  if (group.pairs) return group;
  const { rootA, rootB, matches } = group;
  const keyA = index.nodeMap.get(rootA).comparisonKey;
  const keyed = keyA != null && keyA === index.nodeMap.get(rootB).comparisonKey;
  const idsA = index.subtreeNodes.get(rootA), idsB = index.subtreeNodes.get(rootB);
  const pairs = keyed ? matchRoles(index, idsA, idsB) : matchShapes(index, idsA, idsB, matches);
  return { ...group, pairs, basis: keyed ? "role" : "structure" };
}

function commonReference(index, groups) {
  const root = groups[0].rootA;
  return index.subtreeNodes.get(root).filter(id => groups.every(({ rootB, pairs }) => {
    const other = pairs.get(id);
    if (id === root) return other === rootB;
    return other != null && pairs.get(index.parent.get(id)) === index.parent.get(other);
  }));
}

export function prepareLayoutGroups(index, groups) {
  const mapped = groups.map(group => mapGroup(index, group));
  const root = mapped[0].rootA;
  // Preorder lets us keep only the shared skeleton connected to the selected roots.
  // An intact branch attached elsewhere can be highlighted without pulling its
  // nodes toward a different depth or a different parent's children.
  const connected = new Set();
  for (const id of commonReference(index, mapped)) {
    if (id === root || connected.has(index.parent.get(id))) connected.add(id);
  }
  return mapped.map(group => ({
    ...group,
    layoutMatches: [...connected].map(a => ({
      a, b: group.pairs.get(a), rootA: root, rootB: group.rootB,
      relativeDepth: index.depth.get(a) - index.depth.get(root)
    }))
  }));
}

export function compareGroupColors(index, groups) {
  const mapped = groups.map(group => mapGroup(index, group));
  const common = commonReference(index, mapped);
  const nodes = new Map(), edges = new Map(), differentByRoot = new Map();
  function classify(root, commonIds) {
    const ids = index.subtreeNodes.get(root);
    for (const id of ids) {
      const color = commonIds.has(id) ? shared : different;
      // Where selections overlap, a difference from either view takes priority.
      if (nodes.get(id) !== different) nodes.set(id, color);
      if (id !== root && edges.get(id) !== different) edges.set(id, color);
    }
    differentByRoot.set(root, ids.length - commonIds.size);
  }
  classify(mapped[0].rootA, new Set(common));
  for (const { rootB, pairs } of mapped) {
    classify(rootB, new Set(common.map(id => pairs.get(id))));
  }
  const basis = mapped.every(g => g.basis === mapped[0].basis) ? mapped[0].basis : "mixed";
  return { nodes, edges, summary: { basis, differentByRoot } };
}

export function compareSubtreeColors(index, rootA, rootB, structuralMatches) {
  const group = mapGroup(index, { rootA, rootB, matches: structuralMatches });
  const { nodes, edges, summary } = compareGroupColors(index, [group]);
  return { nodes, edges, summary: {
    basis: group.basis, paired: group.pairs.size,
    differentA: summary.differentByRoot.get(rootA), differentB: summary.differentByRoot.get(rootB)
  } };
}
