import { pathRouteMembership } from "./pathAnalysis.js?v=comparison-rules-3";

// Path selection is a draft until the user explicitly runs the task.
export function isPathMode(mode) {
  return mode === "trace" || mode === "pathRelation" || mode === "pathPattern";
}

// The order changes the next empty field, never the start/end pairs themselves.
export function pathPickState(paths, order, requestedSlot = null) {
  const seen = new Set();
  for (const [i, [start, end]] of paths.entries()) {
    if (start == null || end == null) continue;
    const key = JSON.stringify([start, end]);
    let issue = "";
    if (start === end) issue = `路径 ${i + 1} 的起点与终点相同。`;
    else if (seen.has(key)) issue = `路径 ${i + 1} 与前面的路径重复。`;
    if (issue) return { slot: requestedSlot ?? [i, 1], ready: false, issue };
    seen.add(key);
  }

  let empty = null;
  if (order === "starts") {
    const row = paths.findIndex(pair => pair[0] == null);
    if (row >= 0) empty = [row, 0];
  }
  if (!empty) {
    const row = paths.findIndex(pair => pair.includes(null));
    if (row >= 0) empty = [row, paths[row].indexOf(null)];
  }
  return { slot: requestedSlot ?? empty, ready: empty == null, issue: "" };
}

export function createPathControls({ fillChoices, onEdit, onRun, onClear, onStartRound }) {
  const el = name => document.getElementById("path-" + name);
  const order = el("pick-order");
  const names = ["起点", "终点"];
  let mode, nodes, examples;
  let paths = [];
  let requestedSlot = null;
  let submitted = false;

  function selection() {
    return pathPickState(paths, mode === "trace" ? "route" : order.value, requestedSlot);
  }

  function refresh() {
    const { slot, ready, issue } = selection();
    for (const button of el("rows").querySelectorAll("button[data-path-index]")) {
      const i = Number(button.dataset.pathIndex);
      const j = Number(button.dataset.endpointIndex);
      button.setAttribute("aria-pressed", String(slot?.[0] === i && slot[1] === j));
      document.getElementById(`path-endpoint-${i}-${j}`).value = paths[i][j] ?? "";
    }
    let hint = submitted ? "点击树节点开始下一组，或点「从图中选」修改已有端点。"
      : "端点已选好，可运行路径分析，或点「从图中选」修改。";
    if (slot) hint = `请在树上点选路径 ${slot[0] + 1} 的${names[slot[1]]}。`;
    el("hint").textContent = issue + hint;
    el("run").disabled = !ready;
  }

  function edit() {
    requestedSlot = null;
    submitted = false;
    el("result").replaceChildren();
    refresh();
    onEdit(paths);
  }

  function renderRows() {
    el("rows").replaceChildren(...paths.map((pair, i) => {
      const row = document.createElement("fieldset");
      const legend = document.createElement("legend");
      const pathLabel = "路径 " + (i + 1);
      legend.textContent = pathLabel;
      row.append(legend);
      if (paths.length > 2) {
        const remove = document.createElement("button");
        remove.type = "button";
        remove.textContent = "移除";
        remove.setAttribute("aria-label", "移除" + pathLabel);
        remove.addEventListener("click", () => { paths.splice(i, 1); renderRows(); edit(); });
        legend.append(remove);
      }
      for (const [j, name] of names.entries()) {
        const field = document.createElement("div");
        field.className = "path-endpoint";
        const label = document.createElement("label");
        const select = document.createElement("select");
        select.id = `path-endpoint-${i}-${j}`;
        label.htmlFor = select.id;
        label.textContent = name;
        select.setAttribute("aria-label", pathLabel + name);
        fillChoices(select, nodes, pair[j]);
        select.addEventListener("change", () => { pair[j] = select.value || null; edit(); });

        const pick = document.createElement("button");
        pick.type = "button";
        pick.textContent = "从图中选";
        pick.setAttribute("aria-label", "在树上选择" + pathLabel + "的" + name);
        pick.dataset.pathIndex = i;
        pick.dataset.endpointIndex = j;
        pick.addEventListener("click", () => { requestedSlot = [i, j]; refresh(); });
        field.append(label, pick, select);
        row.append(field);
      }
      return row;
    }));
  }

  function blank() {
    paths = Array.from({ length: mode === "trace" ? 1 : 2 }, () => [null, null]);
  }
  order.addEventListener("change", () => { requestedSlot = null; refresh(); });
  el("add").addEventListener("click", () => { paths.push([null, null]); renderRows(); edit(); });
  el("clear").addEventListener("click", () => { onClear?.(); blank(); renderRows(); edit(); });
  el("example").addEventListener("click", () => {
    paths = (mode === "trace" ? examples.slice(0, 1) : examples).map(pair => [...pair]);
    renderRows(); edit();
  });
  el("run").addEventListener("click", () => {
    if (!selection().ready) return;
    onRun(paths.map(pair => [...pair]));
    requestedSlot = null;
    submitted = true;
    refresh();
  });

  return {
    reset(nextMode, choices, suggestedPaths) {
      mode = nextMode;
      nodes = choices;
      examples = suggestedPaths || [];
      requestedSlot = null;
      submitted = false;
      blank();
      el("result").replaceChildren();
      el("order-field").hidden = mode === "trace";
      el("add").hidden = mode === "trace";
      el("example").hidden = examples.length < paths.length;
      renderRows();
      refresh();
    },
    setPaths(pairs) {
      paths = pairs.map(pair => [...pair]);
      requestedSlot = null;
      submitted = true;
      renderRows();
      refresh();
    },
    pick(id) {
      let { slot } = selection();
      if (!slot) {
        if (!submitted) return;
        for (const pair of paths) pair.fill(null);
        slot = [0, 0];
      }
      if (paths.every(pair => pair.every(id => id == null))) onStartRound?.();
      paths[slot[0]][slot[1]] = id;
      edit();
    },
    selected() { return paths.flat().filter(Boolean); }
  };
}

