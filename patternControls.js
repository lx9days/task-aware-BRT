export function isPatternMode(mode) {
  return mode === "patternSearch" || mode === "patternOutlier";
}

// All inputs are drafts. Only the run button sends a task to the layout engine.
export function createPatternControls({ fillChoices, onEdit, onRun, locate }) {
  const el = name => document.getElementById("pattern-" + name);
  const node = el("node"), kind = el("kind"), threshold = el("threshold");
  const result = el("result");
  let mode;

  function refresh() {
    const search = mode === "patternSearch";
    const useThreshold = !search || kind.value === "similar";
    el("kind-field").hidden = !search;
    el("threshold-field").hidden = !useThreshold;
    el("node-label").textContent = search ? "参考子树" : "要检查的父节点";
    el("run").textContent = search ? (node.value ? "查找并对齐" : "发现候选模式") : "识别异常分支";
    el("run").disabled = useThreshold && !threshold.validity.valid;
    let hint = search
      ? "选择参考根或点击树节点。参考留空时，先列出全树候选。"
      : "比较同一父节点下的兄弟分支。父节点留空时，检查全树各组。";
    if (el("run").disabled) hint = "请输入 0 到 1 之间的相似度。";
    el("hint").textContent = hint;
  }

  function edited() {
    result.replaceChildren();
    refresh();
    onEdit();
  }

  function select(id) {
    node.value = id;
    edited();
  }

  node.addEventListener("change", edited);
  kind.addEventListener("change", edited);
  threshold.addEventListener("input", edited);
  el("run").addEventListener("click", () => {
    if (el("run").disabled) return;
    const options = mode === "patternSearch"
      ? { referenceId: node.value || null, kind: kind.value } : { parentId: node.value || null };
    if (mode === "patternOutlier" || kind.value === "similar") options.threshold = threshold.valueAsNumber;
    onRun(options);
  });

  function line(parent, value) {
    const p = document.createElement("p");
    p.textContent = value;
    parent.append(p);
  }
  function list(parent) {
    const ul = document.createElement("ul");
    parent.append(ul);
    return ul;
  }
  function entry(ul, label, description, handler, action) {
    const li = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.setAttribute("aria-label", action + " " + label);
    button.addEventListener("click", handler);
    li.append(button, " " + description);
    ul.append(li);
  }

  function show(pattern, index) {
    result.replaceChildren();
    const nodeClasses = new Map(), edgeClasses = new Map();
    const percent = value => (value * 100).toFixed(1).replace(/\.0$/, "") + "%";
    function paint(root, color, includeIncoming = false) {
      for (const id of index.subtreeNodes.get(root)) {
        nodeClasses.set(id, color);
        if (id !== root || includeIncoming) edgeClasses.set(id, color);
      }
    }

    if (pattern.message) line(result, pattern.message);
    if (pattern.discovery) {
      if (pattern.examples.length) {
        const ul = list(result);
        for (const group of pattern.examples) {
          const others = group.ids.filter(id => id !== group.referenceId);
          entry(ul, group.referenceId, `（${group.size} 个节点）与 ${others.join("、")}`,
            () => select(group.referenceId), "选作参考");
        }
      }
    } else if (mode === "patternSearch" && pattern.valid) {
      const { referenceId, hits } = pattern;
      const roots = new Map(hits.map(hit => [hit.id, hit.exact ? "pattern-exact" : "pattern-similar"]));
      roots.set(referenceId, "pattern-reference");
      // Nested occurrences keep their own color. Their incoming edge belongs
      // to the enclosing occurrence; disjoint roots retain a neutral entry edge.
      const scopes = new Map();
      for (const id of index.preorder) {
        const inherited = scopes.get(index.parent.get(id));
        if (inherited) edgeClasses.set(id, inherited);
        const color = roots.get(id) ?? inherited;
        if (color) {
          scopes.set(id, color);
          nodeClasses.set(id, roots.has(id) ? color + " pattern-root" : color);
        }
      }
      if (hits.length) {
        const eligible = new Set(pattern.alignedIds);
        line(result, "紫色为参考，蓝色为完全相同，青色为近似。点击结果中的根可定位。");
        const ul = list(result);
        for (const hit of hits) {
          const status = eligible.has(hit.id) ? "" : " · 仅标记";
          entry(ul, hit.id, (hit.exact ? "相同" : "近似") + " · " + percent(hit.similarity) + status,
            () => locate(hit.id), "定位");
        }
      }
    } else if (mode === "patternOutlier" && pattern.valid) {
      // A flagged branch can also contain a typical group in a full-tree scan.
      // Draw all normal branches first so nested normal groups cannot hide a flag.
      for (const cohort of pattern.cohorts) {
        if (!cohort.outliers.length) continue;
        for (const id of cohort.typicalIds) paint(id, "pattern-typical", true);
      }
      for (const cohort of pattern.cohorts) {
        for (const item of cohort.outliers) paint(item.id, "pattern-outlier", true);
      }
      if (!node.value) {
        const undecided = pattern.cohorts.filter(c => c.status === "no-majority" || c.status === "ambiguous");
        if (undecided.length) line(result, "以下父节点缺少明确多数模式　" + undecided.map(c => c.parentId).join("、"));
      }
      const flagged = pattern.cohorts.filter(c => c.outliers.length);
      if (flagged.length) {
        line(result, "红色标出异常分支及其接入边，蓝色是同组典型分支。点击异常根可定位。");
        const layoutParents = new Set(pattern.layoutParentIds);
        for (const cohort of flagged) {
          const scope = layoutParents.has(cohort.parentId) ? "" : " · 本组仅标记";
          line(result, `父节点 ${cohort.parentId} · 典型代表 ${cohort.referenceId} · 同组典型 ${cohort.typicalIds.join("、")}${scope}`);
          const ul = list(result);
          for (const item of cohort.outliers) {
            nodeClasses.set(item.id, "pattern-outlier pattern-root");
            entry(ul, item.id, "与代表相似度 " + percent(item.similarity) + " · " + item.reason,
              () => locate(item.id), "定位");
          }
        }
      }
      const cohortMessage = pattern.cohorts[0]?.message;
      if (node.value && !flagged.length && cohortMessage && cohortMessage !== pattern.message) {
        line(result, cohortMessage);
      }
    }
    return { nodeClasses, edgeClasses };
  }

  return {
    reset(nextMode, nodes, dataset) {
      mode = nextMode;
      result.replaceChildren();
      const search = mode === "patternSearch";
      const suggested = search ? dataset.suggestedPatternReference : dataset.suggestedPatternParent;
      fillChoices(node, nodes, suggested || null);
      node.options[0].textContent = search ? "从全树发现候选" : "全树各组兄弟分支";
      refresh();
    },
    select,
    selected: () => node.value,
    show
  };
}
