import { pointSegmentDistance } from "./edgeGeometry.js";
import { comparisonForks, forkPlacements, placementMotion, rootDistances, slideSelectedRoots } from "./comparisonPlacement.js";
import { sideAttachmentGoals, attachmentSlot, shiftInsideSlot } from "./pathSideSlots.js";
import { comparisonSlots, comparisonWalls, slotIntrusion } from "./comparisonSlots.js";
import { fitContourToSlot } from "./contourPacking.js";
import { buildLayout, datasets } from "./layout.js";
import { analyzePatternSearch, analyzePatternOutliers, discoverPatternExamples, validatePatternSearchOptions } from "./patternAnalysis.js?v=f38333b6";
import { analyzePaths } from "./pathAnalysis.js?v=comparison-rules-3";
import { prepareLayoutGroups } from "./comparisonDiff.js?v=comparison-rules-3";
import { createStructureMatcher } from "./structureMatching.js";

export const taskModes = {
  overview: {
    id: "overview",
    label: "Overview / Standard BRT",
    ordering: "保持原始兄弟顺序",
    alignment: "父节点位于首尾孩子跨度内的默认中点",
    objective: "标准 BRT 基线，不执行局部增量优化"
  },
  compare: {
    id: "compare",
    label: "Compare",
    ordering: "调整共同分支的顺序，手动比较时也可重新排列周围分支",
    alignment: "对齐共同骨架，并为选中的子树寻找合适的位置",
    objective: "兼顾共同结构的对齐、比较距离和分支间距"
  },
  patternSearch: {
    id: "patternSearch", label: "寻找重复与相似子树",
    ordering: "按参考子树的拓扑对应调整命中分支的兄弟顺序",
    alignment: "固定参考子树和命中根，比较相对各自根的位置",
    objective: "使匹配骨架的顺序和相对形态更一致"
  },
  patternOutlier: {
    id: "patternOutlier", label: "识别异常分支",
    ordering: "保留同一父节点下的分支顺序",
    alignment: "固定父节点，整支平移以增加相邻分支间的留白",
    objective: "增大异常分支与相邻典型分支之间的轮廓净距"
  },
  trace: {
    id: "trace",
    label: "单路径追踪",
    ordering: "优先让路径孩子位于更清晰的位置",
    alignment: "优先让路径父子更连续",
    objective: "减小沿路径行进方向的转角"
  },
  pathRelation: {
    id: "pathRelation", label: "多路径关系分析",
    ordering: "沿共享段连续排列，在分歧处展开各支",
    alignment: "对齐共享边，为分歧方向留出间隔",
    objective: "减少共享段弯折，提高分歧处方向和间距的可辨性"
  },
  pathPattern: {
    id: "pathPattern", label: "路径分支模式比较",
    ordering: "参照第一条路径，尝试对齐对应侧枝与路径延伸方向",
    alignment: "比较等步节点相对起点的水平位置和侧枝的相对形状",
    objective: "减少对应步和共同分支的形状、位置与顺序差异"
  }
};

export const defaultConfig = {
  radius: 3,
  sigma: 1.5,
  focusDepthForCompare: 3,
  compareShapeLoss: "log",
  similarityThreshold: 0.7,
  minimumSimilarNodes: 4,
  compareMovementScale: 0.02,
  compareOrderScale: 0.5,
  compareCenterScale: 0.5,
  traceOptimizeWindow: Number.POSITIVE_INFINITY,
  anchorStep: 0.1,
  gapStepRatio: 0.25,
  maxGapRatio: 2,
  maxMovableNodes: 2000,
  maxEditableParents: 2000,
  maxMetricTerms: 20000,
  maxCandidatesPerScan: 48,
  maxCandidateEvaluationsPerEvent: 512,
  maxAcceptedActions: 32,
  maxScans: 33,
  optimizeBudgetMs: 160,
  epsilon: 1e-4,
  numericTolerance: 1e-6,
  thetaMinDegrees: 15,
  pathForkAngleDegrees: 60,
  pathForkSpacing: 2,
  outlierClearanceRatio: 1.5,
  lambdaCenter: 0.1,
  lambdaSpace: 0.05,
  lambdaMove: 0.03,
  lambdaOrder: 0.1,
  animationDurationMs: 800,
  taskProfiles: {
    compare: { correspondence: 2, alignment: 1.2, ordering: 0.8, proximity: 0.35 },
    trace: { straightness: 0.7, continuity: 5, ambiguity: 0.2 },
    patternSearch: { correspondence: 2, alignment: 1.2, ordering: 0.8 },
    patternOutlier: { clearance: 3 },
    pathRelation: { straightness: 0.25, continuity: 1, sharedTurn: 4, sharedOffset: 1.5, separation: 4 },
    pathPattern: { continuity: 2, straightness: 1, stepOffset: 3, correspondence: 1.5, alignment: 1.5, ordering: 1.5 }
  }
};

