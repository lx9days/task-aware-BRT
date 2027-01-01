import { renderTreeLegend } from "./treeLegend.js?v=inspect-1";
import { createPatternControls, isPatternMode } from "./patternControls.js?v=sketch-1";
import { createPathControls, isPathMode, previewPathPattern, showPathAnalysis } from "./pathControls.js?v=sketch-1";
import { installSketch } from "./sketchController.js";
import { compareGroupColors } from "./comparisonDiff.js?v=comparison-rules-3";
import { datasets } from "./layout.js";
import {
  createIncrementalLayoutSession,
  listNodes,
  taskModes,
  updateIncrementalLayoutSession
} from "./taskAwareLayout.js?v=sketch-1";

import { createFocusDisplay } from "./focusDisplay.js?v=comparison-rules-3";
import { updateFocusSurface } from "./focusSurface.js?v=inspect-1";
import { resolveFocusTargets } from "./focusTargets.js?v=inspect-1";
import { inspectionCamera } from "./inspectionViewport.js";
import { packingTargets, packTask, packingStep, outline } from "./subtreeScale.js?v=sketch-1";
import { planSpatial, applySpatial } from "./spatialPacking.js?v=path-scope-2";

const d3 = window.d3;
const elements = Object.fromEntries([
  "packing-replay", "packing-pause",
  "packing-method", "spatial-info", "path-scope", "path-scope-field",
  "packing-example", "packing-tools", "packing-scale", "packing-value", "packing-outline", "packing-info", "packing-auto",
  "task-buttons", "dataset-select", "compare-controls", "compare-count", "slot-c", "slot-d",
  "path-controls", "pattern-controls", "policy-task", "policy-ordering",
  "policy-alignment", "policy-objective", "policy-stop", "policy-actions",
  "policy-region", "selection-note", "aware-tree",
  "compare-hint", "run-compare", "aware-metrics", "aware-description", "reset-layout",
  "layout-stage", "layout-stage-field", "reset-view", "focus-node", "focus-zoom", "focus-dim", "focus-pick", "focus-back", "focus-status"
].map((id) => [id, document.getElementById(id)]));

const compareSelects = ["a", "b", "c", "d"].map(slot => document.getElementById("compare-" + slot));
const state = { datasetId: "shapeZoo", mode: "overview", compareRoots: [null, null] };
const viewportState = new Map();
let comparisonHighlight = null;
let pathHighlight = null;
let patternHighlight = null;
let session = createIncrementalLayoutSession(state.datasetId);
let animation = null;
let animationFrameId = 0;
let packingMotion = null;
let packingFrame = null;
let packingScope = null;
let spatialPlan = null;
let latestAware = updateIncrementalLayoutSession(session, { mode: "overview" });
let visibleNodes = [];

let focusDisplay = createFocusDisplay();
let focusFrame = 0;
let focusTask = null;
let pickingFocus = false;

let inspectionId = null;
let focusTargets;
let cameraBeforeInspection = null;
let cameraMotion = null;
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

function cameraSnapshot() {
  const { tx, ty, scale, userInteracted, initialized } = getViewport(elements["aware-tree"]);
  return { tx, ty, scale, userInteracted, initialized };
}

function startCameraMotion(restore = null) {
  cameraMotion = { from: cameraSnapshot(), start: performance.now(), restore };
}

function clearInspection(animate = false) {
  pickingFocus = false;
  inspectionId = null;
  elements["focus-node"].value = "";
  if (cameraBeforeInspection) {
    if (animate) startCameraMotion(cameraBeforeInspection);
    else Object.assign(getViewport(elements["aware-tree"]), cameraBeforeInspection);
  } else if (!animate && cameraMotion?.restore) {
    Object.assign(getViewport(elements["aware-tree"]), cameraMotion.restore);
  }
  if (!animate) cameraMotion = null;
  cameraBeforeInspection = null;
}

function inspectNode(id) {
  cameraBeforeInspection ??= cameraMotion?.restore ?? cameraSnapshot();
  startCameraMotion();
  pickingFocus = true;
  inspectionId = id;
  elements["focus-node"].value = id;
  syncFocus();
  redrawCanvas();
}

function leaveInspection() {
  const restoreButtonFocus = document.activeElement === elements["focus-back"];
  clearInspection(true);
  syncFocus();
  redrawCanvas();
  if (restoreButtonFocus) elements["focus-pick"].focus({ preventScroll: true });
}

function clearTaskFocus() {
  hideLayoutStages();
  focusTask = null;
  clearInspection();
}

function hideLayoutStages() {
  clearPackingMotion();
  packingScope = null;
  elements["packing-tools"].hidden = true;
  elements["focus-zoom"].disabled = false;
  elements["layout-stage-field"].hidden = true;
  elements["layout-stage"].value = "final";
  elements["aware-metrics"].hidden = false;
}

// Editing a task keeps the current drawing. Label its origin separately from
// the pending task; none of the previous task's measurements describe a draft.
function showDraft() {
  hideLayoutStages();
  const mode = taskModes[state.mode];
  const previous = latestAware.task.mode;
  const title = id => id === "compare" ? "子树比较" : taskModes[id].label;
  const origin = previous === "overview" ? "标准 BRT" : "上次提交的「" + title(previous) + "」布局";
  elements["aware-description"].textContent = "当前画布为" + origin + "，等待提交「" + title(state.mode) + "」。";
  elements["aware-metrics"].hidden = true;
  elements["policy-task"].textContent = state.mode;
  elements["policy-ordering"].textContent = mode.ordering;
  elements["policy-alignment"].textContent = mode.alignment;
  elements["policy-objective"].textContent = mode.objective;
  elements["policy-stop"].textContent = "等待提交";
  elements["policy-actions"].textContent = "—";
  elements["policy-region"].textContent = "—";
}

function focusOptions() {
  return { zoom: !elements["focus-zoom"].disabled && elements["focus-zoom"].checked, dim: elements["focus-dim"].checked };
}

function syncFocus() {
  const opts = focusOptions();
  focusTargets = resolveFocusTargets(session.index, {
    mode: state.mode, task: focusTask, inspectId: inspectionId
  });
  focusDisplay.configure(focusTargets, opts, reduceMotion.matches ? 0 : 500);
  elements["focus-pick"].hidden = pickingFocus;
  elements["focus-back"].hidden = !pickingFocus;
  elements["focus-back"].textContent = inspectionId ? "返回任务视图" : "取消点选";
  elements["aware-tree"].classList.toggle("is-inspecting", pickingFocus);
  let status = focusTargets.focusIds.size ? "跟随已提交的任务" : "提交任务后自动聚焦，也可手动查看";
  if (pickingFocus) status = inspectionId
    ? focusTargets.description + " · 再点此节点或按 Esc 返回"
    : "点一个节点查看，再点空白处或按 Esc 取消";
  elements["focus-status"].textContent = status;
  updateLegend();
}

const pathControls = createPathControls({
  fillChoices: choices,
  onEdit(pairs) {
    showDraft();
    clearInspection();
    syncFocus();
    pathHighlight = state.mode === "pathPattern" ? previewPathPattern(session.index, pairs) : null;
    elements["selection-note"].textContent = "路径端点已更新，等待运行。";
    updateLegend();
    redrawCanvas();
  },
  onStartRound: restorePreviousComparison,
  onClear: clearTaskFocus,
  onRun(paths) { runTask({ paths }); }
});

