const draftLabels = {
  compare: "待比较的子树根",
  trace: "已选路径端点",
  pathRelation: "已选路径端点",
  pathPattern: "已选路径端点",
  patternSearch: "已选参考根",
  patternOutlier: "待检查的父节点"
};

function classTokens(classes) {
  const tokens = new Set();
  for (const value of classes.values()) {
    for (const token of value.split(" ")) tokens.add(token);
  }
  return tokens;
}

export function renderTreeLegend(mode, highlight, hasSelection, inspecting, hasPeers) {
  const list = document.querySelector("#tree-legend ul");
  const template = document.getElementById("legend-symbol");
  const items = document.createDocumentFragment();

  function add(label, nodeClass = "", edgeClass = "") {
    const item = document.createElement("li");
    const icon = template.content.firstElementChild.cloneNode(true);
    const node = icon.querySelector("g");
    const edge = icon.querySelector("path");
    if (nodeClass === "inspect-anchor" || nodeClass === "inspect-peer") {
      const ring = document.createElementNS("http://www.w3.org/2000/svg", "ellipse");
      for (const [key, value] of Object.entries({ cx: 14, cy: 9, rx: 8, ry: 8, class: "inspection-ring" })) {
        ring.setAttribute(key, value);
      }
      node.prepend(ring);
    }
    if (nodeClass === null) node.remove();
    else node.setAttribute("class", ("tree-node " + nodeClass).trimEnd());
    if (edgeClass === null) edge.remove();
    else {
      edge.setAttribute("class", ("edge " + edgeClass).trimEnd());
      if (nodeClass === null) edge.setAttribute("d", "M1 9 H27");
    }
    item.append(icon, label);
    items.append(item);
  }

  add("未高亮");
  if (!highlight) {
    if (hasSelection && draftLabels[mode]) add(draftLabels[mode], "selected", null);
  } else {
    const nodes = classTokens(highlight.nodeClasses);
    const edges = classTokens(highlight.edgeClasses);
    function mark(key, label, nodeClass = key, edgeClass = key) {
      if (nodes.has(key) || edges.has(key)) {
        add(label, nodes.has(key) ? nodeClass : null, edges.has(key) ? edgeClass : null);
      }
    }

    if (mode === "compare") {
      mark("compare-shared", "组内共有结构");
      mark("compare-different", "差异节点与连接");
    } else if (mode === "patternSearch") {
      mark("pattern-candidate", "已发现的候选子树", "pattern-candidate pattern-root");
      mark("pattern-reference", "参考子树", "pattern-reference pattern-root");
      mark("pattern-exact", "完全相同的子树", "pattern-exact pattern-root");
      mark("pattern-similar", "近似子树（虚线根）", "pattern-similar pattern-root");
    } else if (mode === "patternOutlier") {
      mark("pattern-typical", "同组典型分支");
      mark("pattern-outlier", "异常分支及接入边", "pattern-outlier pattern-root");
    } else {
      if (mode === "pathPattern") mark("selected", draftLabels[mode], "selected", null);
      const routes = [...new Set([...nodes, ...edges])]
        .filter(key => /^route-\d+$/.test(key))
        .map(key => Number(key.slice(6))).sort((a, b) => a - b);
      for (const i of routes) {
        const key = "route-" + i;
        const pair = highlight.routeEndpoints?.[i];
        const label = "路径 " + (i + 1) + (pair ? " · " + pair.join(" → ") : "");
        mark(key, label, "route-node " + key, "route-edge " + key);
      }
      const shared = edges.has("route-shared") ? "多条路径共享的节点和边" : "多条路径共享的节点";
      mark("route-shared", shared, "route-node route-shared", "route-edge route-shared");
      if (nodes.has("route-junction")) add("分歧、汇合或交汇点", "route-node route-shared route-junction", null);
      if (mode === "pathPattern") {
        for (const { label, className, roots } of highlight.sidePatterns) {
          add(label + " · " + roots.length + " 处", null, className);
        }
      }
    }
  }
  if (inspecting) add("点选位置", "inspect-anchor", null);
  if (hasPeers) add("关联位置", "inspect-peer", null);
  list.replaceChildren(items);
}
