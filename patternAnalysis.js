// A layout session keeps the tree topology fixed while coordinates and sibling
// positions change. The interned shapes and their similarity scores survive edits to the layout.
const catalogs = new WeakMap();

export function getShapeCatalog(index) {
  if (catalogs.has(index)) return catalogs.get(index);
  const stats = new Map();
  const signatures = new Map();
  for (let i = index.preorder.length - 1; i >= 0; i--) {
    const id = index.preorder[i];
    const children = index.nodeMap.get(id).children.map(child => stats.get(child));
    const key = children.map(c => c.shape).sort((a, b) => a - b).join(",");
    if (!signatures.has(key)) signatures.set(key, signatures.size);
    stats.set(id, {
      shape: signatures.get(key),
      size: 1 + children.reduce((sum, c) => sum + c.size, 0),
      leaves: children.length ? children.reduce((sum, c) => sum + c.leaves, 0) : 1,
      height: children.reduce((height, c) => Math.max(height, 1 + c.height), 0),
      degree: children.length
    });
  }

  const scores = new Map();
  function similarity(a, b) {
    const left = stats.get(a).shape;
    const right = stats.get(b).shape;
    if (left === right) return 1;
    const key = left < right ? left + "," + right : right + "," + left;
    if (!scores.has(key)) scores.set(key, index.structureMatcher.match(a, b).similarity);
    return scores.get(key);
  }
  const catalog = { stats, similarity };
  catalogs.set(index, catalog);
  return catalog;
}

function groupShapes(ids, stats) {
  const groups = new Map();
  for (const id of ids) {
    const { shape } = stats.get(id);
    if (!groups.has(shape)) groups.set(shape, []);
    groups.get(shape).push(id);
  }
  return [...groups.values()];
}

function validThreshold(value) {
  return Number.isFinite(value) && value >= 0 && value <= 1;
}

export function validatePatternSearchOptions({ kind = "exact", threshold = 0.8 } = {}) {
  if (kind !== "exact" && kind !== "similar") return "请选择相同或相似结构。";
  if (kind === "similar" && !validThreshold(threshold)) return "相似度应在 0 到 1 之间。";
  return "";
}

export function analyzePatternSearch(index, { referenceId, kind = "exact", threshold = 0.8 } = {}) {
  const hits = [];
  const result = { valid: false, referenceId, hits };
  if (!index.nodeMap.has(referenceId)) return { ...result, message: "请选择要查找的参考子树。" };
  const issue = validatePatternSearchOptions({ kind, threshold });
  if (issue) return { ...result, message: issue };

  const { stats, similarity } = getShapeCatalog(index);
  const reference = stats.get(referenceId);
  const [start, end] = index.subtreeRange.get(referenceId);
  for (const id of index.preorder) {
    if (id === referenceId) continue;
    const candidate = stats.get(id);
    const exact = candidate.shape === reference.shape;
    if (!exact && kind === "exact") continue;
    // Even a perfect embedding of the smaller tree cannot exceed this score.
    const upperBound = 2 * Math.min(reference.size, candidate.size) / (reference.size + candidate.size);
    if (kind === "similar" && upperBound < threshold) continue;
    const score = similarity(referenceId, id);
    if (kind === "similar" && score < threshold) continue;
    const [first, last] = index.subtreeRange.get(id);
    hits.push({ id, exact, similarity: score, overlapsReference: first <= end && start <= last });
  }
  hits.sort((a, b) => b.similarity - a.similarity);
  return { ...result, valid: true, message: hits.length ? `找到 ${hits.length} 处匹配。` : "没有找到其他符合条件的子树。" };
}

// These are starting points for a query. Searching from a selected example
// subsequently enumerates every match, including other and nested occurrences.
export function discoverPatternExamples(index, { kind = "exact", threshold = 0.8 } = {}) {
  if (validatePatternSearchOptions({ kind, threshold })) return [];
  const { stats } = getShapeCatalog(index);
  if (kind === "similar") {
    return index.structureMatcher.detect(threshold, 2).map(({ rootA, rootB, similarity }) => ({
      referenceId: rootA, ids: [rootA, rootB], size: stats.get(rootA).size, similarity
    }));
  }
  const nonLeaves = index.preorder.filter(id => stats.get(id).size > 1);
  return groupShapes(nonLeaves, stats)
    .filter(ids => ids.length >= 2)
    .map(ids => ({ referenceId: ids[0], ids, size: stats.get(ids[0]).size, similarity: 1 }))
    .sort((a, b) => b.size - a.size || b.ids.length - a.ids.length);
}