const patternControls = createPatternControls({
  fillChoices: choices,
  onEdit() {
    showDraft();
    clearInspection();
    syncFocus();
    patternHighlight = null;
    elements["selection-note"].textContent = "条件已更新，等待运行。";
    updateLegend();
    redrawCanvas();
  },
  onRun(patternOptions) { runTask({ patternOptions }); },
  locate(id) {
    inspectNode(id);
  }
});

function resetPatternControls() {
  patternHighlight = null;
  if (!isPatternMode(state.mode)) return;
  const dataset = datasets[state.datasetId];
  patternControls.reset(state.mode, listNodes(dataset.root), dataset);
}

function resetPathControls() {
  pathHighlight = null;
  if (!isPathMode(state.mode)) return;
  const dataset = datasets[state.datasetId];
  const examples = state.mode === "pathPattern" ? dataset.suggestedPathPatterns ?? dataset.suggestedPaths : dataset.suggestedPaths;
  pathControls.reset(state.mode, listNodes(dataset.root), examples);
}

function copyPointMap(source) {
  return new Map([...source].map(([id, point]) => [id, { ...point }]));
}

function getViewport(svgElement) {
  if (!viewportState.has(svgElement.id)) {
    viewportState.set(svgElement.id, {
      initialized: false,
      userInteracted: false,
      tx: 0,
      ty: 0,
      scale: 1,
      suppressClickUntil: 0,
      pointerId: null,
      lastPointerX: 0,
      lastPointerY: 0,
      movedDistance: 0
    });
  }
  return viewportState.get(svgElement.id);
}

function fitViewportToLayout(svgElement, layout) {
  const camera = getViewport(svgElement);
  const width = Math.max(svgElement.clientWidth, 320);
  const height = Math.max(svgElement.clientHeight, 440);
  const padding = 48;
  const scale = Math.max(0.08, Math.min(
    (width - 2 * padding) / Math.max(layout.bounds.width, 1),
    (height - 2 * padding) / Math.max(layout.bounds.height, 1),
    1.2
  ));
  camera.scale = scale;
  camera.tx = (width - layout.bounds.width * scale) / 2 - (layout.bounds.minX - 120) * scale;
  camera.ty = (height - layout.bounds.height * scale) / 2;
  camera.initialized = true;
  camera.userInteracted = false;
  svgElement.classList.remove("is-panning");
}

function applyViewportTransform(svgElement) {
  const camera = getViewport(svgElement);
  const viewport = svgElement.querySelector("g.viewport");
  if (!viewport || !camera.initialized) {
    return;
  }
  viewport.setAttribute("transform", `translate(${camera.tx},${camera.ty}) scale(${camera.scale})`);
}

function resetAllViewports() {
  viewportState.forEach((camera) => {
    camera.initialized = false;
    camera.userInteracted = false;
    camera.pointerId = null;
    camera.movedDistance = 0;
  });
  elements["aware-tree"].classList.remove("is-panning");
}

function isSuppressedClick(svgElement) {
  return performance.now() < getViewport(svgElement).suppressClickUntil;
}

function redrawCanvas() {
  const frame = captureCurrentFrame();
  session.display = copyPointMap(frame.positions);
  draw(elements["aware-tree"], materializeDisplayLayout(frame.layout, frame.positions), frame.opacity);
}

function installPanZoom(svgElement) {
  const camera = getViewport(svgElement);
  if (camera.installed) {
    return;
  }
  camera.installed = true;

  svgElement.addEventListener("wheel", (event) => {
    event.preventDefault();
    cameraMotion = null;
    const current = getViewport(svgElement);
    if (!current.initialized) {
      return;
    }
    const rect = svgElement.getBoundingClientRect();
    const pointerX = event.clientX - rect.left;
    const pointerY = event.clientY - rect.top;
    const zoomFactor = Math.exp(-event.deltaY * 0.0015);
    const nextScale = Math.min(12, Math.max(0.04, current.scale * zoomFactor));
    if (Math.abs(nextScale - current.scale) < 1e-6) {
      return;
    }
    const scaleRatio = nextScale / current.scale;
    current.tx = pointerX - scaleRatio * (pointerX - current.tx);
    current.ty = pointerY - scaleRatio * (pointerY - current.ty);
    current.scale = nextScale;
    current.userInteracted = true;
    applyViewportTransform(svgElement);
  }, { passive: false });

  svgElement.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || (sketch.enabled() && !sketch.panning())) {
      return;
    }
    if (!sketch.panning() && event.target.closest(".tree-node")) {
      return;
    }
    const current = getViewport(svgElement);
    current.pointerId = event.pointerId;
    current.lastPointerX = event.clientX;
    current.lastPointerY = event.clientY;
    current.movedDistance = 0;
    svgElement.classList.add("is-panning");
    svgElement.setPointerCapture(event.pointerId);
  }, true);

  svgElement.addEventListener("pointermove", (event) => {
    const current = getViewport(svgElement);
    if (current.pointerId !== event.pointerId) {
      return;
    }
    const deltaX = event.clientX - current.lastPointerX;
    const deltaY = event.clientY - current.lastPointerY;
    if (deltaX === 0 && deltaY === 0) {
      return;
    }
    cameraMotion = null;
    current.tx += deltaX;
    current.ty += deltaY;
    current.lastPointerX = event.clientX;
    current.lastPointerY = event.clientY;
    current.movedDistance += Math.hypot(deltaX, deltaY);
    current.userInteracted = true;
    applyViewportTransform(svgElement);
  });

  const stopPan = (event) => {
    const current = getViewport(svgElement);
    if (current.pointerId !== event.pointerId) {
      return;
    }
    if (current.movedDistance > 6) {
      current.suppressClickUntil = performance.now() + 180;
    }
    current.pointerId = null;
    current.movedDistance = 0;
    svgElement.classList.remove("is-panning");
    if (svgElement.hasPointerCapture(event.pointerId)) {
      svgElement.releasePointerCapture(event.pointerId);
    }
  };

  svgElement.addEventListener("pointerup", stopPan);
  svgElement.addEventListener("pointercancel", stopPan);
  svgElement.addEventListener("lostpointercapture", () => {
    const current = getViewport(svgElement);
    current.pointerId = null;
    current.movedDistance = 0;
    svgElement.classList.remove("is-panning");
  });
}

function choices(select, nodes, selected) {
  select.replaceChildren();
  if (select.id !== "dataset-select") {
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "请选择节点";
    select.appendChild(placeholder);
  }
  for (const node of nodes) {
    const option = document.createElement("option");
    option.value = node.id;
    option.textContent = `${"　".repeat(node.depth || 0)}${node.label} (${node.id})`;
    select.appendChild(option);
  }
  select.value = selected ?? "";
}

function loadNodeChoices() {
  const nodes = listNodes(datasets[state.datasetId].root);
  for (const select of compareSelects) choices(select, nodes, null);
  choices(elements["focus-node"], nodes, null);
  elements["focus-node"].options[0].textContent = "跟随当前任务";
  resetPathControls();
  resetPatternControls();
}

function clearComparison() {
  state.compareRoots.fill(null);
  comparisonHighlight = null;
}

function subtreesOverlap(a, b) {
  const [aStart, aEnd] = session.index.subtreeRange.get(a);
  const [bStart, bEnd] = session.index.subtreeRange.get(b);
  return aStart <= bEnd && bStart <= aEnd;
}

function updateLegend() {
  const highlight = patternHighlight ?? pathHighlight ?? comparisonHighlight;
  renderTreeLegend(state.mode, highlight, !highlight && highlightedNodes().size > 0,
    inspectionId != null, inspectionId != null && focusTargets.peerIds.size > 0);
}