const sharedInk = "#73469c";
function routeInk(i) {
  return ["#b15a25", "#167b80", "#5268b5", "#a14078"][i] || `hsl(${(i * 137.5) % 360} 54% 38%)`;
}

function setPathPalette(pathCount, sidePatterns) {
  const rules = Array.from({ length: pathCount }, (_, i) => `.route-${i} { --route-ink: ${routeInk(i)}; }`);
  rules.push(`.route-shared { --route-ink: ${sharedInk}; }`);
  const colors = ["#3576a4", "#198579", "#ab692a", "#845d9e", "#747e34", "#ae5785"];
  for (const { shape } of sidePatterns) {
    const ink = colors[shape] ?? `hsl(${(shape * 137.508) % 360} 52% 38%)`;
    rules.push(`.side-pattern.shape-${shape} { --side-ink: ${ink}; }`);
  }
  let palette = document.getElementById("route-palette");
  if (!palette) {
    palette = document.createElement("style");
    palette.id = "route-palette";
    document.head.append(palette);
  }
  palette.textContent = rules.join("\n");
}

function highlightPaths({ nodePaths, edgePaths, sidePatterns = [], sideEdges }, pathCount, junctions = new Set()) {
  const nodeClasses = new Map(), edgeClasses = new Map(sideEdges);
  const routeClass = indices => indices.length > 1 ? "route-shared" : "route-" + indices[0];
  for (const [id, indices] of nodePaths) {
    nodeClasses.set(id, "route-node " + routeClass(indices) + (junctions.has(id) ? " route-junction" : ""));
  }
  for (const [child, indices] of edgePaths) edgeClasses.set(child, "route-edge " + routeClass(indices));
  setPathPalette(pathCount, sidePatterns);
  return { nodeClasses, edgeClasses, sidePatterns };
}