function deviation(reference, candidate) {
  const differences = [];
  for (const [key, label] of [["size", "节点数"], ["leaves", "叶数"], ["height", "高度"], ["degree", "根的分支数"]]) {
    if (reference[key] !== candidate[key]) differences.push(`${label} ${candidate[key]}（参照 ${reference[key]}）`);
  }
  return differences.join("，") || "节点数、叶数、高度和根的分支数相同，内部父子连接不同";
}

function analyzeSiblings(index, catalog, parentId, threshold, memberIds) {
  const ids = memberIds ?? index.nodeMap.get(parentId).children;
  const base = { parentId, referenceId: null, typicalIds: [], outliers: [] };
  if (ids.length < 3) return { ...base, status: "insufficient", message: "至少需要三个直属分支。" };

  const { stats, similarity } = catalog;
  const families = groupShapes(ids, stats);
  // Each candidate's neighborhood contains all siblings above threshold, including
  // itself. Identical copies vote individually but only require one comparison.
  const candidates = families.map(([representative]) => {
    const members = new Set();
    let count = 0, scoreSum = 0;
    for (const family of families) {
      const score = similarity(representative, family[0]);
      if (score < threshold) continue;
      members.add(stats.get(family[0]).shape);
      count += family.length;
      scoreSum += score * family.length;
    }
    return { representative, members, count, scoreSum };
  });
  const maxSupport = candidates.reduce((best, c) => Math.max(best, c.count), 0);
  if (maxSupport * 2 <= ids.length) {
    return { ...base, status: "no-majority", message: "没有一种模式获得超过半数直属分支的支持。" };
  }
  const leaders = candidates.filter(c => c.count === maxSupport);
  const members = leaders[0].members;
  if (leaders.some(c => c.members.size !== members.size || [...c.members].some(shape => !members.has(shape)))) {
    return { ...base, status: "ambiguous", message: "多个常见模式支持数并列，涉及的分支不同，无法确定异常。" };
  }
  // Only break ties after the classification itself is unambiguous.
  const best = leaders.reduce((a, b) => b.scoreSum > a.scoreSum ? b : a);
  const referenceId = best.representative;
  const typicalIds = ids.filter(id => members.has(stats.get(id).shape));
  const outliers = ids.filter(id => !members.has(stats.get(id).shape)).map(id => ({
    id, similarity: similarity(referenceId, id), reason: deviation(stats.get(referenceId), stats.get(id))
  }));
  const message = `${typicalIds.length}/${ids.length} 个分支与参照 ${referenceId} 相似，` +
    (outliers.length ? `${outliers.length} 个分支低于阈值。` : "全部达到阈值。");
  return { parentId, referenceId, typicalIds, outliers, status: outliers.length ? "outliers" : "uniform", message };
}

export function analyzePatternOutliers(index, { parentId = null, threshold = 0.8, memberIds } = {}) {
  const empty = { valid: false, cohorts: [] };
  if (!validThreshold(threshold)) return { ...empty, message: "相似度应在 0 到 1 之间。" };
  if (parentId != null && !index.nodeMap.has(parentId)) return { ...empty, message: "所选父节点不存在。" };
  if (memberIds != null && (parentId == null || !Array.isArray(memberIds) ||
      new Set(memberIds).size !== memberIds.length || memberIds.some(id => index.parent.get(id) !== parentId))) {
    return { ...empty, message: "请选择同一父节点下的不同分支。" };
  }
  const parents = parentId == null ? index.preorder.filter(id => index.nodeMap.get(id).children.length >= 3) : [parentId];
  const catalog = getShapeCatalog(index);
  const cohorts = parents.map(id => analyzeSiblings(index, catalog, id, threshold, memberIds));
  const count = cohorts.reduce((total, c) => total + c.outliers.length, 0);
  let message = cohorts.length ? `检查 ${cohorts.length} 组同级分支，发现 ${count} 个异常分支。` : "全树没有至少含三个直属分支的父节点。";
  if (parentId != null) message = cohorts[0].message;
  return { valid: true, cohorts, message };
}