function updateControls() {
  elements["packing-example"].hidden = state.datasetId !== "shapeZoo";
  document.getElementById("packing-option").hidden = state.mode === "overview";
  document.getElementById("fit-contours-option").hidden = state.mode !== "compare" && !isPathMode(state.mode);
  syncFocus();
  const { mode, compareRoots } = state;
  elements["aware-tree"].parentElement.dataset.task = mode;
  const count = compareRoots.length;
  const selected = compareRoots.filter(Boolean);
  elements["compare-controls"].hidden = mode !== "compare";
  elements["path-controls"].hidden = !isPathMode(mode);
  elements["pattern-controls"].hidden = !isPatternMode(mode);
  elements["compare-count"].value = String(count);
  elements["slot-c"].hidden = count < 3;
  elements["slot-d"].hidden = count < 4;
  compareSelects.forEach((select, i) => { select.value = compareRoots[i] ?? ""; });

  const unique = new Set(selected).size === selected.length;
  const ready = selected.length === count && unique;
  let message = "已选 " + selected.length + " / " + count + " 棵，选齐后点击 Compare。";
  if (mode === "compare" && comparisonHighlight && latestAware.task.compare?.overlap) {
    message = "选区互相包含，无法分别缩放拼合。请改选互不包含的子树。";
  } else if (comparisonHighlight) {
    message = "蓝色为共同部分，红色为差异。悬停可查看对应节点，点选下一组的第一个节点可恢复原视图。";
  } else if (!unique) {
    message = "每个位置请选择不同的节点。";
  } else if (ready) {
    const overlap = selected.some((a, i) => selected.slice(i + 1).some(b => subtreesOverlap(a, b)));
    message = overlap ? "所选子树有包含关系，点击 Compare 查看高亮，布局保持原位。"
      : "已选好 " + count + " 棵子树，点击 Compare。";
  }
  elements["run-compare"].disabled = !ready;
  elements["compare-hint"].textContent = count > 2 && !comparisonHighlight ? "以 A 为布局参照，蓝色为所有选区共有。" + message : message;
  if (mode === "compare" && !comparisonHighlight) {
    elements["selection-note"].textContent = selected.length
      ? "待比较：" + selected.join(" ↔ ") : "等待选择 " + count + " 个子树根。";
  }
  for (const button of elements["task-buttons"].querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
  }
}

function highlightedNodes() {
  if (isPatternMode(state.mode)) return new Set(patternHighlight ? [] : [patternControls.selected()].filter(Boolean));
  if (isPathMode(state.mode)) return new Set(pathHighlight ? [] : pathControls.selected());
  if (comparisonHighlight) return comparisonHighlight.roots;
  return new Set(state.compareRoots.filter(Boolean));
}

function buildComparisonHighlight(compare, before, report) {
  const { groups, rootIds } = compare;
  const roots = new Set();
  const nodeClasses = new Map();
  const edgeClasses = new Map();
  const descriptions = [];
  const reasons = new Map();
  // Manual selections share a reference. Automatic detection returns independent pairs.
  const selections = rootIds ? [groups] : groups.map(group => [group]);
  for (const selection of selections) {
    const ids = [selection[0].rootA, ...selection.map(group => group.rootB)];
    ids.forEach(id => roots.add(id));
    const { nodes, edges, summary, groups: mapped } = compareGroupColors(session.index, selection);
    if (!compare.overlap) {
      for (const rootNode of session.index.subtreeNodes.get(ids[0])) {
        const row = [rootNode, ...mapped.map(g => g.pairs.get(rootNode))];
        const peers = row.filter(id => id != null);
        if (peers.length < 2) continue;
        let reason = "共同节点，接入边可对应";
        if (peers.length < row.length) reason = "仅部分选区找到对应";
        else if (nodes.get(rootNode) === "compare-different") {
          const parent = session.index.parent.get(rootNode);
          const sameAttachment = mapped.every(g => {
            const peer = g.pairs.get(rootNode);
            return rootNode === ids[0] ? peer === g.rootB
              : peer !== g.rootB && g.pairs.get(parent) === session.index.parent.get(peer);
          });
          reason = sameAttachment ? "缺少所有选区都能追到叶子的共同分支" : "分支可对应，接入位置不同";
        }
        else if (rootNode === ids[0]) reason = "所选根互相对应";
        for (const id of peers) reasons.set(id, reason + " · " + peers.join(" ↔ "));
      }
    }
    for (const [id, color] of nodes) {
      if (compare.overlap) reasons.set(id, color === "compare-different"
        ? "重叠选区中至少有一侧判为差异" : "所选子树共有");
      else if (!reasons.has(id)) reasons.set(id, "在本次比较中未找到对应节点");
    }
    for (const [id, color] of nodes) nodeClasses.set(id, color);
    for (const [id, color] of edges) edgeClasses.set(id, color);
    const basis = { role: "角色及父子边", structure: "拓扑结构", mixed: "角色或拓扑对应" }[summary.basis];
    const scope = ids.length > 2 ? "蓝色为全部所选子树共有，" : "";
    const counts = ids.map(id => id + " " + summary.differentByRoot.get(id)).join(" / ");
    descriptions.push(ids.join(" ↔ ") + "（" + scope + "按" + basis + "着色，差异节点：" + counts + "）");
  }
  if (compare.rootIds) {
    const aligned = report.beforePlacement ?? session.target;
    for (const id of report.changedIds) {
      const stages = [];
      const addShift = (stage, dx) => {
        if (Math.abs(dx) <= session.config.numericTolerance) return;
        const length = Math.abs(dx) < 0.1 ? "不足 0.1" : Number(Math.abs(dx).toFixed(1));
        stages.push(`${stage}向${dx < 0 ? "左" : "右"}移 ${length} 个布局单位`);
      };
      addShift("内部调整时", aligned.get(id).x - before.get(id).x);
      addShift("摆放选区时", session.target.get(id).x - aligned.get(id).x);
      if (stages.length) {
        const color = reasons.get(id);
        reasons.set(id, (color ? color + "\n" : "") + "本轮结果 · " + stages.join("，"));
      }
    }
  }
  return { roots, nodeClasses, edgeClasses, reasons, description: descriptions.join("；") };
}

function nodeClass(id, selected) {
  const classes = ["tree-node"];
  if (selected.has(id)) classes.push("selected");
  const color = patternHighlight?.nodeClasses.get(id) ?? pathHighlight?.nodeClasses.get(id) ?? comparisonHighlight?.nodeClasses.get(id);
  if (color) classes.push(color);
  if (id === inspectionId) classes.push("inspect-anchor");
  else if (inspectionId && focusTargets.peerIds.has(id)) classes.push("inspect-peer");
  return classes.join(" ");
}

function edgeClass(edge) {
  const color = patternHighlight?.edgeClasses.get(edge.target.id) ?? pathHighlight?.edgeClasses.get(edge.target.id) ?? comparisonHighlight?.edgeClasses.get(edge.target.id);
  if (color) return "edge " + color;
  return "edge";
}

function materializeDisplayLayout(layout, positions) {
  const nodes = layout.nodes.map((node) => ({
    ...node,
    x: positions.get(node.id)?.x ?? node.x,
    y: positions.get(node.id)?.y ?? node.y
  }));
  const nodeMap = new Map(nodes.map((node) => [node.id, node]));
  const links = layout.links.map((edge) => ({
    source: nodeMap.get(edge.source.id),
    target: nodeMap.get(edge.target.id)
  }));
  const maxX = Math.max(...nodes.map((node) => node.x));
  const minX = Math.min(...nodes.map((node) => node.x));
  const maxY = Math.max(...nodes.map((node) => node.y));
  return {
    ...layout,
    nodes,
    links,
    bounds: {
      minX,
      maxX,
      minY: 0,
      maxY,
      width: maxX - minX + 240,
      height: maxY + 220
    }
  };
}