export function previewPathPattern(index, pairs) {
  const highlight = highlightPaths(pathRouteMembership(index, pairs), pairs.length);
  for (const [start, end] of pairs) {
    if (start && end && start !== end) continue;
    const id = start || end;
    if (id != null) {
      const route = highlight.nodeClasses.get(id);
      highlight.nodeClasses.set(id, route ? route + " selected" : "selected");
    }
  }
  return { ...highlight, routeEndpoints: pairs };
}

function showSidePatterns(analysis, result, line) {
  const { sidePatterns, sideEdges } = analysis;
  line(sidePatterns.length
    ? "沿实线追踪所选路径。每条彩色虚线从路径连到侧枝根，同色表示侧枝的拓扑相同。"
    : "所选路径沿途没有侧枝。");
  const details = document.createElement("details");
  const summary = document.createElement("summary");
  summary.textContent = "查看每一步的侧枝";
  details.append(summary);
  const labels = new Map(sidePatterns.map(pattern => [pattern.className, pattern.label]));
  for (const step of analysis.steps) {
    const entries = step.nodes.map((id, i) => {
      if (id == null) return "—";
      const branches = step.branches[i].map(root => root + "（" + labels.get(sideEdges.get(root)) + "）");
      return id + "〔" + (branches.join("、") || "无侧枝") + "〕";
    });
    line("第 " + step.index + " 步　" + entries.join(" / "), details);
  }
  result.append(details);
}

export function showPathAnalysis(analysis, mode, before, after) {
  const result = document.getElementById("path-result");
  result.replaceChildren();
  function line(message, parent = result) {
    const p = document.createElement("p");
    p.textContent = message;
    parent.append(p);
  }
  const { paths, nodePaths, junctions } = analysis;
  for (const [i, path] of paths.entries()) {
    const p = document.createElement("p");
    const key = document.createElement("span");
    key.className = "route-key";
    key.style.color = routeInk(i);
    key.textContent = "路径 " + (i + 1);
    p.append(key, document.createTextNode(path.join(" → ")));
    result.append(p);
  }
  const jointIds = new Set(mode === "pathRelation" ? junctions.map(j => j.id) : []);
  const highlight = highlightPaths(analysis, paths.length, jointIds);
  if (mode === "pathPattern") {
    showSidePatterns(analysis, result, line);
    highlight.routeEndpoints = paths.map(path => [path[0], path.at(-1)]);
  }
  if (mode === "trace" && paths[0].length > 2) {
    // Physical turning angle, in traversal order, including any upward legs.
    function meanTurn(points) {
      const path = paths[0].map(id => points.get(id));
      let sum = 0;
      for (let i = 1; i < path.length - 1; i++) {
        const a = path[i-1], b = path[i], c = path[i+1];
        const ux = b.x-a.x, uy = b.y-a.y, vx = c.x-b.x, vy = c.y-b.y;
        sum += Math.atan2(Math.abs(ux*vy - uy*vx), ux*vx + uy*vy);
      }
      return (sum * 180 / Math.PI / (path.length - 2)).toFixed(1);
    }
    line("平均转角（调整前 → 后） " + meanTurn(before) + "° → " + meanTurn(after) + "°");
  }
  if (mode === "pathRelation") {
    line("所有端点的最近共同祖先：" + analysis.lcaId);
    if (!analysis.sharedSegments.length) line("共享边：无");
    const onSharedEdge = new Set(analysis.sharedSegments.flatMap(segment => segment.nodes));
    const contacts = [...nodePaths].filter(([id, members]) => members.length > 1 && !onSharedEdge.has(id));
    if (contacts.length) line("仅共享节点：" + contacts.map(([id]) => id).join("、"));
    for (const segment of analysis.sharedSegments) {
      line("共享段（路径 " + segment.pathIndices.map(i => i+1).join("、") + "） " + segment.nodes.join(" — "));
    }
    if (jointIds.size) {
      const names = { split: "分歧", merge: "汇合", crossing: "交汇" };
      line(junctions.map(j => (names[j.kind] || "交汇") + "点 " + j.id).join("，"));
    }
    line("紫色表示多条路径经过的节点或边，深色外圈标记分歧与交汇。");
  }
  return highlight;
}