function now() {
  if (typeof performance !== "undefined" && typeof performance.now === "function") {
    return performance.now();
  }

  return Date.now();
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function clamp01(value) {
  return clamp(value, 0, 1);
}

function pairKey(leftId, rightId) {
  return `${leftId}__${rightId}`;
}

function normalizeRoot(node) {
  return {
    ...node,
    orderPolicy: node.orderPolicy || "free",
    precedence: Array.isArray(node.precedence) ? node.precedence.map((pair) => [...pair]) : [],
    children: (node.children || []).map(normalizeRoot)
  };
}

function listTreeNodes(root, depth = 0, result = []) {
  result.push({ id: root.id, label: root.label || root.id, depth });
  (root.children || []).forEach((child) => listTreeNodes(child, depth + 1, result));
  return result;
}

function copyPointMap(source) {
  return new Map([...source].map(([id, point]) => [id, { ...point }]));
}

function clonePolicy(policy) {
  return {
    order: new Map([...policy.order].map(([id, childIds]) => [id, [...childIds]])),
    anchor: new Map(policy.anchor),
    gapExtra: new Map(policy.gapExtra)
  };
}

function sameOrder(left = [], right = []) {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

function createIndex(root, baseline) {
  const baselineMap = new Map(baseline.nodes.map((node) => [node.id, node]));
  const nodeMap = new Map();
  const preorder = [];
  const subtreeNodes = new Map();
  const subtreeRange = new Map();
  const parent = new Map();
  const depth = new Map();

  function visit(node, parentId = null, currentDepth = 0) {
    const layoutNode = baselineMap.get(node.id);
    const width = Math.max(28, (layoutNode?.radius || 18) * 2 + 8);
    const height = Math.max(28, (layoutNode?.radius || 18) * 2 + 8);
    const children = (node.children || []).map((child) => child.id);
    const info = {
      id: node.id,
      comparisonKey: node.comparisonKey,
      label: node.label || node.id,
      parentId,
      children,
      depth: currentDepth,
      weight: Number.isFinite(node.weight) ? node.weight : 1,
      radius: layoutNode?.radius || 18,
      width,
      height,
      orderPolicy: node.orderPolicy || "free",
      precedence: Array.isArray(node.precedence) ? node.precedence.map((pair) => [...pair]) : [],
      x: layoutNode?.x || 0,
      y: layoutNode?.y || currentDepth * 140,
      subtreeSize: layoutNode?.subtreeSize || 1
    };
    parent.set(node.id, parentId);
    depth.set(node.id, currentDepth);
    nodeMap.set(node.id, info);
    preorder.push(node.id);
    const start = preorder.length - 1;
    let ids = [node.id];
    (node.children || []).forEach((child) => {
      ids = ids.concat(visit(child, node.id, currentDepth + 1));
    });
    subtreeNodes.set(node.id, ids);
    subtreeRange.set(node.id, [start, preorder.length - 1]);
    return ids;
  }

  visit(root);

  return {
    root,
    rootId: root.id,
    nodeMap,
    preorder,
    subtreeNodes,
    subtreeRange,
    parent,
    depth,
    treeVersion: 1
  };
}

function createDefaultPolicy(index) {
  const order = new Map();
  const anchor = new Map();
  for (const info of index.nodeMap.values()) {
    order.set(info.id, [...info.children]);
    if (info.children.length > 0) {
      anchor.set(info.id, 0.5);
    }
  }
  return { order, anchor, gapExtra: new Map(index.initialGapExtra || []) };
}

// Encode the clearance already present in standard BRT, without moving it.
// This lets local contour packing reproduce the baseline and shrink existing
// spare space incrementally instead of compacting every editable parent at once.
function captureInitialClearance(index, positions, minGap) {
  const gaps = new Map();
  const cache = new Map();
  for (const node of index.nodeMap.values()) {
    const contour = new Map();
    const firstX = node.children.length ? positions.get(node.children[0]).x : 0;
    node.children.forEach((id, offset) => {
      const geometry = buildRigidGeometry(index, positions, id, cache);
      const actual = positions.get(id).x - firstX;
      if (offset > 0) {
        let required = 0;
        for (const [depth, entry] of geometry.contour) {
          const existing = contour.get(depth);
          if (existing) required = Math.max(required, existing.max + minGap - entry.min);
        }
        gaps.set(pairKey(node.children[offset - 1], id), Math.max(0, actual - required));
      }
      mergeContour(contour, geometry.contour, actual, 0);
    });
  }
  return gaps;
}

function buildInitialPositions(index) {
  return new Map([...index.nodeMap.values()].map((info) => [
    info.id,
    { x: info.x, y: info.y }
  ]));
}

function getNode(index, id) {
  return id ? index.nodeMap.get(id) || null : null;
}

function isAncestor(index, ancestorId, nodeId) {
  let current = nodeId;
  while (current) {
    if (current === ancestorId) {
      return true;
    }
    current = index.parent.get(current) || null;
  }
  return false;
}

function lca(index, leftId, rightId) {
  const seen = new Set();
  let current = leftId;
  while (current) {
    seen.add(current);
    current = index.parent.get(current) || null;
  }
  current = rightId;
  while (current) {
    if (seen.has(current)) {
      return current;
    }
    current = index.parent.get(current) || null;
  }
  return null;
}

function pathBetweenAncestorAndNode(index, ancestorId, nodeId) {
  const path = [];
  let current = nodeId;
  while (current) {
    path.push(current);
    if (current === ancestorId) {
      return path.reverse();
    }
    current = index.parent.get(current) || null;
  }
  return null;
}

function treeDistance(index, leftId, rightId) {
  const pivot = lca(index, leftId, rightId);
  if (!pivot) {
    return Number.POSITIVE_INFINITY;
  }
  return index.depth.get(leftId) + index.depth.get(rightId) - 2 * index.depth.get(pivot);
}

function structuralCompareMatches(index, rootAId, rootBId, maxRelativeDepth = 3) {
  const result = [];

  function visit(nodeAId, nodeBId, relativeDepth) {
    // Demo fallback: pair nodes by stable source-tree child index, not by current display order.
    result.push({ a: nodeAId, b: nodeBId, relativeDepth });
    if (relativeDepth >= maxRelativeDepth) {
      return;
    }
    const nodeA = getNode(index, nodeAId);
    const nodeB = getNode(index, nodeBId);
    const limit = Math.min(nodeA.children.length, nodeB.children.length);
    for (let offset = 0; offset < limit; offset += 1) {
      visit(nodeA.children[offset], nodeB.children[offset], relativeDepth + 1);
    }
  }

  visit(rootAId, rootBId, 0);
  return result;
}

function disjointRoots(index, ids) {
  const selected = [];
  for (const id of ids) {
    const [start, end] = index.subtreeRange.get(id);
    if (selected.some(root => {
      const [left, right] = index.subtreeRange.get(root);
      return left <= end && start <= right;
    })) continue;
    selected.push(id);
  }
  return selected;
}

function resolvePatternTask(index, input) {
  const { mode } = input;
  let pattern, groups;
  if (mode === "patternSearch") {
    if (input.referenceId == null || input.referenceId === "") {
      const issue = validatePatternSearchOptions(input);
      const examples = issue ? [] : discoverPatternExamples(index, input);
      const hint = examples.length ? "选择一种模式作为参考，查找并对齐其余实例。" : "没有找到可推荐的模式，可直接选择参考节点。";
      pattern = { valid: !issue, discovery: true, examples, hits: [], alignedIds: [], message: issue || hint };
    } else {
      pattern = analyzePatternSearch(index, input);
      // Hits are ranked by similarity. An ancestor and its descendant cannot
      // independently follow the reference on the same physical drawing.
      const eligible = pattern.hits.filter(hit =>
        !hit.overlapsReference && getNode(index, hit.id).children.length
      );
      const roots = disjointRoots(index, eligible.map(hit => hit.id));
      groups = roots.map(id => index.structureMatcher.match(pattern.referenceId, id))
        .filter(group => group.matches.length > 1);
      pattern.alignedIds = groups.map(group => group.rootB);
    }
  } else {
    pattern = analyzePatternOutliers(index, input);
    // Prefer the most local cohort if two detected cohorts are nested.
    const ranked = pattern.cohorts.filter(group => group.outliers.length)
      .sort((a, b) => index.depth.get(b.parentId) - index.depth.get(a.parentId));
    pattern.layoutParentIds = disjointRoots(index, ranked.map(group => group.parentId));
  }
  return { mode, kind: mode === "patternSearch" ? "PatternSearch" : "PatternOutlier",
    valid: pattern.valid, pattern, patternGroups: groups, summary: pattern.message,
    stopReason: !pattern.valid ? "invalid-pattern" : pattern.discovery ? "discovery-only" : undefined,
    focus: { seeds: [], source: "structure-pattern", revision: 0 } };
}

function resolveTask(index, rawTask, config) {
  const mode = taskModes[rawTask?.mode] ? rawTask.mode : "overview";
  if (mode === "overview") {
    return {
      mode,
      kind: null,
      valid: false,
      stopReason: "empty-region",
      focus: { seeds: [], source: "selection", revision: 0 },
      summary: "保持标准 BRT。"
    };
  }

  if (mode === "patternSearch" || mode === "patternOutlier") return resolvePatternTask(index, rawTask);

  if (mode === "compare") {
    const auto = Boolean(rawTask.autoCompare);
    const detected = auto ? index.structureMatcher.detect(config.similarityThreshold, config.minimumSimilarNodes) : null;
    const rootIds = auto
      ? (detected.length ? [detected[0].rootA, detected[0].rootB] : [])
      : (rawTask.rootIds ?? [rawTask.nodeAId, rawTask.nodeBId]);
    if (!Array.isArray(rootIds) || rootIds.length < 2 || rootIds.length > 4 ||
        new Set(rootIds).size !== rootIds.length || rootIds.some(id => !getNode(index, id))) {
      return {
        mode, kind: "Compare", valid: false, stopReason: "missing-correspondence",
        focus: { seeds: [], source: "selection", revision: 0 },
        summary: auto ? "未发现达到阈值的子树对。" : "请选择 2 至 4 个不同的子树根。"
      };
    }
    const [rootA, rootB] = rootIds;
    const overlap = !auto && rootIds.some((a, i) =>
      rootIds.slice(i + 1).some(b => isAncestor(index, a, b) || isAncestor(index, b, a)));
    // Detection ranks pairs by similarity; color and place each returned
    // pair using the same supported correspondences as a manual comparison.
    const groups = auto ? detected.flatMap(group => prepareLayoutGroups(index, [group])) : prepareLayoutGroups(index,
      rootIds.slice(1).map(id => index.structureMatcher.match(rootA, id)));
    const paths = groups.flatMap(({rootA, rootB}) => {
      const ancestor = lca(index, rootA, rootB);
      return [pathBetweenAncestorAndNode(index, ancestor, rootA), pathBetweenAncestorAndNode(index, ancestor, rootB)];
    });
    const pivot = rootIds.reduce((ancestor, id) => lca(index, ancestor, id));
    const branches = rootIds.map(id => pathBetweenAncestorAndNode(index, pivot, id)[1]);
    const matches = groups.flatMap(group => group.layoutMatches ?? group.matches);
    const sharedEdges = matches.some(match => match.relativeDepth > 0);
    const placeSubtrees = !auto && !overlap && rawTask.placeSubtrees !== false;
    const valid = !overlap && (sharedEdges || placeSubtrees);
    let summary = groups.map(group => group.rootA + " ↔ " + group.rootB +
      " (" + Math.round(group.similarity * 100) + "% 拓扑相似度)").join("，");
    if (overlap) summary += "：选区包含重叠节点，仅比较结构。";
    else if (placeSubtrees && !sharedEdges) summary += "：根下没有可对齐的共同边，仅调整选区位置。";
    else if (!valid) summary += "：根下没有可对齐的共同边，仅比较结构。";
    else summary += auto ? "：全树近似检测。" : "：比较共同结构。";
    return {
      mode, kind: "Compare", valid,
      stopReason: valid ? undefined : "missing-correspondence",
      compare: {
        rootIds: auto ? null : [...rootIds], rootA, rootB, overlap, placeSubtrees, sharedEdges,
        lcaId: pivot, branchAId: branches[0], branchBId: branches[1],
        groups, paths, matches
      },
      focus: {
        seeds: [...new Set([...rootIds, ...matches.flatMap(match => [match.a, match.b])])],
        source: "selection", revision: 0
      },
      summary
    };
  }

  const endpoints = rawTask.paths ?? (mode === "trace" ? [[index.rootId, rawTask.targetId]] : []);
  const analysis = analyzePaths(index, endpoints, mode);
  const kind = { trace: "Trace", pathRelation: "PathRelation", pathPattern: "PathPattern" }[mode];
  if (!analysis.valid) {
    return { mode, kind, valid: false, analysis, stopReason: "unsupported-path",
      focus: { seeds: [], source: "selection", revision: 0 }, summary: analysis.message };
  }
  const path = analysis.paths[0];
  const optimizePath = path.slice(-Math.max(1, config.traceOptimizeWindow + 1));
  const activePaths = mode === "trace" ? [optimizePath] : analysis.paths;
  // Tree parent/child orientation is independent of the user's traversal direction.
  const pathChildren = new Map();
  for (const route of activePaths) {
    for (let i = 1; i < route.length; i++) {
      const x = route[i - 1], y = route[i];
      const [parent, child] = index.parent.get(y) === x ? [x, y] : [y, x];
      if (!pathChildren.has(parent)) pathChildren.set(parent, new Set());
      pathChildren.get(parent).add(child);
    }
  }
  return { mode, kind, valid: true, analysis, pathChildren,
    trace: mode === "trace" ? { start: path[0], end: path.at(-1), path, optimizePath } : undefined,
    patternGroups: mode === "pathPattern" ? patternGroups(index, analysis) : undefined,
    focus: { seeds: [...new Set(activePaths.flat())], source: "path-selection", revision: 0 },
    summary: analysis.paths.map((route, i) => "P" + (i + 1) + " " + route.join(" → ")).join(" / ")
  };
}

// The matched lateral subtrees and the continuation along each path share
// one child order at each step. Feed both into the existing compare terms.
function patternGroups(index, analysis) {
  const result = analysis.sideGroups.flatMap(side => side.groups);
  const paths = analysis.paths;
  for (const step of analysis.steps) {
    const rootA = step.nodes[0];
    for (let j = 1; j < step.nodes.length; j++) {
      const rootB = step.nodes[j];
      if (rootA == null || rootB == null || rootA === rootB) continue;
      const children = [];
      for (const d of [-1, 1]) {
        const a = paths[0][step.index + d], b = paths[j][step.index + d];
        if (index.parent.get(a) === rootA && index.parent.get(b) === rootB) children.push({ a, b });
      }
      for (const side of step.groups) children.push({ a: side.roots[0], b: side.roots[j] });
      if (!children.length) continue;
      const matches = [{ a: rootA, b: rootB }, ...children].map(pair => ({ ...pair, rootA, rootB }));
      result.push({rootA, rootB, matches});
    }
  }
  return result;
}

function buildRegion(index, task, config) {
  if (!task.valid) {
    return {
      editableParents: new Set(),
      movableNodes: new Set(),
      fixedBoundaryNodes: new Set(index.preorder),
      blockRoots: [],
      focusDistance: new Map(),
      stopReason: task.stopReason || "empty-region"
    };
  }

  const editableParents = new Set();
  if (task.kind === "Compare") {
    // Keep selected roots anchored and all unselected subtrees outside the
    // movement closure, even if the selections have a distant common ancestor.
    const fixedReference = task.compare.rootIds?.length > 2;
    for (const { a, b } of task.compare.matches) {
      if (!fixedReference && getNode(index, a).children.length) editableParents.add(a);
      if (getNode(index, b).children.length) editableParents.add(b);
    }
  } else if (task.kind === "PatternOutlier") {
    for (const parent of task.pattern.layoutParentIds) editableParents.add(parent);
  } else if (task.patternGroups || task.pathChildren) {
    for (const parent of task.pathChildren?.keys() || []) editableParents.add(parent);
    for (const group of task.patternGroups || []) {
      for (const { b } of group.layoutMatches || group.matches) {
        if (getNode(index, b).children.length) editableParents.add(b);
      }
    }
  }

  // Admit complete movement closures. If an ancestor is too large, try
  // smaller descendants instead; never truncate the contents of a subtree.
  const admitted = new Set();
  const limitedEditable = [];
  for (const id of editableParents) {
    if (limitedEditable.length >= config.maxEditableParents) break;
    const closure = index.subtreeNodes.get(id) || [];
    const additional = closure.filter((nodeId) => !admitted.has(nodeId));
    if (admitted.size + additional.length > config.maxMovableNodes) continue;
    limitedEditable.push(id);
    additional.forEach((nodeId) => admitted.add(nodeId));
  }
  const editableSet = new Set(limitedEditable);
  if (task.patternGroups && task.kind === "PatternSearch") {
    task.pattern.alignedIds = task.patternGroups.filter(group =>
      group.matches.some(({ b }) => editableSet.has(b))
    ).map(group => group.rootB);
  }
  if (task.kind === "PatternOutlier") {
    task.pattern.layoutParentIds = task.pattern.layoutParentIds.filter(id => editableSet.has(id));
  }
  const blockRoots = limitedEditable.filter((id) =>
    !limitedEditable.some((other) => other !== id && isAncestor(index, other, id))
  );
  const movableNodes = new Set();
  blockRoots.forEach((rootId) => {
    for (const nodeId of index.subtreeNodes.get(rootId) || []) {
      if (movableNodes.size < config.maxMovableNodes) {
        movableNodes.add(nodeId);
      }
    }
  });
  // A path may reshape a lateral branch only inside an already-admitted block.
  // Keep these parents out of the ordinary search so it cannot move unrelated branches.
  const contourParents = new Set();
  if (task.fitContours && task.pathChildren) {
    for (const id of movableNodes) {
      if (editableSet.size >= config.maxEditableParents) break;
      if (!editableSet.has(id) && getNode(index, id).children.length > 1) {
        contourParents.add(id);
        editableSet.add(id);
      }
    }
  }
  const fixedBoundaryNodes = new Set(index.preorder.filter((id) => !movableNodes.has(id)));
  const focusDistance = new Map(
    limitedEditable.map((id) => [
      id,
      task.focus.seeds.length
        ? Math.min(...task.focus.seeds.map((seed) => treeDistance(index, id, seed)))
        : Number.POSITIVE_INFINITY
    ])
  );

  return {
    editableParents: editableSet,
    contourParents,
    movableNodes,
    fixedBoundaryNodes,
    blockRoots,
    focusDistance,
    stopReason: blockRoots.length || task.compare?.placeSubtrees ? null : (task.stopReason || "empty-region")
  };
}

function getFocusWeight(index, seeds, supportIds, config) {
  if (!seeds.length || !supportIds.length) {
    return 0;
  }
  let q = 0;
  for (const nodeId of supportIds) {
    if (!index.nodeMap.has(nodeId)) {
      continue;
    }
    const distance = Math.min(...seeds.map((seed) => treeDistance(index, nodeId, seed)));
    if (distance <= config.radius) {
      q = Math.max(q, Math.exp(-distance / config.sigma));
    }
  }
  return q;
}

function buildMetricTerms(index, task, region, config, positions, policy) {
  if (!task.valid) {
    return [];
  }

  const terms = [];
  const addTerm = (family, support, payload) => {
    if (terms.length >= config.maxMetricTerms) {
      return;
    }
    const weightBase = config.taskProfiles[task.mode][family] || 0;
    const q = task.pattern ? 1 : getFocusWeight(index, task.focus.seeds, support, config);
    if (weightBase <= 0 || q <= 0) {
      return;
    }
    terms.push({
      id: `${family}:${terms.length}`,
      family,
      kind: task.kind,
      support,
      focusDistance: task.pattern ? 0 : support.length
        ? Math.min(...support.map((nodeId) => Math.min(...task.focus.seeds.map((seed) => treeDistance(index, nodeId, seed)))))
        : Number.POSITIVE_INFINITY,
      weight: weightBase * q,
      payload
    });
  };

  if (task.compare || task.patternGroups) {
    for (const group of task.patternGroups || task.compare.groups) {
      const matches = group.layoutMatches ?? group.matches;
      const mapping = new Map(matches.map(({ a, b }) => [a, b]));
      const siblings = new Map();
      if (task.compare) addTerm("proximity", [group.rootA, group.rootB], { rootA: group.rootA, rootB: group.rootB });
      for (const match of matches) {
        addTerm("correspondence", [match.a, match.b, match.rootA, match.rootB], match);
        const parentA = index.parent.get(match.a), parentB = index.parent.get(match.b);
        if (!parentA || !parentB || mapping.get(parentA) !== parentB) continue;
        addTerm("alignment", [match.a, match.b, parentA, parentB], { ...match, parentA, parentB });
        if (!siblings.has(parentA)) siblings.set(parentA, []);
        siblings.get(parentA).push(match);
      }
      for (const [parentA, children] of siblings) {
        if (children.length < 2) continue;
        const parentB = mapping.get(parentA);
        addTerm("ordering", [parentA, parentB, ...children.flatMap(m => [m.a, m.b])],
          { parentA, parentB, matches: children });
      }
    }
  }

  if (task.kind === "PatternOutlier") {
    // Each child subtree is rigid in this mode. Measure its nearest horizontal
    // contour distance to the next sibling across all occupied levels.
    const cache = new Map();
    for (const { parentId, outliers } of task.pattern.cohorts) {
      if (!region.editableParents.has(parentId)) continue;
      const flagged = new Set(outliers.map(outlier => outlier.id));
      const children = getPolicyChildren(index, policy, parentId);
      for (let i = 1; i < children.length; i++) {
        const leftId = children[i - 1], rightId = children[i];
        if (flagged.has(leftId) === flagged.has(rightId)) continue;
        const left = buildRigidGeometry(index, positions, leftId, cache).contour;
        const right = buildRigidGeometry(index, positions, rightId, cache).contour;
        let span = -Infinity;
        for (const [level, l] of left) {
          const r = right.get(level);
          if (r) span = Math.max(span, l.max - r.min);
        }
        addTerm("clearance", [leftId, rightId], { parentId, leftId, rightId, span });
      }
    }
  }
  if (task.kind === "PathPattern") {
    const roots = task.analysis.paths.map(path => path[0]);
    for (const { nodes } of task.analysis.steps.slice(1)) {
      for (let j = 1; j < nodes.length; j++) {
        if (nodes[0] == null || nodes[j] == null) continue;
        const [a, b] = [nodes[0], nodes[j]];
        addTerm("stepOffset", [a, b, roots[0], roots[j]], {a, b, rootA: roots[0], rootB: roots[j]});
      }
    }
  }
  if (task.pathChildren && (task.kind !== "PathPattern" || task.fitContours)) {
    const routes = task.trace ? [task.trace.optimizePath] : task.analysis.paths;
    for (const path of routes) {
      for (let i = 2; i < path.length; i++) {
        const triplet = path.slice(i - 2, i + 1);
        addTerm("continuity", triplet, { triplet });
      }
    }
    for (const [parentId, children] of task.pathChildren) {
      for (const childId of children) {
        const siblings = getNode(index, parentId).children.filter(id => id !== childId);
        addTerm("straightness", [parentId, childId], {parentId, childId});
        if (task.trace && siblings.length) addTerm("ambiguity", [parentId, childId, ...siblings], {parentId, childId, siblings});
      }
    }
    if (task.kind === "PathRelation") {
      for (const { nodes } of task.analysis.sharedSegments) {
        for (let i = 1; i < nodes.length; i++) {
          const parentId = nodes[i-1], childId = nodes[i];
          addTerm("sharedOffset", [parentId, childId], {parentId, childId});
          if (i < 2) continue;
          const triplet = nodes.slice(i - 2, i + 1);
          addTerm("sharedTurn", triplet, { triplet });
        }
      }
      for (const { id, neighbors } of task.analysis.junctions) {
        for (let i = 0; i < neighbors.length; i++) {
          for (let j = i + 1; j < neighbors.length; j++) {
            const a = neighbors[i], b = neighbors[j];
            addTerm("separation", [id, a, b], {id, a, b});
          }
        }
      }
    }
  }

  return terms;
}

function getPolicyChildren(index, policy, nodeId) {
  const original = getNode(index, nodeId)?.children || [];
  const next = policy.order.get(nodeId);
  if (!next || next.length !== original.length) {
    return [...original];
  }
  const valid = next.every((childId) => original.includes(childId));
  return valid ? [...next] : [...original];
}

function getGapExtra(policy, leftId, rightId) {
  return Math.max(0, policy.gapExtra.get(pairKey(leftId, rightId)) || 0);
}

function mergeContour(target, source, shiftX, depthOffset) {
  for (const [depth, entry] of source.entries()) {
    const nextDepth = depth + depthOffset;
    const shifted = { min: entry.min + shiftX, max: entry.max + shiftX };
    const current = target.get(nextDepth);
    if (!current) {
      target.set(nextDepth, shifted);
    } else {
      current.min = Math.min(current.min, shifted.min);
      current.max = Math.max(current.max, shifted.max);
    }
  }
}

function buildRigidGeometry(index, positions, nodeId, cache) {
  if (cache.has(nodeId)) {
    return cache.get(nodeId);
  }
  const info = getNode(index, nodeId);
  const rootPosition = positions.get(nodeId);
  const positionsRel = new Map();
  const contour = new Map();
  for (const descendantId of index.subtreeNodes.get(nodeId) || []) {
    const descendant = getNode(index, descendantId);
    const point = positions.get(descendantId);
    const relDepth = descendant.depth - info.depth;
    const relX = point.x - rootPosition.x;
    positionsRel.set(descendantId, relX);
    const halfWidth = descendant.width / 2;
    const current = contour.get(relDepth);
    if (!current) {
      contour.set(relDepth, { min: relX - halfWidth, max: relX + halfWidth });
    } else {
      current.min = Math.min(current.min, relX - halfWidth);
      current.max = Math.max(current.max, relX + halfWidth);
    }
  }
  const geometry = { positionsRel, contour };
  cache.set(nodeId, geometry);
  return geometry;
}

function layoutEditableGeometry(index, nodeId, snapshotPositions, policy, editableParents, config, rigidCache) {
  const node = getNode(index, nodeId);
  if (node.children.length === 0) {
    return {
      positionsRel: new Map([[nodeId, 0]]),
      contour: new Map([[0, { min: -node.width / 2, max: node.width / 2 }]])
    };
  }

  if (!editableParents.has(nodeId)) {
    return buildRigidGeometry(index, snapshotPositions, nodeId, rigidCache);
  }

  const order = getPolicyChildren(index, policy, nodeId);
  const childLayouts = order.map((childId) =>
    layoutEditableGeometry(index, childId, snapshotPositions, policy, editableParents, config, rigidCache)
  );
  const childOffsets = [];
  const mergedContour = new Map();

  for (let indexInOrder = 0; indexInOrder < order.length; indexInOrder += 1) {
    const childId = order[indexInOrder];
    const childLayout = childLayouts[indexInOrder];
    let offset = 0;
    if (indexInOrder > 0) {
      const leftId = order[indexInOrder - 1];
      const gap = config.minGap + getGapExtra(policy, leftId, childId);
      let shift = 0;
      for (const [depth, contour] of childLayout.contour.entries()) {
        const existing = mergedContour.get(depth + 1);
        if (!existing) {
          continue;
        }
        shift = Math.max(shift, existing.max + gap - contour.min);
      }
      offset = shift;
    }
    childOffsets.push(offset);
    mergeContour(mergedContour, childLayout.contour, offset, 1);
  }

  let preferred = childOffsets[0];
  if (childOffsets.length > 1) {
    const alpha = clamp(policy.anchor.get(nodeId) ?? 0.5, 0, 1);
    preferred = (1 - alpha) * childOffsets[0] + alpha * childOffsets.at(-1);
  }

  const normalizedOffsets = childOffsets.map((offset) => offset - preferred);
  const positionsRel = new Map([[nodeId, 0]]);
  const contour = new Map([[0, { min: -node.width / 2, max: node.width / 2 }]]);
  for (let indexInOrder = 0; indexInOrder < order.length; indexInOrder += 1) {
    const childLayout = childLayouts[indexInOrder];
    const shiftX = normalizedOffsets[indexInOrder];
    for (const [descendantId, relX] of childLayout.positionsRel.entries()) {
      positionsRel.set(descendantId, relX + shiftX);
    }
    mergeContour(contour, childLayout.contour, shiftX, 1);
  }

  return { positionsRel, contour };
}

// Repack only the parents whose effective layout policy actually changed.
// Work upwards so that each parent sees the final contour of its children.
function relayoutChangedParents(index, positions, policy, nextPolicy, action, config) {
  const next = copyPointMap(positions);
  const changes = action.changes || [action];
  const parents = [...new Set(changes.map(change => change.parentId))];
  parents.sort((a, b) => index.depth.get(b) - index.depth.get(a));
  for (const id of parents) {
    const oldOrder = getPolicyChildren(index, policy, id);
    const order = getPolicyChildren(index, nextPolicy, id);
    if (order.length < 2) continue;
    const gapChanged = order.slice(1).some((right, i) =>
      getGapExtra(policy, order[i], right) !== getGapExtra(nextPolicy, order[i], right)
    );
    const repack = changes.some(change => change.parentId === id && change.type === "repack");
    if (!repack && !gapChanged && sameOrder(oldOrder, order) && policy.anchor.get(id) === nextPolicy.anchor.get(id)) {
      continue;
    }
    const geometry = layoutEditableGeometry(index, id, next, nextPolicy, new Set([id]), config, new Map());
    const anchorX = next.get(id).x;
    for (const [nodeId, offset] of geometry.positionsRel) next.get(nodeId).x = anchorX + offset;
  }
  return next;
}

function compareShapeCost(loss) {
  const { correspondence = 0, alignment = 0, ordering = 0 } = loss.taskByFamily;
  return correspondence + alignment + ordering;
}

function orientation(ax, ay, bx, by, cx, cy) {
  const value = (by - ay) * (cx - bx) - (bx - ax) * (cy - by);
  if (Math.abs(value) <= 1e-6) {
    return 0;
  }
  return value > 0 ? 1 : -1;
}

function onSegment(ax, ay, bx, by, cx, cy) {
  return (
    Math.min(ax, cx) - 1e-6 <= bx &&
    bx <= Math.max(ax, cx) + 1e-6 &&
    Math.min(ay, cy) - 1e-6 <= by &&
    by <= Math.max(ay, cy) + 1e-6
  );
}

function segmentsIntersect(first, second) {
  const [a1, a2, b1, b2] = [first.x1, first.y1, first.x2, first.y2];
  const [c1, c2, d1, d2] = [second.x1, second.y1, second.x2, second.y2];
  const o1 = orientation(a1, a2, b1, b2, c1, c2);
  const o2 = orientation(a1, a2, b1, b2, d1, d2);
  const o3 = orientation(c1, c2, d1, d2, a1, a2);
  const o4 = orientation(c1, c2, d1, d2, b1, b2);
  if (o1 !== o2 && o3 !== o4) {
    return true;
  }
  if (o1 === 0 && onSegment(a1, a2, c1, c2, b1, b2)) return true;
  if (o2 === 0 && onSegment(a1, a2, d1, d2, b1, b2)) return true;
  if (o3 === 0 && onSegment(c1, c2, a1, a2, d1, d2)) return true;
  if (o4 === 0 && onSegment(c1, c2, b1, b2, d1, d2)) return true;
  return false;
}

// The SVG draws straight center-to-center links, including at shallow angles.
function getEdgeSegment(positions, parentId, childId) {
  const parent = positions.get(parentId), child = positions.get(childId);
  return { source: parentId, target: childId, x1: parent.x, y1: parent.y, x2: child.x, y2: child.y };
}

function satisfiesPrecedence(order, precedence) {
  if (!precedence.length) {
    return true;
  }
  const rank = new Map(order.map((id, index) => [id, index]));
  return precedence.every(([before, after]) => (rank.get(before) ?? -1) < (rank.get(after) ?? -1));
}

function checkHardConstraints(index, positions, policy, region, config, edgeSafety = null) {
  if (region.referencePositions) {
    for (const id of [...region.fixedBoundaryNodes, ...region.blockRoots]) {
      const before = region.referencePositions.get(id);
      const after = positions.get(id);
      if (Math.abs(before.x - after.x) > config.numericTolerance || before.y !== after.y) {
        return { ok: false, reason: `fixed-boundary:${id}` };
      }
    }
  }
  for (const [nodeId, point] of positions.entries()) {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) {
      return { ok: false, reason: `invalid-position:${nodeId}` };
    }
  }

  for (const parentId of region.editableParents) {
    const parent = getNode(index, parentId);
    const order = getPolicyChildren(index, policy, parentId);
    if (parent.orderPolicy === "fixed" && !sameOrder(order, parent.children)) {
      return { ok: false, reason: `fixed-order:${parentId}` };
    }
    if (!satisfiesPrecedence(order, parent.precedence)) {
      return { ok: false, reason: `precedence:${parentId}` };
    }
    if (order.length > 0) {
      const xs = order.map((childId) => positions.get(childId).x);
      const minChild = Math.min(...xs);
      const maxChild = Math.max(...xs);
      const parentX = positions.get(parentId).x;
      if (parentX < minChild - 1e-6 || parentX > maxChild + 1e-6) {
        return { ok: false, reason: `anchor-span:${parentId}` };
      }
    }
  }

  const byDepth = new Map();
  for (const nodeId of index.preorder) {
    const node = getNode(index, nodeId);
    const point = positions.get(nodeId);
    const row = byDepth.get(node.depth) || [];
    row.push({
      id: nodeId,
      left: point.x - node.width / 2,
      right: point.x + node.width / 2
    });
    byDepth.set(node.depth, row);
  }
  for (const row of byDepth.values()) {
    row.sort((left, right) => left.left - right.left);
    for (let indexInRow = 1; indexInRow < row.length; indexInRow += 1) {
      const previous = row[indexInRow - 1];
      const current = row[indexInRow];
      if (current.left - previous.right < config.minGap - 1e-6) {
        return { ok: false, reason: `overlap:${previous.id}:${current.id}` };
      }
    }
  }

  const edges = [];
  for (const nodeId of index.preorder) {
    const node = getNode(index, nodeId);
    node.children.forEach((childId) => {
      edges.push(getEdgeSegment(positions, nodeId, childId));
    });
  }
  const edgeLayers = new Map();
  for (const edge of edges) {
    const depth = index.depth.get(edge.source);
    if (!edgeLayers.has(depth)) edgeLayers.set(depth, []);
    edgeLayers.get(depth).push(edge);
  }
  // Edges between different levels have disjoint vertical intervals.
  for (const layerEdges of edgeLayers.values()) {
    for (let edgeIndex = 0; edgeIndex < layerEdges.length; edgeIndex += 1) {
      for (let compareIndex = edgeIndex + 1; compareIndex < layerEdges.length; compareIndex += 1) {
        const first = layerEdges[edgeIndex];
        const second = layerEdges[compareIndex];
        if (Math.max(first.y1, first.y2) < Math.min(second.y1, second.y2) ||
            Math.max(second.y1, second.y2) < Math.min(first.y1, first.y2)) continue;
        if (first.source === second.source || first.source === second.target ||
            first.target === second.source || first.target === second.target) {
          continue;
        }
        if (segmentsIntersect(first, second)) {
          return { ok: false, reason: `edge-cross:${first.target}:${second.target}` };
        }
      }
    }
  }

  const circles = index.preorder.map(id => ({
    id, point: positions.get(id), radius: getNode(index, id).radius + (edgeSafety?.padding ?? 0)
  }));
  for (const edge of edges) {
    const left = Math.min(edge.x1, edge.x2), right = Math.max(edge.x1, edge.x2);
    const top = Math.min(edge.y1, edge.y2), bottom = Math.max(edge.y1, edge.y2);
    const start = positions.get(edge.source), end = positions.get(edge.target);
    for (const { id, point, radius } of circles) {
      if (id === edge.source || id === edge.target) continue;
      if (point.x + radius < left || point.x - radius > right ||
          point.y + radius < top || point.y - radius > bottom) continue;
      const distance = pointSegmentDistance(point, start, end);
      if (distance + config.numericTolerance >= radius) continue;
      // An input BRT may already graze this disk. Reject new or deeper
      // intrusions for this particular edge/node pair, not unrelated moves.
      const original = edgeSafety?.reference ?? region.referencePositions;
      if (original) {
        const previousDistance = pointSegmentDistance(original.get(id), original.get(edge.source), original.get(edge.target));
        if (distance + config.numericTolerance >= previousDistance) continue;
      }
      return { ok: false, reason: `edge-node:${edge.target}:${id}`,
        obstruction: { source: edge.source, target: edge.target, node: id } };
    }
  }

  return { ok: true, reason: "ok" };
}

function vectorAngle(left, right) {
  const leftLength = Math.hypot(left.x, left.y);
  const rightLength = Math.hypot(right.x, right.y);
  if (leftLength <= 1e-6 || rightLength <= 1e-6) {
    return Math.PI;
  }
  const dot = clamp((left.x * right.x + left.y * right.y) / (leftLength * rightLength), -1, 1);
  return Math.acos(dot);
}

function clearanceDeficit(positions, { leftId, rightId, span }, context) {
  const clearance = positions.get(rightId).x - positions.get(leftId).x - span;
  const desired = context.config.minGap + context.config.outlierClearanceRatio * context.sX;
  return Math.max(0, desired - clearance);
}

function evaluateTerm(index, positions, policy, term, context) {
  const sX = context.sX;
  if (term.family === "clearance") return clearanceDeficit(positions, term.payload, context) / sX;
  if (term.family === "correspondence" || term.family === "stepOffset") {
    const { a, b } = term.payload;
    const localA = positions.get(a).x - positions.get(term.payload.rootA).x;
    const localB = positions.get(b).x - positions.get(term.payload.rootB).x;
    const error = Math.abs(localA - localB) / sX;
    return context.config.compareShapeLoss === "clamped" ? clamp01(error) : Math.log1p(error);
  }

  if (term.family === "proximity") {
    const { rootA, rootB } = term.payload;
    return Math.log1p(Math.abs(positions.get(rootA).x - positions.get(rootB).x) / (context.sX * 3));
  }

  if (term.family === "alignment") {
    const { a, b, parentA, parentB } = term.payload;
    const deltaA = positions.get(a).x - positions.get(parentA).x;
    const deltaB = positions.get(b).x - positions.get(parentB).x;
    const error = Math.abs(deltaA - deltaB) / sX;
    return context.config.compareShapeLoss === "clamped" ? clamp01(error) : Math.log1p(error);
  }

  if (term.family === "ordering") {
    const { parentA, parentB, matches } = term.payload;
    const orderA = getPolicyChildren(index, policy, parentA);
    const orderB = getPolicyChildren(index, policy, parentB);
    const rankA = new Map(orderA.map((id, index) => [id, index]));
    const rankB = new Map(orderB.map((id, index) => [id, index]));
    let disagreements = 0;
    let comparisons = 0;
    for (let left = 0; left < matches.length; left += 1) {
      for (let right = left + 1; right < matches.length; right += 1) {
        const matchLeft = matches[left];
        const matchRight = matches[right];
        const signA = Math.sign((rankA.get(matchLeft.a) ?? 0) - (rankA.get(matchRight.a) ?? 0));
        const signB = Math.sign((rankB.get(matchLeft.b) ?? 0) - (rankB.get(matchRight.b) ?? 0));
        comparisons += 1;
        if (signA !== signB) {
          disagreements += 1;
        }
      }
    }
    return comparisons ? disagreements / comparisons : 0;
  }

  if (term.family === "straightness" || term.family === "sharedOffset") {
    return Math.log1p(Math.abs(positions.get(term.payload.parentId).x - positions.get(term.payload.childId).x) / sX);
  }
  if (term.family === "continuity" || term.family === "sharedTurn") {
    const [a, b, c] = term.payload.triplet.map(id => positions.get(id));
    return vectorAngle({x: b.x - a.x, y: b.y - a.y}, {x: c.x - b.x, y: c.y - b.y}) / Math.PI;
  }
  if (term.family === "separation") {
    const { id, a, b } = term.payload;
    const center = positions.get(id), p = positions.get(a), q = positions.get(b);
    const angle = vectorAngle({x:p.x-center.x,y:p.y-center.y}, {x:q.x-center.x,y:q.y-center.y});
    const angleDeficit = Math.max(0, 1 - angle / (context.config.pathForkAngleDegrees * Math.PI / 180));
    const spacingDeficit = Math.max(0, 1 - Math.hypot(p.x - q.x, p.y - q.y) / (context.config.pathForkSpacing * sX));
    return (angleDeficit + spacingDeficit) / 2;
  }

  if (term.family === "ambiguity") {
    const { parentId, childId, siblings } = term.payload;
    const base = getEdgeSegment(positions, parentId, childId);
    const baseVector = { x: base.x2 - base.x1, y: base.y2 - base.y1 };
    const thetaMin = (context.config.thetaMinDegrees * Math.PI) / 180;
    let worst = 0;
    siblings.forEach((siblingId) => {
      const candidate = getEdgeSegment(positions, parentId, siblingId);
      const vector = { x: candidate.x2 - candidate.x1, y: candidate.y2 - candidate.y1 };
      const angle = vectorAngle(baseVector, vector);
      worst = Math.max(worst, Math.max(0, 1 - angle / thetaMin));
    });
    return worst;
  }

  return 0;
}

function inversionRatio(currentOrder, previousOrder) {
  if (currentOrder.length < 2 || previousOrder.length !== currentOrder.length) {
    return 0;
  }
  const rank = new Map(previousOrder.map((id, index) => [id, index]));
  let inversions = 0;
  let total = 0;
  for (let left = 0; left < currentOrder.length; left += 1) {
    for (let right = left + 1; right < currentOrder.length; right += 1) {
      total += 1;
      if ((rank.get(currentOrder[left]) ?? 0) > (rank.get(currentOrder[right]) ?? 0)) {
        inversions += 1;
      }
    }
  }
  return total ? inversions / total : 0;
}

function evaluate(index, positions, policy, problem) {
  const familyTotals = new Map();
  const familyCounts = new Map();
  for (const term of problem.metricTerms) {
    const loss = evaluateTerm(index, positions, policy, term, problem);
    familyTotals.set(term.family, (familyTotals.get(term.family) || 0) + term.weight * loss);
    familyCounts.set(term.family, (familyCounts.get(term.family) || 0) + 1);
  }
  const taskByFamily = {};
  let task = 0;
  for (const [family, total] of familyTotals.entries()) {
    const value = total / Math.max(1, familyCounts.get(family) || 0);
    taskByFamily[family] = value;
    task += value;
  }

  const centerTerms = [];
  regionLoop:
  for (const parentId of problem.region.editableParents) {
    const order = getPolicyChildren(index, policy, parentId);
    if (!order.length) {
      continue regionLoop;
    }
    const first = positions.get(order[0]).x;
    const last = positions.get(order.at(-1)).x;
    centerTerms.push(Math.abs(positions.get(parentId).x - (first + last) / 2) / problem.sX);
  }
  const center = centerTerms.length
    ? centerTerms.reduce((sum, value) => sum + value, 0) / centerTerms.length
    : 0;

  let spaceCount = 0;
  let spaceSum = 0;
  for (const parentId of problem.region.editableParents) {
    const order = getPolicyChildren(index, policy, parentId);
    for (let indexInOrder = 0; indexInOrder < order.length - 1; indexInOrder += 1) {
      spaceCount += 1;
      spaceSum += getGapExtra(policy, order[indexInOrder], order[indexInOrder + 1]) / problem.sX;
    }
  }
  const space = spaceCount ? spaceSum / spaceCount : 0;

  const moveTerms = [];
  for (const nodeId of problem.region.movableNodes) {
    const previous = problem.prevPositions.get(nodeId);
    const current = positions.get(nodeId);
    moveTerms.push(((current.x - previous.x) / problem.sX) ** 2);
  }
  const move = moveTerms.length
    ? moveTerms.reduce((sum, value) => sum + value, 0) / moveTerms.length
    : 0;

  const orderTerms = [];
  for (const parentId of problem.region.editableParents) {
    orderTerms.push(inversionRatio(
      getPolicyChildren(index, policy, parentId),
      getPolicyChildren(index, problem.prevPolicy, parentId)
    ));
  }
  const order = orderTerms.length
    ? orderTerms.reduce((sum, value) => sum + value, 0) / orderTerms.length
    : 0;

  const comparing = problem.task.kind === "Compare" || problem.task.kind === "PathPattern" || problem.task.kind === "PatternSearch";
  const J = task
    + problem.config.lambdaCenter * (comparing ? problem.config.compareCenterScale : 1) * center
    + problem.config.lambdaSpace * space
    + problem.config.lambdaMove * (comparing ? problem.config.compareMovementScale : 1) * move
    + problem.config.lambdaOrder * (comparing ? problem.config.compareOrderScale : 1) * order;

  return { J, task, taskByFamily, center, space, move, order };
}

function getFocusedChildren(task, parentId) {
  return [...(task.pathChildren?.get(parentId) || [])];
}

function outlierGapActions(index, policy, positions, problem) {
  const actions = [];
  for (const { payload } of problem.metricTerms) {
    const deficit = clearanceDeficit(positions, payload, problem);
    if (deficit <= problem.config.numericTolerance) continue;
    const { parentId, leftId, rightId } = payload;
    const gap = getGapExtra(policy, leftId, rightId);
    const order = getPolicyChildren(index, policy, parentId);
    const leftX = positions.get(order[0]).x, rightX = positions.get(order.at(-1)).x;
    const parentX = positions.get(parentId).x;
    for (const increase of [deficit, Math.min(deficit / 2, problem.config.gapStepRatio * problem.sX)]) {
      const expand = { type: "gap", parentId, leftId, rightId, gapExtra: gap + increase };
      actions.push(expand);
      // When a fixed outside neighbor blocks symmetric expansion, try leaving
      // the left or right flank in place; the cohort's parent remains anchored.
      const width = rightX - leftX + increase;
      for (const alpha of [(parentX - leftX) / width, 1 - (rightX - parentX) / width]) {
        actions.push({ type: "joint", changes: [expand, { type: "anchor", parentId, alpha: clamp01(alpha) }] });
      }
    }
  }
  return actions.slice(0, problem.config.maxCandidatesPerScan);
}

// Build one coordinated candidate, working from the deepest forks up. With
// the continuation held straight, each adjacent lateral subtree sees a different
// free interval on each level, including the continuation's own side branches.
function pathContourAction(problem, initialPolicy, initialPositions, deadline, budget) {
  const { index, task, region, config } = problem;
  const parents = [...task.pathChildren.keys()].filter(id => region.editableParents.has(id))
    .sort((a, b) => index.depth.get(b) - index.depth.get(a));
  if (!parents.some(id => getFocusedChildren(task, id).some(child =>
    Math.abs(initialPositions.get(id).x - initialPositions.get(child).x) > config.numericTolerance))) return null;
  // Identical side patterns keep their intrinsic geometry. An inexact match
  // may reshape only if the existing correspondence and order survive scoring.
  const protectedRoots = new Set(task.analysis.sideGroups.filter(group =>
    group.groups.some(match => match.similarity >= 1)).flatMap(group => group.roots));
  const candidates = [];
  for (const parent of parents) {
    const exits = getFocusedChildren(task, parent);
    if (exits.length !== 1) continue;
    const order = getPolicyChildren(index, initialPolicy, parent), slot = order.indexOf(exits[0]);
    for (const root of [order[slot - 1], order[slot + 1]]) {
      if (!root || protectedRoots.has(root)) continue;
      const ids = index.subtreeNodes.get(root);
      if (!ids.some(id => region.editableParents.has(id)) || ids.some(id => task.analysis.nodePaths.has(id))) continue;
      candidates.push(root);
    }
  }
  const flanks = new Set(candidates.sort((a, b) =>
    index.subtreeNodes.get(b).length - index.subtreeNodes.get(a).length).slice(0, 4));
  const changes = [], fitted = [];
  let policy = initialPolicy, positions = initialPositions;
  function simulate(edits) {
    const action = { type: "joint", changes: edits };
    const nextPolicy = applyAction(index, policy, action);
    const nextPositions = relayoutChangedParents(index, positions, policy, nextPolicy, action, config);
    return { nextPolicy, nextPositions };
  }
  function take(edits) {
    const { nextPolicy, nextPositions } = simulate(edits);
    changes.push(...edits);
    policy = nextPolicy;
    positions = nextPositions;
  }
  for (const parentId of parents) {
    if (now() > deadline) return null;
    const order = getPolicyChildren(index, policy, parentId);
    if (order.length < 2) continue;
    const exits = getFocusedChildren(task, parentId);
    if (exits.length === 1) {
      const routeChild = exits[0], slot = order.indexOf(routeChild);
      const route = buildRigidGeometry(index, positions, routeChild, new Map());
      for (const side of [-1, 1]) {
        const rootId = order[slot + side];
        if (!flanks.has(rootId)) continue;
        // Test the flank at the closest legal root spacing. Wider parts of the
        // neighboring outline eat into the slot only at their occupied depths.
        const distance = (getNode(index, rootId).width + getNode(index, routeChild).width) / 2 + config.minGap;
        const routeX = positions.get(rootId).x - side * distance;
        const walls = new Map();
        for (const [level, row] of route.contour) {
          walls.set(index.depth.get(routeChild) + level, side < 0
            ? { right: routeX + row.min - config.minGap }
            : { left: routeX + row.max + config.minGap });
        }
        const fit = fitContourToSlot({ index, positions, policy, rootId, walls,
          editableParents: region.editableParents, maxTrials: 12,
          canContinue: () => now() < deadline && budget.evaluatedCount + 1 < config.maxCandidateEvaluationsPerEvent,
          realize(edits) {
            budget.evaluatedCount++;
            return simulate(edits).nextPositions;
          } });
        if (fit) {
          take(fit.changes);
          fitted.push(rootId);
        }
      }
      // Derive the anchor from the packed coordinates rather than the
      // continuation's ordinal rank: wide flanks make those two values differ.
      const geometry = layoutEditableGeometry(index, parentId, positions, policy, new Set([parentId]), config, new Map());
      const first = geometry.positionsRel.get(order[0]), last = geometry.positionsRel.get(order.at(-1));
      const alpha = (geometry.positionsRel.get(routeChild) - first) / (last - first);
      if (Number.isFinite(alpha) && Math.abs((policy.anchor.get(parentId) ?? 0.5) - alpha) > 1e-6) {
        take([{ type: "anchor", parentId, alpha }]);
        continue;
      }
    }
    // An altered child contour can require its siblings to move even when
    // the parent's order and anchor remain identical.
    if (changes.some(change => isAncestor(index, parentId, change.parentId))) take([{ type: "repack", parentId }]);
  }
  return changes.length ? { type: "joint", family: "contour", changes, fitted } : null;
}

function generateActions(index, policy, positions, problem) {
  if (problem.config.maxCandidatesPerScan <= 0) return [];
  if (problem.task.kind === "PatternOutlier") return outlierGapActions(index, policy, positions, problem);
  const actions = [];
  const shapeParents = new Set(problem.task.compare?.matches.flatMap(({ a, b }) => [a, b]) || []);
  const parents = [...problem.region.editableParents].filter(id => !problem.region.contourParents?.has(id)).sort((left, right) => {
    if (problem.task.kind === "Compare" && problem.config.compareShapeLoss === "log") {
      const shapePriority = Number(shapeParents.has(right)) - Number(shapeParents.has(left));
      if (shapePriority) return shapePriority;
    }
    const delta = (problem.region.focusDistance.get(left) || 0) - (problem.region.focusDistance.get(right) || 0);
    return delta || left.localeCompare(right);
  });
  const priority = problem.task.kind === "Compare"
    ? ["order", "anchor", "gap"]
    : ["anchor", "gap", "order"];

  const signatures = new Set();
  const push = (action) => {
    const signature = JSON.stringify(action);
    if (!signatures.has(signature)) {
      signatures.add(signature);
      actions.push(action);
    }
  };

  if (problem.task.kind === "PathRelation") {
    for (const junction of problem.task.analysis.junctions) {
      const parentId = junction.id;
      if (!problem.region.editableParents.has(parentId)) continue;
      const order = getPolicyChildren(index, policy, parentId);
      const exits = order.filter(id => junction.neighbors.includes(id));
      if (exits.length < 2) continue;
      // Spread selected branches through available sibling slots, preserving
      // their previous left/right order and the order of intervening context.
      const context = order.filter(id => !exits.includes(id));
      const spread = Array(order.length);
      exits.forEach((id, i) => { spread[Math.round(i * (order.length - 1) / (exits.length - 1))] = id; });
      let j = 0;
      for (let i = 0; i < spread.length; i++) if (spread[i] === undefined) spread[i] = context[j++];
      const changes = [];
      if (getNode(index, parentId).orderPolicy !== "fixed" && !sameOrder(order, spread)) {
        changes.push({ type: "reorder", parentId, order: spread });
      }
      if ((policy.anchor.get(parentId) ?? 0.5) !== 0.5) changes.push({ type: "anchor", parentId, alpha: 0.5 });
      if (changes.length) push({ family: "order", type: "joint", changes });
    }
  }
  if (problem.task.pathChildren && !problem.task.patternGroups) {
    const changes = parents.flatMap(parentId => {
      const targets = getFocusedChildren(problem.task, parentId);
      const order = getPolicyChildren(index, policy, parentId);
      if (!targets.length || order.length < 2) return [];
      const first = positions.get(order[0]).x, last = positions.get(order.at(-1)).x;
      const targetX = targets.reduce((sum, id) => sum + positions.get(id).x, 0) / targets.length;
      return [{ type: "anchor", parentId, alpha: clamp((targetX - first) / Math.max(last - first, 1e-9), 0, 1) }];
    });
    if (changes.length) push({ family: "anchor", type: "joint", changes });
  }
  if (problem.task.compare || problem.task.patternGroups) {
    const keepReference = !!problem.task.patternGroups || problem.task.compare.rootIds?.length > 2;
    for (const group of problem.task.patternGroups || problem.task.compare.groups) {
      const changes = [];
      const matches = group.layoutMatches ?? group.matches;
      const mapping = new Map(matches.map(match => [match.a, match.b]));
      for (const { a, b } of matches) {
        if (!problem.region.editableParents.has(b) || (!keepReference && !problem.region.editableParents.has(a))) continue;
        const ac = getPolicyChildren(index, policy, a), bc = getPolicyChildren(index, policy, b);
        if (!ac.length || !bc.length) continue;
        const alphaA = policy.anchor.get(a) ?? 0.5, alphaB = policy.anchor.get(b) ?? 0.5;
        const alpha = keepReference ? alphaA : (alphaA + alphaB) / 2;
        if (alpha !== alphaA) changes.push({ type: "anchor", parentId: a, alpha });
        if (alpha !== alphaB) changes.push({ type: "anchor", parentId: b, alpha });
        const common = ac.map(id => mapping.get(id)).filter(id => bc.includes(id));
        const slots = new Set(common);
        let next = 0;
        const order = getNode(index, b).orderPolicy === "fixed" ? bc
          : bc.map(id => slots.has(id) ? common[next++] : id);
        if (order.some((id, i) => id !== bc[i])) changes.push({ type: "reorder", parentId: b, order });
        for (let i = 1; i < ac.length; i++) {
          const left = mapping.get(ac[i - 1]), right = mapping.get(ac[i]);
          if (!left || !right || order.indexOf(right) !== order.indexOf(left) + 1) continue;
          const gapA = getGapExtra(policy, ac[i - 1], ac[i]), gapB = getGapExtra(policy, left, right);
          const gapExtra = keepReference ? gapA : (gapA + gapB) / 2;
          if (gapExtra !== gapA) changes.push({ type: "gap", parentId: a, leftId: ac[i - 1], rightId: ac[i], gapExtra });
          if (gapExtra !== gapB) changes.push({ type: "gap", parentId: b, leftId: left, rightId: right, gapExtra });
        }
      }
      if (changes.length) push({ family: "anchor", type: "joint", changes });
    }
  }

  for (const family of priority) {
    for (const parentId of parents) {
      const node = getNode(index, parentId);
      const order = getPolicyChildren(index, policy, parentId);
      const focusedChildren = getFocusedChildren(problem.task, parentId);
      if (family === "order" && node.orderPolicy !== "fixed" && order.length > 1) {
        focusedChildren.forEach((childId) => {
          const currentIndex = order.indexOf(childId);
          if (currentIndex < 0) {
            return;
          }
          [-2, -1, 1, 2].forEach((offset) => {
            const toIndex = clamp(currentIndex + offset, 0, order.length - 1);
            if (toIndex !== currentIndex) {
              push({ family, type: "insert", parentId, childId, toIndex });
            }
          });
        });
        for (let indexInOrder = 0; indexInOrder < order.length - 1; indexInOrder += 1) {
          push({
            family,
            type: "swap",
            parentId,
            leftId: order[indexInOrder],
            rightId: order[indexInOrder + 1]
          });
        }
      }

      if (family === "anchor" && order.length > 0) {
        const currentAlpha = policy.anchor.get(parentId) ?? 0.5;
        const values = new Set([
          clamp(currentAlpha - problem.config.anchorStep / 4, 0, 1),
          clamp(currentAlpha + problem.config.anchorStep / 4, 0, 1),
          clamp(currentAlpha - problem.config.anchorStep, 0, 1),
          clamp(currentAlpha + problem.config.anchorStep, 0, 1),
          0.5
        ]);
        focusedChildren.forEach((childId) => {
          const childIndex = order.indexOf(childId);
          if (childIndex >= 0 && order.length > 1) {
            values.add(childIndex / (order.length - 1));
          }
        });
        [...values]
          .filter((value) => Math.abs(value - currentAlpha) > 1e-6)
          .sort((left, right) => Math.abs(left - currentAlpha) - Math.abs(right - currentAlpha))
          .forEach((alpha) => push({ family, type: "anchor", parentId, alpha }));
      }

      if (family === "gap" && order.length > 1) {
        const focusSet = new Set(focusedChildren);
        const adjacent = [];
        for (let indexInOrder = 0; indexInOrder < order.length - 1; indexInOrder += 1) {
          adjacent.push([order[indexInOrder], order[indexInOrder + 1]]);
        }
        adjacent.sort((left, right) => {
          const leftFocus = Number(focusSet.has(left[0]) || focusSet.has(left[1]));
          const rightFocus = Number(focusSet.has(right[0]) || focusSet.has(right[1]));
          return rightFocus - leftFocus || left[0].localeCompare(right[0]);
        });
        adjacent.forEach(([leftId, rightId]) => {
          const currentGap = getGapExtra(policy, leftId, rightId);
          const step = problem.config.gapStepRatio * problem.sX;
          const maxGap = Math.max(currentGap, problem.config.maxGapRatio * problem.sX);
          const nextValues = [clamp(currentGap + step, 0, maxGap), clamp(currentGap - step, 0, maxGap)];
          nextValues
            .filter((value) => Math.abs(value - currentGap) > 1e-6)
            .forEach((gapExtra) => push({ family, type: "gap", parentId, leftId, rightId, gapExtra }));
        });
      }
    }
  }

  // Reserve opportunities for every operation family. A wide parent's swaps
  // must not exhaust the scan before any alignment or spacing is evaluated.
  const queues = priority.map((family) => actions.filter((action) => action.family === family));
  const balanced = [];
  for (let offset = 0; queues.some((queue) => offset < queue.length); offset += 1) {
    for (const queue of queues) {
      if (queue[offset]) balanced.push(queue[offset]);
      if (balanced.length >= problem.config.maxCandidatesPerScan) return balanced;
    }
  }
  return balanced;
}

function applyAction(index, policy, action) {
  if (action.type === "joint") return action.changes.reduce((next, change) => applyAction(index, next, change), policy);
  const next = clonePolicy(policy);
  if (action.type === "reorder") { next.order.set(action.parentId, [...action.order]); return next; }
  if (action.type === "swap") {
    const order = getPolicyChildren(index, next, action.parentId);
    const leftIndex = order.indexOf(action.leftId);
    const rightIndex = order.indexOf(action.rightId);
    if (leftIndex >= 0 && rightIndex >= 0) {
      [order[leftIndex], order[rightIndex]] = [order[rightIndex], order[leftIndex]];
      next.order.set(action.parentId, order);
    }
    return next;
  }
  if (action.type === "insert") {
    const order = getPolicyChildren(index, next, action.parentId);
    const fromIndex = order.indexOf(action.childId);
    if (fromIndex >= 0) {
      const [childId] = order.splice(fromIndex, 1);
      const nextIndex = clamp(action.toIndex, 0, order.length);
      order.splice(nextIndex, 0, childId);
      next.order.set(action.parentId, order);
    }
    return next;
  }
  if (action.type === "anchor") {
    next.anchor.set(action.parentId, clamp(action.alpha, 0, 1));
    return next;
  }
  if (action.type === "gap") {
    const key = pairKey(action.leftId, action.rightId);
    if (action.gapExtra <= 1e-6) {
      next.gapExtra.delete(key);
    } else {
      next.gapExtra.set(key, action.gapExtra);
    }
    return next;
  }
  return next;
}

function diffChangedIds(index, previous, next) {
  const changed = [];
  for (const nodeId of index.preorder) {
    if (Math.abs(previous.get(nodeId).x - next.get(nodeId).x) > 1e-6) {
      changed.push(nodeId);
    }
  }
  return changed;
}

function freezeProblem(index, task, region, prevPositions, prevPolicy, config) {
  const rootNode = getNode(index, index.rootId);
  const sX = Math.max(config.minGap + rootNode.width, 1);
  return {
    index,
    task,
    region: { ...region, referencePositions: prevPositions },
    prevPositions,
    prevPolicy,
    metricTerms: buildMetricTerms(index, task, region, config, prevPositions, prevPolicy),
    sX,
    config
  };
}

function optimizePolicies(problem) {
  const start = now();
  let bestPositions = copyPointMap(problem.prevPositions);
  let bestPolicy = clonePolicy(problem.prevPolicy);
  let bestLoss = evaluate(problem.index, bestPositions, bestPolicy, problem);
  const acceptedActions = [];
  const rejectionCounts = new Map();
  let evaluatedCount = 0;
  let stopReason = problem.region.stopReason || "no-improvement";

  const checkShape = problem.task.kind === "Compare" || problem.task.kind === "PatternSearch";
  for (let scan = 0; scan < problem.config.maxScans; scan += 1) {
    if (checkShape && compareShapeCost(bestLoss) <= problem.config.numericTolerance) {
      stopReason = "already-aligned";
      break;
    }
    const actions = generateActions(problem.index, bestPolicy, bestPositions, problem);
    let accepted = false;
    for (const action of actions) {
      if (now() - start > problem.config.optimizeBudgetMs) {
        stopReason = "time-budget";
        return {
          target: bestPositions,
          policy: bestPolicy,
          changedIds: diffChangedIds(problem.index, problem.prevPositions, bestPositions),
          acceptedActions,
          lossesBefore: evaluate(problem.index, problem.prevPositions, problem.prevPolicy, problem),
          lossesAfter: bestLoss,
          stopReason,
          elapsedMs: now() - start,
          evaluatedCount,
          rejectionCounts
        };
      }
      if (evaluatedCount >= problem.config.maxCandidateEvaluationsPerEvent) {
        stopReason = "candidate-budget";
        return {
          target: bestPositions,
          policy: bestPolicy,
          changedIds: diffChangedIds(problem.index, problem.prevPositions, bestPositions),
          acceptedActions,
          lossesBefore: evaluate(problem.index, problem.prevPositions, problem.prevPolicy, problem),
          lossesAfter: bestLoss,
          stopReason,
          elapsedMs: now() - start,
          evaluatedCount,
          rejectionCounts
        };
      }
      if (acceptedActions.length >= problem.config.maxAcceptedActions) {
        stopReason = "action-budget";
        return {
          target: bestPositions,
          policy: bestPolicy,
          changedIds: diffChangedIds(problem.index, problem.prevPositions, bestPositions),
          acceptedActions,
          lossesBefore: evaluate(problem.index, problem.prevPositions, problem.prevPolicy, problem),
          lossesAfter: bestLoss,
          stopReason,
          elapsedMs: now() - start,
          evaluatedCount,
          rejectionCounts
        };
      }

      const candidatePolicy = applyAction(problem.index, bestPolicy, action);
      const candidatePositions = relayoutChangedParents(problem.index, bestPositions, bestPolicy, candidatePolicy, action, problem.config);
      evaluatedCount += 1;
      const feasibility = checkHardConstraints(problem.index, candidatePositions, candidatePolicy, problem.region, problem.config);
      if (!feasibility.ok) {
        rejectionCounts.set(feasibility.reason, (rejectionCounts.get(feasibility.reason) || 0) + 1);
        continue;
      }
      const candidateLoss = evaluate(problem.index, candidatePositions, candidatePolicy, problem);
      const improvesShape = !checkShape ||
        compareShapeCost(candidateLoss) < compareShapeCost(bestLoss) - problem.config.numericTolerance;
      const requiredFamilies = problem.task.kind === "Trace" ? ["continuity"]
        : problem.task.kind === "PathRelation" ? ["sharedTurn", "separation"] : [];
      const requiresTaskGain = problem.task.pathChildren || problem.task.kind === "PatternOutlier";
      const taskImproves = !requiresTaskGain || (
        candidateLoss.task < bestLoss.task - problem.config.numericTolerance &&
        requiredFamilies.every(name => (candidateLoss.taskByFamily[name] || 0) <=
          (bestLoss.taskByFamily[name] || 0) + problem.config.numericTolerance)
      );
      if (
        taskImproves && improvesShape &&
        candidateLoss.J < bestLoss.J - problem.config.epsilon &&
        candidateLoss.task <= bestLoss.task + problem.config.numericTolerance
      ) {
        bestPolicy = candidatePolicy;
        bestPositions = candidatePositions;
        bestLoss = candidateLoss;
        acceptedActions.push(action);
        accepted = true;
        stopReason = "no-improvement";
        break;
      }
    }
    if (!accepted) {
      stopReason = scan === problem.config.maxScans - 1 ? "scan-budget" : "no-improvement";
      break;
    }
  }

  return {
    target: bestPositions,
    policy: bestPolicy,
    changedIds: diffChangedIds(problem.index, problem.prevPositions, bestPositions),
    acceptedActions,
    lossesBefore: evaluate(problem.index, problem.prevPositions, problem.prevPolicy, problem),
    lossesAfter: bestLoss,
    stopReason,
    elapsedMs: now() - start,
    evaluatedCount,
    rejectionCounts
  };
}

// Leave part of the event budget for fitting after the ordinary task pass.
function beforeContourFit(config) {
  return { ...config,
    optimizeBudgetMs: config.optimizeBudgetMs - Math.min(40, config.optimizeBudgetMs / 4),
    maxCandidateEvaluationsPerEvent: config.maxCandidateEvaluationsPerEvent -
      Math.min(49, Math.floor(config.maxCandidateEvaluationsPerEvent / 5))
  };
}

// Place directly corresponding child blocks on the same local axis. Work up
// from the leaves so every parent sees the actual packed shape of its children.
function comparisonBlockCandidate(problem, result, group, placement, compact, canContinue, slotX) {
  const { index, region, config, task } = problem;
  const matches = group.layoutMatches ?? group.matches;
  const mapping = new Map(matches.map(({a, b}) => [a, b]));
  const bottomUp = matches.filter(({a, b}) => getNode(index, a).children.length && getNode(index, b).children.length)
    .sort((a, b) => index.depth.get(b.a) - index.depth.get(a.a));
  const changes = [], points = copyPointMap(result.target), policy = clonePolicy(result.policy);
  const referenceFixed = task.compare.rootIds.length > 2;
  for (const {a, b} of bottomUp) {
    if (!canContinue()) return null;
    const sourceOrder = getPolicyChildren(index, policy, a), peerOrder = getPolicyChildren(index, policy, b);
    const sourceCommon = sourceOrder.filter(id => peerOrder.includes(mapping.get(id))), peerCommon = sourceCommon.map(id => mapping.get(id));
    if (!sourceCommon.length) continue;
    const alreadyAligned = sourceCommon.every((id, i) => Math.abs(
      (points.get(id).x - points.get(a).x) - (points.get(peerCommon[i]).x - points.get(b).x)
    ) <= config.numericTolerance);
    // Keep already-matching local geometry, unless edited descendants require
    // their parent to be packed again around the updated contours.
    if (alreadyAligned && !changes.some(change =>
      isAncestor(index, a, change.parentId) || isAncestor(index, b, change.parentId))) continue;
    const referenceOffset = (points.get(sourceCommon[0]).x + points.get(sourceCommon.at(-1)).x) / 2 - points.get(a).x;
    for (const [parentId, common, oldOrder] of [[a, sourceCommon, sourceOrder], [b, peerCommon, peerOrder]]) {
      if (!region.editableParents.has(parentId) || (parentId === a && referenceFixed) || oldOrder.length < 2) continue;
      const parent = getNode(index, parentId), remaining = oldOrder.filter(id => !common.includes(id));
      let order = oldOrder;
      if (placement !== "preserve" && parent.orderPolicy !== "fixed") {
        // Keep unmatched arms stable within their group. Try the nearest
        // original side of the common block or the side away from the slot.
        const split = placement === "outside" ? (points.get(parentId).x < slotX ? remaining.length : 0)
          : remaining.filter(id => oldOrder.indexOf(id) < oldOrder.indexOf(common[0])).length;
        const proposed = [...remaining.slice(0, split), ...common, ...remaining.slice(split)];
        if (satisfiesPrecedence(proposed, parent.precedence)) order = proposed;
      }
      if (!sameOrder(oldOrder, order)) {
        changes.push({type: "reorder", parentId, order});
        policy.order.set(parentId, order);
      }
      if (compact) {
        for (let i = 1; i < order.length; i++) {
          const leftId = order[i - 1], rightId = order[i];
          if (getGapExtra(policy, leftId, rightId) <= config.numericTolerance) continue;
          changes.push({type: "gap", parentId, leftId, rightId, gapExtra: 0});
          policy.gapExtra.delete(pairKey(leftId, rightId));
        }
      }
      const geometry = layoutEditableGeometry(index, parentId, points, policy, new Set([parentId]), config, new Map());
      const offsets = geometry.positionsRel, x0 = offsets.get(order[0]), span = offsets.get(order.at(-1)) - x0;
      const midpoint = (offsets.get(common[0]) + offsets.get(common.at(-1))) / 2;
      const oldAlpha = policy.anchor.get(parentId) ?? 0.5;
      const alpha = clamp01((midpoint - x0 - (referenceFixed ? referenceOffset : 0)) / span);
      if (Math.abs(alpha - oldAlpha) > config.numericTolerance) {
        changes.push({type: "anchor", parentId, alpha});
        policy.anchor.set(parentId, alpha);
      }
      const parentX = points.get(parentId).x;
      const shift = (oldAlpha - alpha) * span;
      let repacked = false;
      for (const [id, dx] of offsets) {
        if (id === parentId) continue;
        const x = parentX + dx + shift;
        if (Math.abs(x - points.get(id).x) > config.numericTolerance) repacked = true;
        points.get(id).x = x;
      }
      if (repacked && !changes.some(change => change.parentId === parentId)) changes.push({type: "repack", parentId});
    }
  }
  return changes.length ? { changes, points, policy } : null;
}

function fitComparisonBackground(problem, region, slot, positions, policy, budget, canContinue, maxTrials) {
  const { index, config } = problem;
  if (!canContinue()) return null;
  const ids = index.subtreeNodes.get(slot.root);
  const movableNodes = new Set([...region.movableNodes, ...ids]);
  const parents = ids.filter(id => getNode(index, id).children.length > 1);
  const editableParents = new Set([...region.editableParents, ...parents]);
  if (!parents.length || movableNodes.size > config.maxMovableNodes || editableParents.size > config.maxEditableParents) return null;
  const fixedBoundaryNodes = new Set([...region.fixedBoundaryNodes].filter(id => !movableNodes.has(id)));
  const slotRegion = { ...region, movableNodes, fixedBoundaryNodes, editableParents,
    blockRoots: [...new Set([...region.blockRoots, slot.root])], referencePositions: problem.prevPositions };
  let trialPolicy;
  const fit = fitContourToSlot({ index, positions, policy, rootId: slot.root,
    walls: comparisonWalls(index, positions, slot, config.minGap), canContinue, maxTrials,
    realize(changes) {
      budget.evaluatedCount++;
      const action = { type: "joint", changes };
      trialPolicy = applyAction(index, policy, action);
      return relayoutChangedParents(index, positions, policy, trialPolicy, action, config);
    },
    accept(points) { return checkHardConstraints(index, points, trialPolicy, slotRegion, config).ok; }
  });
  if (!fit) return null;
  slotRegion.editableParents = new Set([...region.editableParents, ...fit.changes.map(change => change.parentId)]);
  return { ...fit, policy: applyAction(index, policy, { type: "joint", changes: fit.changes }),
    region: { editableParents: slotRegion.editableParents, movableNodes, fixedBoundaryNodes, blockRoots: slotRegion.blockRoots } };
}

function refineComparisonBlocks(problem, region, slots, result, canContinue) {
  const {index, config, task} = problem;
  for (const group of task.compare.groups) {
    const relevantSlots = slots.filter(slot => [group.rootA, group.rootB].some(
      id => slot.left.includes(id) || slot.right.includes(id)));
    if (!relevantSlots.length || !canContinue()) continue;
    const expanded = { ...problem, region };
    const before = evaluate(index, result.target, result.policy, expanded);
    if (compareShapeCost(before) <= config.numericTolerance) continue;
    let best = null;
    const slotX = (result.target.get(group.rootA).x + result.target.get(group.rootB).x) / 2;
    const ceilings = relevantSlots.map(slot => slotIntrusion(index, result.target, slot, config.minGap));
    const variants = [["outside", true], ["nearest", true], ["preserve", false],
      ["nearest", false], ["preserve", true], ["outside", false]];
    for (const [placement, compact] of variants) {
      if (!canContinue()) break;
      const trial = comparisonBlockCandidate(problem, result, group, placement, compact, canContinue, slotX);
      if (!trial || !canContinue()) continue;
      result.evaluatedCount++;
      const after = evaluate(index, trial.points, trial.policy, expanded);
      if (after.J >= (best?.loss ?? before).J - config.epsilon ||
          after.task >= before.task - config.numericTolerance ||
          ["correspondence", "alignment", "ordering"].some(name =>
            (after.taskByFamily[name] || 0) > (before.taskByFamily[name] || 0) + config.numericTolerance)) continue;
      let trialRegion = region, fits = true;
      // A better position for the matched branches can alter the slot itself.
      // Fit the interior against these candidate walls, then validate the whole drawing.
      for (const [i, slot] of relevantSlots.entries()) {
        const pressure = slotIntrusion(index, trial.points, slot, config.minGap);
        if (pressure <= ceilings[i] + config.numericTolerance) continue;
        const fit = slot.root !== null && fitComparisonBackground(problem, trialRegion, slot,
          trial.points, trial.policy, result, canContinue, 6);
        if (!fit || fit.costAfter > ceilings[i] + config.numericTolerance) { fits = false; break; }
        trial.points = fit.positions;
        trial.policy = fit.policy;
        trial.changes.push(...fit.changes);
        trialRegion = { ...trialRegion, ...fit.region };
      }
      if (!fits || !checkHardConstraints(index, trial.points, trial.policy,
        { ...trialRegion, referencePositions: problem.prevPositions }, config).ok) continue;
      const finalProblem = { ...problem, region: trialRegion };
      const loss = evaluate(index, trial.points, trial.policy, finalProblem);
      const original = evaluate(index, result.target, result.policy, finalProblem);
      const gain = original.J - loss.J;
      if (gain > Math.max(config.epsilon, best?.gain ?? 0)) best = { ...trial, loss, gain, region: trialRegion };
    }
    if (!best) continue;
    Object.assign(region, best.region);
    result.beforeJoint ??= result.target;
    result.acceptedActions.push({type: "joint", family: "jointComparisonContours", changes: best.changes});
    result.target = best.points;
    result.policy = best.policy;
    result.changedIds = diffChangedIds(index, problem.prevPositions, best.points);
    result.stopReason = "joint-comparison";
  }
}

function optimizeWithComparisonSlots(problem, region) {
  const { index, task, config } = problem;
  const slots = task.fitContours && task.compare?.rootIds
    ? comparisonSlots(index, problem.prevPolicy, task.compare.rootIds, true) : [];
  if (!slots.length || config.maxScans <= 0 || config.maxCandidatesPerScan <= 0) return optimizePolicies(problem);

  const start = now();
  const deadline = start + config.optimizeBudgetMs;
  const backgroundSlots = slots.filter(slot => slot.root !== null);
  const result = optimizePolicies(backgroundSlots.length ? { ...problem, config: beforeContourFit(config) } : problem);
  const canContinue = () => now() < deadline &&
    result.acceptedActions.length < config.maxAcceptedActions &&
    result.evaluatedCount < config.maxCandidateEvaluationsPerEvent;

  for (const slot of backgroundSlots) {
    if (!canContinue()) break;
    const fit = fitComparisonBackground(problem, region, slot, result.target, result.policy, result, canContinue, 48);
    if (!fit) continue;
    Object.assign(region, fit.region);
    result.acceptedActions.push({ type: "joint", family: "contourFit", parentId: slot.root,
      changes: fit.changes, costBefore: fit.costBefore, costAfter: fit.costAfter });
    result.target = fit.positions;
    result.policy = fit.policy;
    result.changedIds = diffChangedIds(index, problem.prevPositions, fit.positions);
    result.stopReason = "contour-fit";
  }
  // Re-evaluate clearance with both the selected silhouettes and the background
  // in their proposed positions, retaining the ordinary result as fallback.
  refineComparisonBlocks(problem, region, slots, result, canContinue);
  if (result.beforeJoint || result.stopReason === "contour-fit") {
    const expanded = { ...problem, region };
    result.lossesBefore = evaluate(index, problem.prevPositions, problem.prevPolicy, expanded);
    result.lossesAfter = evaluate(index, result.target, result.policy, expanded);
  }
  result.elapsedMs = now() - start;
  return result;
}

// The shape pass is a feasible candidate. The placement pass translates whole
// arms at their attachment forks, preserving every selected tree's internal
// topology and root-relative correspondence. Neighboring context may move.
function placementRegion(index, region, parentId, selected, policy, config) {
  const order = policy.order.get(parentId);
  const first = order.findIndex(id => selected.has(id)), last = order.findLastIndex(id => selected.has(id));
  const arms = order.slice(first, last + 1);
  const movableNodes = new Set(region.movableNodes);
  for (const root of arms) {
    const closure = index.subtreeNodes.get(root);
    if (closure.length > config.maxMovableNodes) return null;
    closure.forEach(id => movableNodes.add(id));
    if (movableNodes.size > config.maxMovableNodes) return null;
  }
  const editableParents = new Set([...region.editableParents, parentId]);
  if (editableParents.size > config.maxEditableParents) return null;
  // Those arms are mobile now, including former anchors. A sibling outside
  // the active slice never consumes the movement allowance. The attachment
  // parent is fixed by the surrounding boundary unless a wider fork moves it.
  const blockRoots = region.blockRoots.filter(root => !arms.some(arm => isAncestor(index, arm, root)));
  return { ...region, movableNodes, editableParents, blockRoots,
    fixedBoundaryNodes: new Set(index.preorder.filter(id => !movableNodes.has(id))) };
}

// For selections below different forks, the target-bearing arm can also move
// inside its own local gap toward the other selections (including below an
// ancestor too large to admit as a movable block).
function* approachOtherRoots(index, positions, policy, parentId, selected, roots, config) {
  const [arm, group] = selected.entries().next().value;
  const order = getPolicyChildren(index, policy, parentId);
  const others = roots.filter(id => !group.includes(id));
  if (!others.length) return;
  const center = ids => ids.reduce((sum, id) => sum + positions.get(id).x, 0) / ids.length;
  let desired = center(others) - center(group);
  const dx = positions.get(parentId).x - positions.get(arm).x;
  if (arm === order[0]) desired = Math.min(desired, dx);
  if (arm === order.at(-1)) desired = Math.max(desired, dx);
  const slot = attachmentSlot(index, positions, arm, config.minGap + getNode(index, parentId).width / 2);
  const trial = shiftInsideSlot(index, positions, arm, slot, desired);
  if (trial && Math.abs(trial.shift) > config.numericTolerance) yield { points: trial.moved, order };
}

function optimizeComparisonPlacement(problem, region) {
  const { index, task, config } = problem;
  if (!task.compare.placeSubtrees || config.maxScans <= 0 || config.maxCandidatesPerScan <= 0 ||
      config.maxCandidateEvaluationsPerEvent <= 0 || config.maxAcceptedActions <= 0) {
    return optimizeWithComparisonSlots(problem, region);
  }
  const roots = task.compare.rootIds;
  const forks = comparisonForks(index, roots, task.compare.lcaId).filter(([parent, selected]) =>
    placementRegion(index, region, parent, selected, problem.prevPolicy, config));
  if (!forks.length) return optimizeWithComparisonSlots(problem, region);
  const start = now(), deadline = start + config.optimizeBudgetMs;
  const constrained = { ...config,
    optimizeBudgetMs: config.optimizeBudgetMs - Math.min(22, config.optimizeBudgetMs / 6),
    maxCandidateEvaluationsPerEvent: config.maxCandidateEvaluationsPerEvent -
      Math.min(12, Math.floor(config.maxCandidateEvaluationsPerEvent / 12)),
    maxAcceptedActions: config.maxAcceptedActions - (config.maxAcceptedActions > 4 ? 1 : 0)
  };
  const result = optimizeWithComparisonSlots({ ...problem, config: constrained }, region);
  const open = () => now() < deadline && result.evaluatedCount < config.maxCandidateEvaluationsPerEvent &&
    result.acceptedActions.length < config.maxAcceptedActions;
  const inside = new Set(roots.flatMap(id => index.subtreeNodes.get(id)));
  const anchored = result.target, anchoredPolicy = result.policy;
  const before = rootDistances(anchored, roots);
  // No-op has zero gain and zero motion. Compare all alternatives against
  // the same frame rather than accepting whichever ancestor is visited first.
  let best = null;
  function tryPlacement(points, orders, proposed, limitedSlide = null) {
    if (!open()) return;
    result.evaluatedCount++;
    const after = rootDistances(points, roots);
    const gain = before.mean - after.mean;
    if (gain < Math.max(1, config.minGap / 4) || after.span > before.span + config.numericTolerance) return;
    const motion = placementMotion(points, anchored, inside);
    const score = gain - 0.20 * motion.rms - 0.30 * motion.outsideRms;
    if (score <= (best?.score ?? 0) + config.numericTolerance) return;

    const changes = [];
    let policy = anchoredPolicy;
    for (const [parentId, order] of orders) {
      if (!sameOrder(policy.order.get(parentId), order)) {
        const reorder = { type: "reorder", parentId, order };
        changes.push(reorder);
        policy = applyAction(index, policy, reorder);
      }
      const attachment = attachmentPolicy(index, policy, points, parentId, config);
      if (!attachment) return;
      const edits = attachment.filter(edit => edit.type === "anchor"
        ? Math.abs(edit.alpha - (policy.anchor.get(parentId) ?? 0.5)) > config.numericTolerance
        : Math.abs(edit.gapExtra - getGapExtra(policy, edit.leftId, edit.rightId)) > config.numericTolerance);
      changes.push(...edits);
      policy = applyAction(index, policy, {type: "joint", changes: edits});
    }
    const local = { ...problem, region: { ...proposed, referencePositions: problem.prevPositions } };
    // Keep extra ink clearance when sliding already-aligned blocks. An
    // existing near miss from the internal pass may stay at its distance.
    const feasible = checkHardConstraints(index, points, policy, local.region, config,
      { reference: anchored, padding: 3 });
    if (!feasible.ok) return feasible.obstruction;
    const original = evaluate(index, anchored, anchoredPolicy, local), loss = evaluate(index, points, policy, local);
    if (compareShapeCost(loss) > compareShapeCost(original) + config.numericTolerance) return;
    const parentIds = [...orders.keys()];
    best = { points, policy, after, motion, score, proposed,
      action: { type: "joint", family: "comparisonPlacement", parentId: parentIds[0], parentIds, changes, limitedSlide } };
  }

  function consider(points, orders, proposed) {
    let obstruction = tryPlacement(points, orders, proposed);
    if (!obstruction) return;
    // A shorter slide can still save space before a long edge reaches a
    // neighboring circle. Interpolate whole blocks only for unchanged order;
    // interpolating a permutation would move siblings across one another.
    for (const [id, order] of orders) {
      if (!sameOrder(order, anchoredPolicy.order.get(id))) return;
    }
    for (let eighths = 7; eighths > 0 && open(); eighths--) {
      const fraction = eighths / 8;
      const partial = new Map(anchored);
      for (const [id, target] of points) {
        const start = anchored.get(id);
        if (target.x !== start.x) partial.set(id, { x: start.x + (target.x - start.x) * fraction, y: start.y });
      }
      obstruction = tryPlacement(partial, orders, proposed, { fraction, obstruction });
      if (!obstruction) break;
    }
  }

  // Try the selected roots themselves together, before allowing any surrounding
  // arm into the movement set. The two roots can be under different parents.
  const selectedOnly = open()
    ? slideSelectedRoots(index, anchored, anchoredPolicy, roots, inside, config.minGap)
    : anchored;
  if (selectedOnly !== anchored) {
    let proposed = region;
    const orders = new Map();
    for (const root of roots) {
      if (Math.abs(selectedOnly.get(root).x - anchored.get(root).x) <= config.numericTolerance) continue;
      const parentId = index.parent.get(root);
      proposed = placementRegion(index, proposed, parentId, new Set([root]), anchoredPolicy, config);
      if (!proposed) break;
      orders.set(parentId, anchoredPolicy.order.get(parentId));
    }
    if (proposed && orders.size) consider(selectedOnly, orders, proposed);
  }
  for (const [parentId, selected] of forks) {
    if (!open()) break;
    const proposed = placementRegion(index, region, parentId, selected, anchoredPolicy, config);
    if (!proposed) continue;
    const variants = selected.size > 1
      ? forkPlacements(index, anchored, anchoredPolicy, parentId, selected, config.minGap)
      : approachOtherRoots(index, anchored, anchoredPolicy, parentId, selected, roots, config);
    let tried = 0;
    for (const { points, order } of variants) {
      if (!open() || tried++ >= config.maxCandidatesPerScan) break;
      consider(points, new Map([[parentId, order]]), proposed);
    }
  }
  if (best) {
    result.beforePlacement = anchored;
    result.target = best.points;
    result.policy = best.policy;
    result.acceptedActions.push(best.action);
    Object.assign(region, best.proposed);
    result.placement = { rootIds: [...roots], parentId: best.action.parentId, parentIds: best.action.parentIds,
      spanBefore: before.span, spanAfter: best.after.span, meanDistanceBefore: before.mean, meanDistanceAfter: best.after.mean,
      motionRms: best.motion.rms, outsideMotionRms: best.motion.outsideRms, score: best.score,
      movedOutsideSelection: diffChangedIds(index, anchored, result.target).filter(id => !inside.has(id)) };
  }
  if (result.beforePlacement) {
    result.changedIds = diffChangedIds(index, problem.prevPositions, result.target);
    result.stopReason = "comparison-placement";
    result.lossesBefore = evaluate(index, problem.prevPositions, problem.prevPolicy, { ...problem, region });
    result.lossesAfter = evaluate(index, result.target, result.policy, { ...problem, region });
  }
  result.elapsedMs = now() - start;
  return result;
}

// Encode the actual positions of the sibling roots after sliding one flank.
// This lets the next incremental event reuse the same native anchor/gap policy.
function attachmentPolicy(index, policy, points, parentId, config) {
  const order = getPolicyChildren(index, policy, parentId);
  const edits = [], merged = new Map(), cache = new Map();
  const first = points.get(order[0]).x, last = points.get(order.at(-1)).x;
  const parentX = points.get(parentId).x;
  if (order.length < 2 || parentX < first - 1e-6 || parentX > last + 1e-6) return null;
  edits.push({ type: "anchor", parentId, alpha: (parentX - first) / (last - first) });
  for (const [i, child] of order.entries()) {
    const contour = buildRigidGeometry(index, points, child, cache).contour;
    const offset = points.get(child).x - first;
    if (i > 0) {
      let required = 0;
      for (const [depth, row] of contour) {
        if (merged.has(depth)) required = Math.max(required, merged.get(depth).max + config.minGap - row.min);
      }
      if (required > offset + 1e-6) return null;
      edits.push({ type: "gap", parentId, leftId: order[i - 1], rightId: child, gapExtra: Math.max(0, offset - required) });
    }
    mergeContour(merged, contour, offset, 0);
  }
  return edits;
}

// Keep every route vertex in place. An exact peer can slide toward the reference
// attachment offset, while a different pattern can shorten its own long stem.
function refinePathSides(problem, result, deadline) {
  const { index, task, config, region } = problem;
  const goals = sideAttachmentGoals(index, task.analysis, result.target, region.editableParents, problem.sX);
  const goalByRoot = new Map(goals.map(g => [g.root, g]));
  const exactRoots = new Set(task.analysis.sideGroups.flatMap(group => group.groups
    .filter(match => match.similarity >= 1).flatMap(match => [match.rootA, match.rootB])));
  const sideRoots = new Set(task.analysis.steps.flatMap(step => step.branches.flat()));
  const canTry = () => now() < deadline && result.evaluatedCount < config.maxCandidateEvaluationsPerEvent &&
    result.acceptedActions.length < config.maxAcceptedActions;
  for (const goal of goals.slice(0, 8)) {
    if (!canTry()) break;
    const { root, parent, target, exact } = goal;
    const original = result.target, basePolicy = result.policy, before = result.lossesAfter;
    const dx = original.get(root).x - original.get(parent).x, desired = target - dx;
    const slot = attachmentSlot(index, original, root, config.minGap);
    let best = null;
    function tryShift(points, changes, freeSpace = slot, neighborRoot = null) {
      if (!canTry()) return;
      result.evaluatedCount++;
      const slide = shiftInsideSlot(index, points, root, freeSpace, desired);
      if (!slide) return;
      const error = Math.abs(desired - slide.shift);
      if (error >= Math.abs(desired) - 1e-6 || (best && error >= best.error - 1e-6)) return;
      const edits = attachmentPolicy(index, basePolicy, slide.moved, parent, config);
      if (!edits) return;
      const action = { type: "joint", family: "pathSideFit", root, parentId: parent,
        matched: exact, neighborRoot, offsetBefore: dx, offsetAfter: dx + slide.shift, targetOffset: target,
        changes: [...changes, ...edits] };
      const policy = applyAction(index, basePolicy, action);
      if (!checkHardConstraints(index, slide.moved, policy, region, config).ok) return;
      const loss = evaluate(index, slide.moved, policy, problem);
      if (compareShapeCost(loss) > compareShapeCost(before) + config.numericTolerance ||
          loss.task > before.task + config.numericTolerance ||
          (loss.taskByFamily.ordering || 0) > (before.taskByFamily.ordering || 0) + config.numericTolerance) return;
      best = { error, points: slide.moved, policy, loss, action };
    }
    tryShift(original, []);
    function reshape(id, walls) {
      if (!canTry() || index.subtreeNodes.get(id).length <= 2) return null;
      return fitContourToSlot({ index, positions: original, policy: basePolicy, rootId: id, walls,
        editableParents: region.editableParents, canContinue: () => canTry() &&
          result.evaluatedCount + 1 < config.maxCandidateEvaluationsPerEvent, maxTrials: 8,
        realize(changes) {
          result.evaluatedCount++;
          const joint = { type: "joint", changes };
          const policy = applyAction(index, basePolicy, joint);
          return relayoutChangedParents(index, original, basePolicy, policy, joint, config);
        } });
    }
    // Exact peers keep the complete internal shape that the comparison aligned.
    if (!exact && (!best || best.error > 1)) {
      const walls = new Map([...slot].map(([level, row]) =>
        [level, { left: row.left - desired, right: row.right - desired }]));
      const fit = reshape(root, walls);
      if (fit) tryShift(fit.positions, fit.changes);
    }

    // When a different lateral branch forms the limiting wall, try fitting
    // that neighbor's profile too. A route vertex or exact pattern is pinned.
    if ((!best || best.error > 1) && canTry()) {
      const left = desired < 0;
      const limits = [...slot.values()].map(row => ({ id: left ? row.leftId : row.rightId,
        clearance: left ? row.min - row.left : row.right - row.max }));
      const stop = limits.reduce((a, b) => b.clearance < a.clearance ? b : a);
      let neighbor = stop.id;
      while (neighbor != null && !sideRoots.has(neighbor)) neighbor = index.parent.get(neighbor);
      if (neighbor != null && neighbor !== root && !exactRoots.has(neighbor) &&
          !isAncestor(index, neighbor, root) && !isAncestor(index, root, neighbor) &&
          region.movableNodes.has(neighbor)) {
        const walls = attachmentSlot(index, original, neighbor, config.minGap);
        const other = goalByRoot.get(neighbor);
        if (other) {
          const neighborShift = other.target - (original.get(neighbor).x - original.get(other.parent).x);
          if (Math.sign(neighborShift) === Math.sign(desired)) {
            const shift = shiftInsideSlot(index, original, neighbor, walls, neighborShift);
            if (shift && Math.abs(shift.shift) > 1e-6) {
              const edits = attachmentPolicy(index, basePolicy, shift.moved, other.parent, config);
              if (edits) tryShift(shift.moved, edits, attachmentSlot(index, shift.moved, root, config.minGap), neighbor);
            }
          }
        }
        for (const [depth, row] of walls) {
          const flank = slot.get(depth);
          if (!flank) continue;
          if (left) row.right = Math.min(row.right, flank.min + desired - config.minGap);
          else row.left = Math.max(row.left, flank.max + desired + config.minGap);
        }
        const fit = reshape(neighbor, walls);
        if (fit) tryShift(fit.positions, fit.changes, attachmentSlot(index, fit.positions, root, config.minGap), neighbor);
      }
    }
    if (!best) continue;
    result.beforeJoint ??= result.target;
    result.target = best.points;
    result.policy = best.policy;
    result.lossesAfter = best.loss;
    result.acceptedActions.push(best.action);
    result.changedIds = diffChangedIds(index, problem.prevPositions, best.points);
    result.stopReason = "path-side-fit";
  }
}

// Preserve the submitted task's ordinary optimum before attempting the joint
// packing change. A failed fit must keep the successful comparison/trace.
function optimizeLocal(problem) {
  const { index, task, region, config } = problem;
  if (!task.pathChildren || !task.fitContours) return optimizePolicies(problem);
  const ordinary = { ...problem, config: beforeContourFit(config), region: { ...region, editableParents: new Set(
    [...region.editableParents].filter(id => !region.contourParents.has(id))) },
    metricTerms: problem.metricTerms.filter(term => task.kind !== "PathPattern" ||
      !["continuity", "straightness"].includes(term.family)) };
  const start = now(), deadline = start + config.optimizeBudgetMs;
  const result = optimizePolicies(ordinary);
  result.lossesBefore = evaluate(index, problem.prevPositions, problem.prevPolicy, problem);
  result.lossesAfter = evaluate(index, result.target, result.policy, problem);
  if (now() >= deadline || result.evaluatedCount >= config.maxCandidateEvaluationsPerEvent ||
      result.acceptedActions.length >= config.maxAcceptedActions || config.maxScans <= 0 ||
      config.maxCandidatesPerScan <= 0) return result;

  const action = pathContourAction(problem, result.policy, result.target, deadline, result);
  if (action && now() < deadline) {
    const policy = applyAction(index, result.policy, action);
    const points = relayoutChangedParents(index, result.target, result.policy, policy, action, config);
    const feasible = checkHardConstraints(index, points, policy, problem.region, config);
    result.evaluatedCount++;
    if (feasible.ok) {
      const before = result.lossesAfter, after = evaluate(index, points, policy, problem);
      const preserve = task.kind === "PathPattern" ? ["ordering", "stepOffset"]
        : task.kind === "PathRelation" ? ["sharedTurn", "separation", "sharedOffset"] : [];
      const noWorse = family => (after.taskByFamily[family] || 0) <=
        (before.taskByFamily[family] || 0) + config.numericTolerance;
      if (noWorse("continuity") && preserve.every(noWorse) &&
          (task.kind !== "PathPattern" || compareShapeCost(after) <= compareShapeCost(before) + config.numericTolerance) &&
          after.J < before.J - config.epsilon && after.task < before.task - config.numericTolerance) {
        result.target = points;
        result.policy = policy;
        result.lossesAfter = after;
        result.changedIds = diffChangedIds(index, problem.prevPositions, points);
        result.acceptedActions.push(action);
        result.stopReason = "path-contour-fit";
      }
    } else {
      result.rejectionCounts.set(feasible.reason, (result.rejectionCounts.get(feasible.reason) || 0) + 1);
    }
  }
  if (task.kind === "PathPattern") refinePathSides(problem, result, deadline);
  result.elapsedMs = now() - start;
  return result;
}

function materializeLayout(index, positions, policy, dataset, task, report) {
  const nodes = index.preorder.map((nodeId) => {
    const node = getNode(index, nodeId);
    const point = positions.get(nodeId);
    return {
      id: node.id,
      label: node.label,
      parentId: node.parentId,
      childIds: getPolicyChildren(index, policy, node.id),
      depth: node.depth,
      subtreeSize: node.subtreeSize,
      weight: node.weight,
      radius: node.radius,
      width: node.width,
      height: node.height,
      x: point.x,
      y: point.y
    };
  });
  const nodeMap = new Map(nodes.map((node) => [node.id, node]));
  const links = [];
  nodes.forEach((node) => {
    node.childIds.forEach((childId) => {
      links.push({ source: nodeMap.get(node.id), target: nodeMap.get(childId) });
    });
  });
  const maxX = Math.max(...nodes.map((node) => node.x));
  const minX = Math.min(...nodes.map((node) => node.x));
  const maxY = Math.max(...nodes.map((node) => node.y));
  return {
    dataset,
    task,
    policy: {
      mode: task.mode,
      path: task.trace?.path || [],
      optimizePath: task.trace?.optimizePath || [],
      compareBranches: task.compare
        ? {
            lcaId: task.compare.lcaId,
            branchAId: task.compare.branchAId,
            branchBId: task.compare.branchBId
          }
        : null,
      ordering: taskModes[task.mode].ordering,
      alignment: taskModes[task.mode].alignment,
      objective: taskModes[task.mode].objective
    },
    nodes,
    links,
    bounds: {
      minX,
      maxX,
      minY: 0,
      maxY,
      width: maxX - minX + 240,
      height: maxY + 220
    },
    metrics: report.lossesAfter,
    report
  };
}

function defaultAnimationStrategy(result, previousPolicy) {
  // User permits intermediate crossings: preserve node identity throughout.
  return "interpolate";
}

export function createIncrementalLayoutSession(datasetId, overrides = {}) {
  const config = { ...defaultConfig, ...overrides };
  const dataset = datasets[datasetId] || datasets.balanced;
  const root = normalizeRoot(dataset.root);
  const baseline = buildLayout(dataset.id, { root, alignment: "center" });
  const index = createIndex(root, baseline);
  index.structureMatcher = createStructureMatcher(index);
  const minGap = Math.max(18, Math.round((baseline.options?.siblingGap || 124) * 0.18));
  config.minGap = Number.isFinite(overrides.minGap) ? overrides.minGap : minGap;
  const initial = buildInitialPositions(index);
  index.initialGapExtra = captureInitialClearance(index, initial, config.minGap);
  const policy = createDefaultPolicy(index);
  return {
    datasetId: dataset.id,
    dataset,
    root,
    baseline,
    index,
    config,
    initial,
    target: copyPointMap(initial),
    display: copyPointMap(initial),
    policy,
    revision: 0,
    treeVersion: 1,
    lastTask: resolveTask(index, { mode: "overview" }, config),
    lastResult: null
  };
}

export function updateIncrementalLayoutSession(session, rawTask = { mode: "overview" }) {
  session.revision += 1;
  const task = resolveTask(session.index, rawTask, session.config);
  task.fitContours = rawTask?.fitContours === true;
  const region = buildRegion(session.index, task, session.config);
  const taskContext = { ...task, mode: task.mode };
  const previousPolicy = clonePolicy(session.policy);

  let result;
  if (!task.valid || region.stopReason) {
    const frozen = freezeProblem(
      session.index,
      taskContext,
      region,
      session.target,
      session.policy,
      session.config
    );
    const unchangedLoss = evaluate(session.index, session.target, session.policy, frozen);
    result = {
      target: copyPointMap(session.target),
      policy: clonePolicy(session.policy),
      changedIds: [],
      acceptedActions: [],
      lossesBefore: unchangedLoss,
      lossesAfter: unchangedLoss,
      stopReason: region.stopReason || task.stopReason || "empty-region",
      elapsedMs: 0,
      evaluatedCount: 0,
      rejectionCounts: new Map()
    };
  } else {
    const frozen = freezeProblem(
      session.index,
      taskContext,
      region,
      session.target,
      session.policy,
      session.config
    );
    result = task.kind === "Compare" ? optimizeComparisonPlacement(frozen, region) : optimizeLocal(frozen);
    session.target = copyPointMap(result.target);
    session.policy = clonePolicy(result.policy);
  }

  const awareLayout = materializeLayout(session.index, session.target, session.policy, session.dataset, taskContext, {
    ...result,
    metricVersions: { proximity: "proximity-log-v2", spacing: "baseline-clearance-v1",
      compareShape: session.config.compareShapeLoss === "clamped" ? "clamped-v1" : "log-v2" },
    region,
    summary: task.summary,
    revision: session.revision,
    animationStrategy: defaultAnimationStrategy(result, previousPolicy),
    task
  });
  const baselineFrozen = freezeProblem(
    session.index,
    taskContext,
    region,
    session.initial,
    createDefaultPolicy(session.index),
    session.config
  );
  const baselineMetrics = evaluate(
    session.index,
    session.initial,
    createDefaultPolicy(session.index),
    baselineFrozen
  );
  session.lastTask = taskContext;
  session.lastResult = awareLayout;
  return { aware: awareLayout, baseline: session.baseline, baselineMetrics, task: taskContext };
}

export function originalBrt(datasetId) {
  return buildLayout(datasetId, { alignment: "center" });
}

export function taskAwareBrt(datasetId, task = { mode: "overview" }) {
  const session = createIncrementalLayoutSession(datasetId);
  return updateIncrementalLayoutSession(session, task).aware;
}

export function evaluateLayout(layout) {
  return layout.metrics || null;
}

export function listNodes(root) {
  return listTreeNodes(root);
}