function captureCurrentFrame() {
  if (!animation) {
    return {
      layout: latestAware.aware,
      positions: copyPointMap(session.display),
      opacity: 1
    };
  }

  const elapsed = performance.now() - animation.startTime;
  const t = Math.max(0, Math.min(1, elapsed / animation.duration));

  const positions = new Map();
  for (const node of animation.endLayout.nodes) {
    const start = animation.startPositions.get(node.id) || animation.endPositions.get(node.id);
    const end = animation.endPositions.get(node.id);
    const eased = 3 * t * t - 2 * t * t * t;
    positions.set(node.id, {
      x: start.x * (1 - eased) + end.x * eased,
      y: start.y * (1 - eased) + end.y * eased
    });
  }
  return { layout: animation.endLayout, positions, opacity: 1 };
}

function updateAnimationFrame() {
  if (!animation) return;
  if (performance.now() - animation.startTime >= animation.duration) {
    session.display = copyPointMap(animation.endPositions);
    latestAware.aware = animation.endLayout;
    animation = null;
    animationFrameId = 0;
    draw(elements["aware-tree"], latestAware.aware);
    return;
  }
  const frame = captureCurrentFrame();
  session.display = copyPointMap(frame.positions);
  draw(elements["aware-tree"], materializeDisplayLayout(frame.layout, frame.positions), frame.opacity);
  animationFrameId = requestAnimationFrame(updateAnimationFrame);
}

function startAnimation(nextAware, current) {
  if (animationFrameId) {
    cancelAnimationFrame(animationFrameId);
    animationFrameId = 0;
  }
  const maxDistance = Math.max(0, ...nextAware.aware.nodes.map(node =>
    Math.hypot(node.x - (current.positions.get(node.id)?.x ?? node.x),
      node.y - (current.positions.get(node.id)?.y ?? node.y))
  ));
  if (maxDistance < 1e-6 || reduceMotion.matches) {
    animation = null;
    session.display = copyPointMap(session.target);
    draw(elements["aware-tree"], nextAware.aware);
    return;
  }
  animation = {
    startTime: performance.now(),
    duration: Math.min(1600, session.config.animationDurationMs + Math.sqrt(maxDistance) * 12),
    endLayout: nextAware.aware,
    startPositions: copyPointMap(current.positions),
    endPositions: copyPointMap(session.target)
  };
  updateAnimationFrame();
}

function lossText(loss) {
  if (!loss) {
    return "无任务损失。";
  }
  const fields = [
    `J ${loss.J.toFixed(3)}`,
    `task ${loss.task.toFixed(3)}`,
    `center ${loss.center.toFixed(3)}`,
    `space ${loss.space.toFixed(3)}`,
    `move ${loss.move.toFixed(3)}`,
    `order ${loss.order.toFixed(3)}`
  ];
  if (loss.taskByFamily) {
    Object.entries(loss.taskByFamily).forEach(([family, value]) => {
      fields.push(`${family} ${value.toFixed(3)}`);
    });
  }
  return fields.join(" · ");
}

function describeActions(actions) {
  if (!actions.length) {
    return "无接受动作";
  }
  return actions.map((action) => {
    if (action.family === "comparisonPlacement") {
      if (!action.limitedSlide) return "拉近比较根，同时计入选区内外节点的位移";
      const {fraction, obstruction} = action.limitedSlide;
      return `为使 ${obstruction.source} → ${obstruction.target} 避开 ${obstruction.node}，采用候选位移的 ${Math.round(100 * fraction)}%`;
    }
    if (action.family === "jointComparisonContours") return "在可用空间内对齐共同分支";
    if (action.family === "pathSideFit") return action.matched
      ? `对齐同一步的侧枝 ${action.root}` : `缩短 ${action.parentId} → ${action.root} 的侧枝接入线`;
    if (action.family === "contour") return action.fitted.length
      ? `为路径调整侧枝轮廓（${action.fitted.join("、")}）` : "沿目标路径调整接入位置";
    if (action.family === "contourFit") return `按空隙调整 ${action.parentId} 的轮廓`;
    if (action.type === "joint") return `共同骨架/路径协同调整 (${action.changes.length} 项)`;
    if (action.type === "anchor") {
      return `${action.parentId}:α→${action.alpha.toFixed(2)}`;
    }
    if (action.type === "gap") {
      return `${action.leftId}/${action.rightId}:gap→${action.gapExtra.toFixed(1)}`;
    }
    if (action.type === "swap") {
      return `${action.parentId}:swap(${action.leftId},${action.rightId})`;
    }
    if (action.type === "insert") return `将 ${action.childId} 移至 ${action.parentId} 下第 ${action.toIndex + 1} 位`;
    if (action.type === "reorder") return `调整 ${action.parentId} 下的分支顺序`;
    if (action.type === "repack") return `重新计算 ${action.parentId} 下各分支的间距`;
    return action.type;
  }).join(" · ");
}

function describeResult(mode, report, stage) {
  if (stage === "packed") {
    if (mode === "pathPattern") {
      const count = packingScope.background.length;
      if (elements["path-scope"].value === "outer") {
        return `保留 ${packingScope.selected.size} 棵对照侧枝的原始大小，仅缩放其余 ${count} 棵侧枝。路径保持原位。`;
      }
      const sideCount = latestAware.task.analysis.sideEdges.size;
      const counts = [sideCount && `${sideCount} 棵沿途侧枝`, count>sideCount && `${count-sideCount} 棵外围侧枝`].filter(Boolean);
      return `路径保持原位，${counts.join("和")}统一缩放。同一步已对齐的侧枝同步移动。`;
    }
    const kept = {
      compare: "比较子树保持原形",
      patternSearch: "参考和命中子树保持原位",
      patternOutlier: "受检分支组保持原位和组内间距",
      trace: "目标路径保持原位",
      pathRelation: "所有路径和分叉保持原位"
    };
    const label = latestAware.task.pattern?.discovery ? "候选子树保持原位" : kept[mode];
    const count = packingScope.background.length;
    return count ? `${label}。拼合 ${count} 棵背景侧枝，局部放大暂停。橙色轮廓标记背景侧枝。`
      : "没有可收缩的背景侧枝，仅调整比较子树的间距。";
  }
  if (stage === "standard") return "标准 BRT 坐标，颜色表示本轮任务结果。";
  if (stage === "previous") return "协同调整前的坐标，颜色表示本轮任务结果。";
  if (stage === "fixed") return "共同分支已完成内部调整，比较根仍在摆放前的位置。";
  const placement = report.placement;
  if (!placement) return `${taskModes[mode].label} · ${report.acceptedActions.length} 个接受动作`;
  const distance = placement.rootIds.length === 2 ? "两根间距" : "所选根的平均两两间距";
  const outside = placement.movedOutsideSelection.length;
  return `摆放阶段 · ${distance}从 ${Math.round(placement.meanDistanceBefore)} 缩至 ${Math.round(placement.meanDistanceAfter)} 个布局单位，选区外 ${outside} 个节点移动。`;
}

function describeRegion(report) {
  const region = report.region;
  return `editable ${region.editableParents.size} · movable ${region.movableNodes.size} · blocks ${region.blockRoots.join(", ") || "无"}`;
}

