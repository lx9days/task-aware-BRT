// Maximum-weight child assignment. Dummy rows/columns represent unmatched branches.
function assignment(weights) {
  const n = Math.max(weights.length, weights[0]?.length || 0);
  const u = Array(n + 1).fill(0), v = Array(n + 1).fill(0);
  const p = Array(n + 1).fill(0), way = Array(n + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const min = Array(n + 1).fill(Infinity), used = Array(n + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0];
      let delta = Infinity, j1 = 0;
      for (let j = 1; j <= n; j++) if (!used[j]) {
        const cost = -(weights[i0 - 1]?.[j - 1] || 0) - u[i0] - v[j];
        if (cost < min[j]) { min[j] = cost; way[j] = j0; }
        if (min[j] < delta) { delta = min[j]; j1 = j; }
      }
      for (let j = 0; j <= n; j++) {
        if (used[j]) { u[p[j]] += delta; v[j] -= delta; } else min[j] -= delta;
      }
      j0 = j1;
    } while (p[j0]);
    do { const next = way[j0]; p[j0] = p[next]; j0 = next; } while (j0);
  }
  return p.slice(1).flatMap((row, col) => row && weights[row - 1]?.[col] > 0 ? [[row - 1, col]] : []);
}

export function createStructureMatcher(index) {
  const cache = new Map();
  function solve(a, b) {
    const key = JSON.stringify([a, b]);
    if (cache.has(key)) return cache.get(key);
    const ac = index.nodeMap.get(a).children, bc = index.nodeMap.get(b).children;
    const weights = ac.map(x => bc.map(y => solve(x, y).count));
    const pairs = assignment(weights).map(([i, j]) => [ac[i], bc[j]]);
    const result = { count: 1 + pairs.reduce((sum, [x, y]) => sum + solve(x, y).count, 0), pairs };
    cache.set(key, result);
    return result;
  }
  function match(a, b) {
    const matches = [];
    function visit(x, y, depth) {
      matches.push({ a: x, b: y, relativeDepth: depth, rootA: a, rootB: b });
      solve(x, y).pairs.forEach(([c, d]) => visit(c, d, depth + 1));
    }
    visit(a, b, 0);
    return { rootA: a, rootB: b, matches,
      similarity: 2 * matches.length / (index.subtreeNodes.get(a).length + index.subtreeNodes.get(b).length) };
  }
  function detect(threshold = 0.7, minNodes = 4) {
    const candidates = [];
    const ids = index.preorder.filter(id => index.subtreeNodes.get(id).length >= minNodes);
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      const a = ids[i], b = ids[j];
      const [as, ae] = index.subtreeRange.get(a), [bs, be] = index.subtreeRange.get(b);
      if ((as <= bs && bs <= ae) || (bs <= as && as <= be)) continue;
      const count = solve(a, b).count;
      const similarity = 2 * count / (index.subtreeNodes.get(a).length + index.subtreeNodes.get(b).length);
      if (count >= minNodes && similarity >= threshold) candidates.push({ a, b, count, similarity });
    }
    candidates.sort((a, b) => b.count - a.count || b.similarity - a.similarity || a.a.localeCompare(b.a) || a.b.localeCompare(b.b));
    const occupied = new Set(), groups = [];
    for (const candidate of candidates) {
      const nodes = [...index.subtreeNodes.get(candidate.a), ...index.subtreeNodes.get(candidate.b)];
      if (nodes.some(id => occupied.has(id))) continue;
      groups.push(match(candidate.a, candidate.b));
      nodes.forEach(id => occupied.add(id));
    }
    return groups;
  }
  return { match, detect };
}

export { assignment as maximumWeightAssignment };
