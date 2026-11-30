// Path selection is a draft until the user explicitly runs the task.
export function isPathMode(mode) {
  return mode === "trace" || mode === "pathRelation" || mode === "pathPattern";
}

export function createPathControls({ fillChoices, onEdit, onRun }) {
  const el = name => document.getElementById("path-" + name);
  let mode, nodes, examples;
  let paths = [];

  function refresh() {
    const unique = new Set();
    let issue = "";
    for (const [a, b] of paths) {
      if (!a || !b) { issue = "请选择每条路径的起点和终点。"; break; }
      if (a === b) { issue = "一条路径的起点和终点应不同。"; break; }
      const key = JSON.stringify([a, b]);
      if (unique.has(key)) { issue = "这条路径已经按相同方向选过。"; break; }
      unique.add(key);
    }
    el("hint").textContent = issue || "端点已选好，点击「运行路径分析」。";
    el("run").disabled = Boolean(issue);
  }
  function edit() {
    el("result").replaceChildren();
    refresh();
    onEdit();
  }
  function renderRows() {
    el("rows").replaceChildren(...paths.map((pair, i) => {
      const row = document.createElement("fieldset");
      const legend = document.createElement("legend");
      legend.textContent = "路径 " + (i + 1);
      row.append(legend);
      for (const [j, name] of ["起点", "终点"].entries()) {
        const label = document.createElement("label");
        label.textContent = name;
        const select = document.createElement("select");
        select.setAttribute("aria-label", legend.textContent + name);
        fillChoices(select, nodes, pair[j]);
        select.addEventListener("change", () => { pair[j] = select.value || null; edit(); });
        label.append(select);
        row.append(label);
      }
      if (paths.length > 2) {
        const remove = document.createElement("button");
        remove.type = "button";
        remove.textContent = "移除";
        remove.setAttribute("aria-label", "移除" + legend.textContent);
        remove.addEventListener("click", () => { paths.splice(i, 1); renderRows(); edit(); });
        row.append(remove);
      }
      return row;
    }));
    refresh();
  }
  function blank() {
    paths = Array.from({ length: mode === "trace" ? 1 : 2 }, () => [null, null]);
  }
  el("add").addEventListener("click", () => { paths.push([null, null]); renderRows(); edit(); });
  el("clear").addEventListener("click", () => { blank(); renderRows(); edit(); });
  el("example").addEventListener("click", () => {
    paths = (mode === "trace" ? examples.slice(0, 1) : examples).map(pair => [...pair]);
    renderRows(); edit();
  });
  el("run").addEventListener("click", () => onRun(paths.map(pair => [...pair])));
  return {
    reset(nextMode, choices, suggestedPaths) {
      mode = nextMode;
      nodes = choices;
      examples = suggestedPaths || [];
      blank();
      el("result").replaceChildren();
      el("add").hidden = mode === "trace";
      el("example").hidden = examples.length < paths.length;
      renderRows();
    },
    pick(id) {
      if (paths.every(pair => pair.every(Boolean))) {
        paths = paths.map(() => [null, null]);
      }
      const pair = paths.find(pair => pair.includes(null));
      pair[pair.indexOf(null)] = id;
      renderRows(); edit();
    },
    selected() { return paths.flat().filter(Boolean); }
  };
}

const sharedInk = "#73469c";
function routeInk(i) {
  return ["#b15a25", "#167b80", "#5268b5", "#a14078"][i] || `hsl(${(i * 137.5) % 360} 54% 38%)`;
}

export function showPathAnalysis(analysis, mode, before, after) {
  const result = document.getElementById("path-result");
  result.replaceChildren();
  function line(message, parent = result) {
    const p = document.createElement("p");
    p.textContent = message;
    parent.append(p);
  }
  const { paths, edgePaths, nodePaths, junctions, sideNodes, sideEdges } = analysis;
  const jointIds = new Set(junctions.map(j => j.id));
  const nodeClasses = new Map(sideNodes);
  const edgeClasses = new Map(sideEdges);
  function routeClass(indices) { return indices.length > 1 ? "route-shared" : "route-" + indices[0]; }
  for (const [id, indices] of nodePaths) {
    nodeClasses.set(id, "route-node " + routeClass(indices) + (mode === "pathRelation" && jointIds.has(id) ? " route-junction" : ""));
  }
  for (const [child, indices] of edgePaths) edgeClasses.set(child, "route-edge " + routeClass(indices));
  let palette = document.getElementById("route-palette");
  if (!palette) { palette = document.createElement("style"); palette.id = "route-palette"; document.head.append(palette); }
  palette.textContent = paths.map((_, i) => `.route-${i} { --route-ink: ${routeInk(i)}; }`).join("\n") +
    `\n.route-shared { --route-ink: ${sharedInk}; }`;
  for (const [i, path] of paths.entries()) {
    const p = document.createElement("p");
    const key = document.createElement("span");
    key.className = "route-key";
    key.style.color = routeInk(i);
    key.textContent = "路径 " + (i + 1);
    p.append(key, document.createTextNode(path.join(" → ")));
    result.append(p);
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
  if (mode === "pathPattern") {
    line("从各自起点按步数对照。蓝色侧枝为共同部分，红色为差异部分。");
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "查看逐步对应与侧枝";
    details.append(summary);
    for (const step of analysis.steps) {
      const entries = step.nodes.map((id,i) => id == null ? "—" : id + "〔" + (step.branches[i].join("、") || "无侧枝") + "〕");
      line("第 " + step.index + " 步　" + entries.join(" / "), details);
    }
    result.append(details);
  }
  return { nodeClasses, edgeClasses };
}