function handleNodeSelection(svgElement, node) {
  if (isSuppressedClick(svgElement)) return;
  if (pickingFocus) {
    if (node.id === inspectionId) leaveInspection();
    else inspectNode(node.id);
    return;
  }
  if (sketch.enabled()) return inspectNode(node.id);
  if (isPatternMode(state.mode)) {
    patternControls.select(node.id);
    return;
  }
  if (isPathMode(state.mode)) {
    pathControls.pick(node.id);
    return;
  }
  state.mode = "compare";
  restorePreviousComparison();
  if (state.compareRoots.every(Boolean)) clearComparison();
  const slot = state.compareRoots.indexOf(null);
  comparisonHighlight = null;
  state.compareRoots[slot] = node.id;
  showDraft();
  updateControls();
  redrawCanvas();
}

function ensureViewport(svgElement, layout) {
  installPanZoom(svgElement);
  const camera = getViewport(svgElement);
  if (!camera.initialized) {
    fitViewportToLayout(svgElement, layout);
  }
}

function nodeTransform(node) {
  const position = `translate(${node.x},${node.y})`;
  return node.viewScale && node.viewScale !== 1 ? position + ` scale(${node.viewScale})` : position;
}

function nodeTitle(node) {
  const base = `${node.id} · 深度 ${node.depth} · 子树节点 ${node.subtreeSize}`;
  const reason = comparisonHighlight?.reasons.get(node.id);
  return reason ? base + "\n" + reason : base;
}

function edgeOpacity(edge) {
  return Math.min(edge.source.viewOpacity ?? 1, edge.target.viewOpacity ?? 1);
}

// Frame an inspection against its entry view. Switching nodes cannot compound the zoom.
function updateInspectionCamera(svg, layout) {
  if (!cameraMotion) return;
  const { from, restore, start } = cameraMotion;
  const width = Math.max(svg.clientWidth, 320), height = Math.max(svg.clientHeight, 440);
  const destination = restore ?? inspectionCamera(layout.nodes, focusTargets.focusIds,
    { width, height }, cameraBeforeInspection, {
      allowMagnify: focusOptions().zoom && state.mode !== "patternSearch"
    });
  const t = reduceMotion.matches ? 1 : Math.min(1, (performance.now() - start) / 450);
  const eased = t * t * (3 - 2 * t);
  const camera = getViewport(svg);
  for (const key of ["scale", "tx", "ty"]) {
    camera[key] = t === 1 ? destination[key] : from[key] + (destination[key] - from[key]) * eased;
  }
  if (t === 1 && (restore || (!focusDisplay.animating && !animation))) {
    if (restore) camera.userInteracted = restore.userInteracted;
    cameraMotion = null;
  }
}

function drawContours(svgElement, layout) {
  const inner = svgElement.querySelector("g.tree-content");
  inner.querySelector(".packing-outlines")?.remove();
  if (!layout.contours || !elements["packing-outline"].checked) return;
  const layer = document.createElementNS(svgElement.namespaceURI, "g");
  layer.setAttribute("class", "packing-outlines");
  layer.setAttribute("pointer-events", "none");
  for (const {root, rows, focus} of layout.contours) {
    const path = document.createElementNS(svgElement.namespaceURI, "path");
    const color = focus ? "#008b83" : "#d88522";
    path.setAttribute("transform", `translate(${root.x} ${root.y})`);
    path.setAttribute("d", outline(rows));
    path.setAttribute("stroke", color);
    path.setAttribute("stroke-width", 3);
    path.setAttribute("fill", color);
    path.setAttribute("fill-opacity", 0.09);
    layer.appendChild(path);
  }
  inner.prepend(layer);
}

function clearPackingMotion() {
  spatialPlan = null;
  packingMotion = packingFrame = null;
  elements["packing-pause"].disabled = true;
  elements["packing-pause"].textContent = "暂停";
}

function animatePacking(replay, explicit = false) {
  const target = Number(elements["packing-scale"].value);
  if (!replay && packingMotion?.undo && packingMotion.start > performance.now()) {
    packingMotion.target = target;
    return;
  }
  const start = replay ? null : packingFrame;
  const undo = start?.spatialProgress && spatialPlan?.steps.length ? spatialPlan : null;
  spatialPlan = null;
  packingMotion = reduceMotion.matches && !explicit ? null : {
    from: start ?? {percent: 100, horizontal: 0}, target, replay,
    start: performance.now() + (undo ? 160 : 0), duration: replay ? 1800 : 220, paused: null, undo
  };
  elements["packing-pause"].disabled = !packingMotion || !replay;
  elements["packing-pause"].textContent = "暂停";
  redrawCanvas();
}

function draw(svgElement, layout, opacity = 1) {
  // Review only the coordinates. Use the same camera, task colours and focus
  // projection as the final result, and keep the live solver session intact.
  const stage = elements["layout-stage"].value;
  if (stage !== "final" && stage !== "packed") {
    const points = stage === "standard" ? session.initial
      : stage === "fixed" ? layout.report.beforePlacement : layout.report.beforeJoint;
    if (points) layout = materializeDisplayLayout(layout, points);
  }
  ensureViewport(svgElement, layout);
  layout = focusDisplay.project(layout);
  if (stage === "packed") {
    const motion = packingMotion;
    const elapsed = motion ? (motion.paused ?? performance.now()) - motion.start : 0;
    const t = motion ? Math.max(0, Math.min(1, elapsed / motion.duration)) : 1;
    const target = motion?.target ?? Number(elements["packing-scale"].value);
    packingFrame = motion ? packingStep(motion.from, target, t) : {percent:target, horizontal:1};
    const {percent, horizontal} = packingFrame;
    const roots = packingScope.movableRoots;
    layout = packTask(layout, packingScope, percent / 100, session.config.minGap, horizontal);
    const method = elements["packing-method"].value;
    const horizontalMeasure = layout.after;
    const spatial = method !== "horizontal";
    let finished = t === 1;
    elements["spatial-info"].textContent = "";
    if (motion?.undo && elapsed < 0) {
      applySpatial(layout, roots, motion.undo, motion.from.spatialProgress * (-elapsed / 160));
    } else if (spatial && finished) {
      if (!spatialPlan) {
        spatialPlan = planSpatial(layout, roots, session.config.minGap, method === "adaptive");
        if (motion && spatialPlan.steps.length) {
          motion.spatialStart = motion.paused ?? performance.now();
          motion.spatialDuration = motion.replay ? Math.min(2400, 240 * spatialPlan.steps.length) : 350;
        }
      }
      const progress = motion?.spatialStart == null ? 1 :
        Math.min(1, Math.max(0, ((motion.paused ?? performance.now()) - motion.spatialStart) / motion.spatialDuration));
      finished = progress === 1;
      packingFrame.spatialProgress = progress;
      applySpatial(layout, roots, spatialPlan, progress);
      const vertical = new Set(spatialPlan.steps.filter(step => step.y).flatMap(step => step.members));
      const grown = spatialPlan.steps.filter(step => step.factor > 1).length;
      const extra = method === "adaptive" ? ` · 滑块为最低倍率，${grown} 棵侧枝放大` : "";
      const widths = roots.length > 1 ? `水平 → 二维宽度 ${Math.round(spatialPlan.width)} → ${Math.round(spatialPlan.finalWidth)} · ` : "";
      elements["spatial-info"].textContent = finished
        ? `${widths}${vertical.size} 棵侧枝纵移${extra}`
        : "正在按二维空隙调整侧枝…";
    }
    if (finished) {
      packingMotion = null;
      elements["packing-pause"].disabled = true;
    }
    elements["packing-value"].textContent = Math.round(percent) + "%";
    const metric = roots.length < 2 ? "整体宽度" : roots.length > 2 ? "平均两两根水平间距" : "两根水平间距";
    elements["packing-info"].textContent = spatial && (t === 1 || elapsed < 0)
      ? `${metric}（本次 → 水平 → 二维） ${layout.before.toFixed(1)} → ${horizontalMeasure.toFixed(1)} → ${layout.after.toFixed(1)}`
      : `${metric}（本次 → 水平） ${layout.before.toFixed(1)} → ${layout.after.toFixed(1)}`;
  }
  updateInspectionCamera(svgElement, layout);
  // Zoomed focus can extend just outside the original fit. Keep selected
  // branches accessible without overriding an explicit pan or zoom.
  const camera = getViewport(svgElement);
  if (sketch.enabled() && !camera.userInteracted && !pickingFocus && !cameraMotion && state.mode !== "overview") {
    const fit = inspectionCamera(layout.nodes, session.index.nodeMap,
      { width: Math.max(320,svgElement.clientWidth), height: Math.max(440,svgElement.clientHeight) },
      camera, { allowMagnify: false });
    Object.assign(camera,fit);
  }
  visibleNodes = layout.nodes;
  if ((focusDisplay.animating || cameraMotion || (packingMotion && packingMotion.paused === null)) && !animation && !focusFrame) {
    focusFrame = requestAnimationFrame(() => {
      focusFrame = 0;
      if (!animation) redrawCanvas();
    });
  }
  if (!d3) {
    drawWithoutD3(svgElement, layout, opacity);
    drawContours(svgElement, layout);
    return;
  }
  const svg = d3.select(svgElement);
  const width = Math.max(svgElement.clientWidth, 320);
  const height = Math.max(svgElement.clientHeight, 440);
  svg.attr("viewBox", `0 0 ${width} ${height}`);
  const viewport = svg.selectAll("g.viewport").data([null]).join("g").attr("class", "viewport");
  const inner = viewport.selectAll("g.tree-content").data([null]).join("g").attr("class", "tree-content");
  inner.attr("opacity", opacity);
  drawContours(svgElement, layout);
  applyViewportTransform(svgElement);
  inner.selectAll("path.edge").data(layout.links, (edge) => edge.target.id).join("path")
    .attr("class", (edge) => edgeClass(edge))
    .attr("opacity", edgeOpacity)
    .attr("d", (edge) => `M${edge.source.x},${edge.source.y} L${edge.target.x},${edge.target.y}`);
  const selected = highlightedNodes();
  const nodes = inner.selectAll("g.tree-node").data(layout.nodes, (node) => node.id).join("g")
    .attr("class", (node) => nodeClass(node.id, selected))
    .attr("transform", nodeTransform)
    .attr("opacity", node => node.viewOpacity ?? 1)
    .on("pointerdown", (event) => {
      event.stopPropagation();
    })
    .on("click", (event, node) => {
      event.stopPropagation();
      handleNodeSelection(svgElement, node);
    });
  nodes.selectAll("circle").data((node) => [node]).join("circle").attr("r", (node) => node.radius);
  nodes.each(function(node) { updateFocusSurface(this, node); });
  nodes.selectAll("text").data((node) => [node]).join("text")
    .attr("dy", (node) => node.radius + 17).text((node) => node.label);
  nodes.selectAll("title").data((node) => [node]).join("title")
    .text(nodeTitle);
}

// Keep hit targets alive in the native renderer while focus or layout is animating.
let nativeTree = null;
function drawWithoutD3(svgElement, layout, opacity = 1) {
  const create = tag => document.createElementNS("http://www.w3.org/2000/svg", tag);
  const width = Math.max(svgElement.clientWidth, 320);
  const height = Math.max(svgElement.clientHeight, 440);
  svgElement.setAttribute("viewBox", `0 0 ${width} ${height}`);
  if (!nativeTree) {
    const viewport = create("g"), inner = create("g");
    viewport.setAttribute("class", "viewport");
    inner.setAttribute("class", "tree-content");
    viewport.appendChild(inner);
    svgElement.replaceChildren(viewport);
    nativeTree = {inner, nodes: new Map(), edges: new Map()};
    for (const edge of layout.links) {
      const path = create("path");
      nativeTree.edges.set(edge.target.id, path);
      inner.appendChild(path);
    }
    for (const node of layout.nodes) {
      const group = create("g");
      const circle = create("circle"), label = create("text"), title = create("title");
      circle.setAttribute("r", node.radius);
      label.setAttribute("dy", node.radius + 17);
      label.textContent = node.label;
      group.append(circle, label, title);
      group.addEventListener("pointerdown", event => event.stopPropagation());
      group.addEventListener("click", event => {
        event.stopPropagation();
        handleNodeSelection(svgElement, node);
      });
      nativeTree.nodes.set(node.id, group);
      inner.appendChild(group);
    }
  }
  nativeTree.inner.setAttribute("opacity", opacity);
  applyViewportTransform(svgElement);
  for (const edge of layout.links) {
    const path = nativeTree.edges.get(edge.target.id);
    path.setAttribute("class", edgeClass(edge));
    path.setAttribute("opacity", edgeOpacity(edge));
    path.setAttribute("d", `M${edge.source.x},${edge.source.y} L${edge.target.x},${edge.target.y}`);
  }
  const selected = highlightedNodes();
  for (const node of layout.nodes) {
    const group = nativeTree.nodes.get(node.id);
    const title = group.querySelector("title");
    const label = nodeTitle(node);
    if (title.textContent !== label) title.textContent = label;
    group.setAttribute("class", nodeClass(node.id, selected));
    group.setAttribute("transform", nodeTransform(node));
    group.setAttribute("opacity", node.viewOpacity ?? 1);
    updateFocusSurface(group, node);
  }
}

function resetSession() {
  nativeTree = null;
  cancelAnimationFrame(focusFrame);
  focusFrame = 0;
  focusDisplay = createFocusDisplay();
  clearTaskFocus();
  clearComparison();
  pathHighlight = null;
  patternHighlight = null;
  session = createIncrementalLayoutSession(state.datasetId);
  latestAware = updateIncrementalLayoutSession(session, { mode: "overview" });
  animation = null;
  if (animationFrameId) {
    cancelAnimationFrame(animationFrameId);
    animationFrameId = 0;
  }
  resetAllViewports();
}

function restoreStandardView() {
  resetSession();
  runTask({ mode: "overview" });
}

// Changing a draft slot or inspecting a result is different from starting a new comparison.
function restorePreviousComparison() {
  if (latestAware.task.mode !== state.mode) return;
  if (state.mode === "compare" || state.mode === "pathPattern") restoreStandardView();
}

// A history entry keeps the incremental solver's starting state and its exact
// solution. Rapid strokes that never reached the solver are solved on first undo.
function captureTask(request, intent = null) {
  const controls = {};
  for (const id of ["fit-contours", "packing-auto", "focus-zoom", "focus-dim",
                    "packing-scale", "packing-method", "packing-outline", "similarity-threshold"]) {
    const field = document.getElementById(id);
    controls[id] = field.type === "checkbox" ? field.checked : field.value;
  }
  return { request, intent, controls, camera: cameraBeforeInspection ?? cameraSnapshot(),
    start: { target: session.target, policy: session.policy, revision: session.revision,
      config: { ...session.config } } };
}

function applyEntry(entry, restore = false) {
  const { request, start, controls, camera } = entry;
  clearTaskFocus();
  clearComparison();
  if (restore) {
    for (const [id,value] of Object.entries(controls)) {
      const field = document.getElementById(id);
      field[field.type === "checkbox" ? "checked" : "value"] = value;
    }
    Object.assign(getViewport(elements["aware-tree"]), camera);
  }
  Object.assign(session, start, { config: { ...start.config } });
  state.mode = request.mode;
  state.compareRoots = request.mode === "compare" ? [...request.roots] : [null,null];
  resetPathControls();
  resetPatternControls();
  if (request.paths) pathControls.setPaths(request.paths);
  if (request.patternOptions) patternControls.setOptions(request.patternOptions);
  runTask(request, entry);
}

const sketch = installSketch({
  svg: elements["aware-tree"],
  onToggle() { resetAllViewports(); redrawCanvas(); },
  geometry: () => [session.index, visibleNodes, getViewport(elements["aware-tree"])],
  capture: intent => captureTask(intent, intent),
  apply: applyEntry,
  reset: () => elements["reset-layout"].click()
});

function runTask({ mode = state.mode, autoCompare = false, paths, patternOptions } = {}, entry = null) {
  if (!entry) {
    entry = captureTask({ mode, autoCompare, paths, patternOptions, roots: [...state.compareRoots] });
    sketch.record(entry);
  }
  const task = { mode, rootIds: [...state.compareRoots], paths, autoCompare, ...patternOptions,
    fitContours: document.getElementById("fit-contours").checked };
  const currentFrame = captureCurrentFrame();
  const before = session.target;
  if (entry.solution) Object.assign(session, entry.solution.end);
  else {
    const result = updateIncrementalLayoutSession(session, task);
    const { target, policy, revision, lastTask, lastResult } = session;
    entry.solution = { result, end: { target, policy, revision, lastTask, lastResult } };
  }
  const nextAware = entry.solution.result;
  latestAware = nextAware;
  hideLayoutStages();
  const report = nextAware.aware.report;
  const manualCompare = mode === "compare" && !autoCompare;
  // Only a submitted task defines the packing scope. Inspecting a node
  // changes the highlight and camera without rescaling any branch.
  focusTask = { ...nextAware.task, parentId: patternOptions?.parentId };
  packingScope = packingTargets(session.index, focusTask);
  elements["path-scope-field"].hidden = mode !== "pathPattern";
  if (mode === "pathPattern" && packingScope) {
    const selector = elements["path-scope"];
    const limited = packingTargets(session.index, focusTask, {keepCompared:true});
    selector.value = "all";
    selector.options[0].textContent = `全部侧枝（${packingScope.background.length}）`;
    selector.options[1].textContent = `仅未参与比较的侧枝（${limited.background.length}）`;
    selector.options[1].disabled = !limited.background.length || !limited.selected.size;
  }
  const canPack = packingScope && (packingScope.background.length > 0 || manualCompare);
  if (nextAware.task.valid && (packingScope || manualCompare || report.beforeJoint)) {
    elements["layout-stage-field"].hidden = false;
    const packed = elements["layout-stage"].querySelector('[value="packed"]');
    packed.hidden = !packingScope;
    packed.disabled = !canPack;
    packed.textContent = !canPack ? "无可收缩的背景侧枝" :
      mode === "pathPattern" ? "路径侧枝拼合" : "非关注子树拼合";
    const method = elements["packing-method"];
    const adaptive = method.querySelector('[value="adaptive"]');
    if (!manualCompare && method.value === "adaptive") method.value = "spatial";
    adaptive.hidden = adaptive.disabled = !manualCompare;
    const previous = elements["layout-stage"].querySelector('[value="previous"]');
    previous.hidden = !report.beforeJoint;
    previous.disabled = previous.hidden;
    const fixed = elements["layout-stage"].querySelector('[value="fixed"]');
    fixed.hidden = !manualCompare;
    fixed.disabled = !report.beforePlacement;
    fixed.textContent = fixed.disabled ? "固定根结果（与本次相同）" : "固定根结果";
  }
  if (nextAware.task.analysis?.valid) {
    pathHighlight = showPathAnalysis(nextAware.task.analysis, mode, before, session.target);
  }
  if (nextAware.task.pattern) {
    patternHighlight = patternControls.show(nextAware.task.pattern, session.index);
    if (patternOptions?.memberIds) {
      for (const id of patternOptions.memberIds) {
        if (!patternHighlight.nodeClasses.has(id)) patternHighlight.nodeClasses.set(id,"selected");
      }
    }
  }
  const compare = mode === "compare" ? nextAware.task.compare : null;
  const nested = compare?.overlap;
  if (compare?.groups.length) {
    if (!manualCompare) clearComparison();
    comparisonHighlight = buildComparisonHighlight(compare, before, report);
  }
  clearInspection();
  updateControls();
  elements["policy-task"].textContent = nextAware.task.mode;
  elements["policy-ordering"].textContent = nextAware.aware.policy.ordering;
  elements["policy-alignment"].textContent = nextAware.aware.policy.alignment;
  elements["policy-objective"].textContent = nextAware.aware.policy.objective;
  let stop = nextAware.aware.report.stopReason;
  if (nextAware.task.pattern && !nextAware.aware.report.region.editableParents.size) stop = "识别完成，本轮无需移动";
  else if (nested) stop = "子树重叠，仅高亮";
  else if (compare && !nextAware.task.valid) stop = "根下无可对齐的共同边，仅高亮";
  else if (report.beforePlacement) stop = "已调整比较子树的位置";
  else if (compare?.sharedEdges === false) stop = "已比较选区，位置保持原样";
  else if (nextAware.aware.report.beforeJoint) stop = "已完成协同调整";
  else if (stop === "path-contour-fit") stop = "已按路径调整布局";
  else if (stop === "contour-fit") stop = "已按选区间的空隙调整侧枝";
  else if (stop === "already-aligned") stop = "共同结构已对齐";
  elements["policy-stop"].textContent = stop;
  elements["policy-actions"].textContent = describeActions(nextAware.aware.report.acceptedActions);
  elements["policy-region"].textContent = describeRegion(nextAware.aware.report);
  elements["selection-note"].textContent = comparisonHighlight
    ? (nested ? "子树重叠，只比较结构；重叠处优先显示差异。" : autoCompare ? "全树近似检测："
      : compare?.sharedEdges === false ? "根下没有共同边可对齐，本轮比较选区位置和结构差异。" : "") + comparisonHighlight.description
    : nextAware.aware.report.summary;
  elements["aware-description"].textContent = describeResult(mode, report, "final");
  if (packingScope && !canPack) {
    elements["aware-description"].textContent += " · 当前任务已覆盖全树，没有可收缩的背景侧枝。";
  }
  elements["aware-metrics"].textContent = lossText(nextAware.aware.metrics);
  if (state.mode !== mode) {
    showDraft();
    updateControls();
  }

  if (canPack && elements["packing-auto"].checked) {
    // Pack the completed task, never an intermediate animation frame.
    session.display = copyPointMap(session.target);
    elements["layout-stage"].value = "packed";
    showLayoutStage();
    return;
  }
  startAnimation(nextAware, currentFrame);
}

for (const mode of Object.values(taskModes)) {
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.mode = mode.id;
  button.textContent = mode.id === "compare" ? "选择比较子树" : mode.label;
  button.addEventListener("click", () => {
    sketch.setEnabled(false);
    const changed = mode.id !== state.mode;
    if (changed) clearComparison();
    state.mode = mode.id;
    if (changed) {
      clearTaskFocus();
      resetPathControls();
      resetPatternControls();
    }
    if (mode.id === "overview") {
      runTask();
    } else {
      updateControls();
      if (changed) showDraft();
      if (changed && isPatternMode(mode.id)) elements["selection-note"].textContent = "选择条件后点击运行。";
      if (changed && isPathMode(mode.id)) elements["selection-note"].textContent = "请选择路径端点，或填入示例。";
      redrawCanvas();
    }
  });
  elements["task-buttons"].appendChild(button);
}

choices(
  elements["dataset-select"],
  Object.values(datasets).map((dataset) => ({ id: dataset.id, label: dataset.label, depth: 0 })),
  state.datasetId
);
elements["dataset-select"].addEventListener("change", () => {
  sketch.clearDataset();
  state.mode = "overview";
  state.datasetId = elements["dataset-select"].value;
  resetSession();
  loadNodeChoices();
  runTask({ mode: "overview" });
});
elements["compare-count"].addEventListener("change", () => {
  clearTaskFocus();
  showDraft();
  const count = Number(elements["compare-count"].value);
  state.compareRoots = Array.from({ length: count }, (_, i) => state.compareRoots[i] ?? null);
  comparisonHighlight = null;
  updateControls();
  redrawCanvas();
});
compareSelects.forEach((select, i) => {
  select.addEventListener("change", () => {
    // Resetting the solver clears its controls. Keep the other draft slots.
    const draft = [...state.compareRoots];
    draft[i] = select.value || null;
    hideLayoutStages();
    if (draft[i]) restorePreviousComparison();
    comparisonHighlight = null;
    clearInspection();
    state.compareRoots = draft;
    showDraft();
    updateControls();
    redrawCanvas();
  });
});
elements["run-compare"].addEventListener("click", () => runTask());
elements["packing-example"].addEventListener("click", () => {
  resetSession();
  state.compareRoots = ["ZA-tail", "ZC-tail"];
  elements["focus-zoom"].checked = false;
  elements["focus-dim"].checked = false;
  elements["packing-outline"].checked = true;
  elements["packing-auto"].checked = true;
  elements["packing-scale"].value = "65";
  runTask();
});
elements["packing-scale"].addEventListener("input", () => {
  if (packingMotion && !packingMotion.replay) redrawCanvas();
  animatePacking(false);
});
elements["packing-replay"].addEventListener("click", () => animatePacking(true, true));
elements["path-scope"].addEventListener("change", () => {
  packingScope = packingTargets(session.index, focusTask, {keepCompared:elements["path-scope"].value === "outer"});
  showLayoutStage();
});
elements["packing-method"].addEventListener("change", () => {
  clearPackingMotion();
  redrawCanvas();
});
elements["packing-pause"].addEventListener("click", () => {
  if (!packingMotion) return;
  const now = performance.now();
  if (packingMotion.paused === null) {
    packingMotion.paused = now;
    elements["packing-pause"].textContent = "继续";
  } else {
    packingMotion.start += now - packingMotion.paused;
    if (packingMotion.spatialStart != null) packingMotion.spatialStart += now - packingMotion.paused;
    packingMotion.paused = null;
    elements["packing-pause"].textContent = "暂停";
  }
  redrawCanvas();
});
elements["packing-outline"].addEventListener("change", redrawCanvas);
document.getElementById("detect-similar").addEventListener("click", () => {
  const threshold = Number(document.getElementById("similarity-threshold").value);
  session.config.similarityThreshold = Math.min(1, Math.max(0.1, Number.isFinite(threshold) ? threshold : 0.7));
  clearComparison();
  runTask({ autoCompare: true });
});
document.getElementById("clear-compare").addEventListener("click", () => {
  clearTaskFocus();
  clearComparison();
  showDraft();
  updateControls();
  redrawCanvas();
});
elements["reset-layout"].addEventListener("click", () => {
  state.mode = "overview";
  restoreStandardView();
});
elements["reset-view"].addEventListener("click", () => {
  clearInspection();
  syncFocus();
  resetAllViewports();
  redrawCanvas();
});
elements["layout-stage"].addEventListener("change", () => {
  if (elements["layout-stage"].value === "packed") elements["packing-auto"].checked = true;
  showLayoutStage();
});
function showLayoutStage() {
  // If the user starts a comparison during the animation, inspect the
  // completed snapshots immediately. Switching back also shows the final frame.
  if (animation) {
    cancelAnimationFrame(animationFrameId);
    animationFrameId = 0;
    animation = null;
    session.display = copyPointMap(session.target);
  }
  const stage = elements["layout-stage"].value;
  elements["packing-tools"].hidden = stage !== "packed";
  elements["focus-zoom"].disabled = stage === "packed";
  focusDisplay = createFocusDisplay();
  focusDisplay.configure(focusTargets, focusOptions(), 0);
  elements["aware-metrics"].hidden = stage !== "final";
  elements["aware-description"].textContent = describeResult(latestAware.task.mode, latestAware.aware.report, stage);
  clearPackingMotion();
  if (stage === "packed") return animatePacking(true);
  redrawCanvas();
}
for (const name of ["focus-zoom", "focus-dim"]) {
  elements[name].addEventListener("change", () => {
    if (inspectionId && name === "focus-zoom") startCameraMotion();
    syncFocus();
    redrawCanvas();
  });
}
elements["focus-node"].addEventListener("change", event => {
  if (event.target.value) inspectNode(event.target.value);
  else leaveInspection();
});
document.getElementById("path-rows").addEventListener("click", event => {
  if (pickingFocus && event.target.closest("button[data-path-index]")) leaveInspection();
});
elements["focus-pick"].addEventListener("click", () => {
  pickingFocus = true;
  syncFocus();
  elements["focus-back"].focus({ preventScroll: true });
});
elements["focus-back"].addEventListener("click", leaveInspection);
document.addEventListener("keydown", event => {
  if (pickingFocus && event.key === "Escape" && !event.isComposing) {
    event.preventDefault();
    leaveInspection();
  }
});
elements["aware-tree"].addEventListener("click", event => {
  if (pickingFocus && !isSuppressedClick(elements["aware-tree"]) &&
      !event.target.closest(".tree-node, .edge")) leaveInspection();
});
window.addEventListener("resize", () => {
  resetAllViewports();
  cameraMotion = null;
  if (inspectionId) {
    // Keep the inspected node when the canvas resizes. Return to the new fitted view.
    ensureViewport(elements["aware-tree"], latestAware.aware);
    cameraBeforeInspection = cameraSnapshot();
    startCameraMotion();
  }
  redrawCanvas();
});
// Direct examples share the normal controls, including replay and editing.
const packingExample = new URLSearchParams(location.search).get("packing");
const exampleTrees = new Map([
  ["trace","pathTraceCase"], ["pathRelation","pathRelationCase"], ["pathPattern","pathPatternCase"],
  ["patternSearch","structuralPatterns"], ["patternOutlier","structuralPatterns"]
]);
if (exampleTrees.has(packingExample) && location.hash !== "#packing") {
  state.datasetId = exampleTrees.get(packingExample);
  elements["dataset-select"].value = state.datasetId;
  resetSession();
}
loadNodeChoices();
runTask();
if (location.hash === "#packing") {
  elements["task-buttons"].querySelector('[data-mode="compare"]').click();
  elements["packing-example"].click();
} else if (exampleTrees.has(packingExample)) {
  elements["packing-auto"].checked = true;
  elements["focus-dim"].checked = false;
  elements["focus-zoom"].checked = false;
  elements["task-buttons"].querySelector(`[data-mode="${packingExample}"]`).click();
  if (isPathMode(packingExample)) {
    document.getElementById("path-example").click();
    document.getElementById("path-run").click();
  } else {
    if (packingExample === "patternSearch") {
      const kind = document.getElementById("pattern-kind");
      kind.value = "similar";
      kind.dispatchEvent(new Event("change"));
    }
    document.getElementById("pattern-run").click();
  }
}
