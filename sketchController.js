import { intentFor, recognizeStroke, selectionGeometry } from "./gestureSelection.js";
import { pathRouteMembership } from "./pathAnalysis.js?v=comparison-rules-3";

const labels = { patternSearch:"查找相似", compare:"子树比较", patternOutlier:"兄弟分支比较",
  trace:"追踪路径", pathRelation:"多路径关系", pathPattern:"沿途分支比较" };
function describe(intent) {
  if (!intent || !labels[intent.mode]) return "";
  const ids = intent.paths?.map(pair => pair.join(" → ")) ?? intent.roots;
  return labels[intent.mode] + " · " + ids.join("、");
}

export function installSketch({ svg, geometry, capture, apply, reset, onToggle }) {
  const el = id => document.getElementById(id);
  const undo = el("history-undo"), redo = el("history-redo"), fresh = el("sketch-new");
  const swap = el("sketch-switch"), status = el("sketch-status");
  const entries = [];
  let cursor = -1, group = null, pen = null, pending = false, timer, space = false;
  const enabled = () => document.body.classList.contains("sketch-mode");
  const overlay = document.createElementNS(svg.namespaceURI, "g");
  overlay.setAttribute("class","sketch-overlay");
  function sync(message) {
    undo.disabled = cursor <= 0;
    redo.disabled = cursor >= entries.length-1;
    fresh.disabled = !group;
    swap.hidden = !(group?.paths?.length > 1);
    swap.textContent = group?.mode === "pathRelation" ? "改看沿途分支" : "改看路径关系";
    status.textContent = message ?? (enabled() ? describe(group) : "");
  }
  function record(entry) {
    entries.splice(cursor+1);
    entries.push(entry);
    if (entries.length > 60) entries.shift();
    cursor = entries.length-1;
    group = entry.intent;
    sync();
  }
  function path(d, name) {
    const p = document.createElementNS(svg.namespaceURI,"path");
    p.setAttribute("d",d);
    p.setAttribute("class",name);
    overlay.appendChild(p);
  }
  function preview(intent, geo) {
    overlay.replaceChildren();
    if (intent?.roots) {
      for (const id of intent.roots) path(geo.contour(id).path,"sketch-outline");
    }
    for (const pair of intent?.paths ?? []) {
      const { nodePaths } = pathRouteMembership(geo.index,[pair]);
      const coords = [...nodePaths.keys()].map(id => geo.points.get(id));
      path("M"+coords.map(p => [p.x,p.y]).join("L"),"sketch-route");
    }
    if (pen?.moved) path("M"+pen.points.map(p => [p.x,p.y]).join("L"),"sketch-ink");
    svg.append(overlay);
  }
  function flush() {
    clearTimeout(timer);
    if (!pending) return;
    pending = false;
    overlay.remove();
    apply(entries[cursor]);
    sync();
  }
  function schedule() {
    clearTimeout(timer);
    if (pending) timer = setTimeout(flush, 600);
  }
  function queue(intent, geo) {
    record(capture(intent));
    pending = true;
    preview(intent,geo);
    sync(describe(intent) + " · 停笔后自动布局");
    schedule();
  }
  function cancel() {
    if (!pen) return;
    const { id } = pen;
    pen = null;
    if (svg.hasPointerCapture(id)) svg.releasePointerCapture(id);
    overlay.remove();
    if (pending) preview(group,selectionGeometry(...geometry()));
    sync();
    schedule();
  }
  function clear() {
    cancel();
    clearTimeout(timer);
    pending = false;
    overlay.remove();
    group = null;
  }
  function move(delta) {
    const next = cursor + delta;
    if (!entries[next]) return;
    clear();
    cursor = next;
    const entry = entries[cursor];
    group = entry.intent;
    apply(entry, true);
    sync();
  }
  function setEnabled(value) {
    if (value === enabled()) return;
    cancel();
    flush();
    document.body.classList.toggle("sketch-mode",value);
    el("sketch-toggle").setAttribute("aria-pressed",String(value));
    el("manual-toggle").setAttribute("aria-pressed",String(!value));
    onToggle();
    sync();
  }
  el("sketch-toggle").onclick = () => setEnabled(true);
  el("manual-toggle").onclick = () => setEnabled(false);
  undo.onclick = () => move(-1);
  redo.onclick = () => move(1);
  fresh.onclick = () => {
    flush();
    group = null;
    sync("下一笔开始新一组，当前图形暂时保留。");
  };
  swap.onclick = () => {
    const mode = group.mode === "pathRelation" ? "pathPattern" : "pathRelation";
    queue({ ...group, mode }, selectionGeometry(...geometry()));
    flush();
  };
  function point(e) {
    const p = new DOMPoint(e.clientX,e.clientY).matrixTransform(svg.getScreenCTM().inverse());
    return { x:p.x, y:p.y };
  }
  function draw(e) {
    const p = point(e);
    const last = pen.points.at(-1);
    if (Math.hypot(last.x-p.x,last.y-p.y) < 1) return;
    if (!pen.moved) {
      if (Math.hypot(last.x-p.x,last.y-p.y) < 5) return;
      pen.moved = true;
      pen.geo = selectionGeometry(...geometry());
      if (e.type === "pointermove") svg.setPointerCapture(pen.id);
    }
    pen.points.push(p);
    const stroke = recognizeStroke(pen.points,pen.geo);
    pen.intent = stroke && intentFor(pen.geo.index,stroke,group);
    preview(pen.intent?.error ? null : pen.intent,pen.geo);
    status.textContent = pen.intent?.error ?? (describe(pen.intent) || "闭合圈选，或划到目标节点");
  }
  svg.addEventListener("pointerdown", e => {
    if (!enabled() || e.button !== 0 || pen || !e.isPrimary) return;
    if (space) { flush(); return; }
    clearTimeout(timer);
    pen = { id:e.pointerId, points:[point(e)] };
    if (document.activeElement?.matches("button,select,input")) document.activeElement.blur();
    e.stopPropagation();
  },true);
  svg.addEventListener("wheel", e => {
    if (pen) { e.preventDefault(); e.stopPropagation(); }
    else if (pending) flush();
  }, { capture:true, passive:false });
  svg.addEventListener("pointerleave", e => {
    if (pen?.id === e.pointerId && !pen.moved) cancel();
  });
  svg.addEventListener("pointermove", e => {
    if (pen?.id === e.pointerId) draw(e);
  });
  svg.addEventListener("pointerup", e => {
    if (pen?.id !== e.pointerId) return;
    draw(e);
    const { moved, intent, geo } = pen;
    pen = null;
    if (moved) {
      overlay.remove();
      geometry()[2].suppressClickUntil = performance.now()+160;
      if (intent && !intent.error) return queue(intent,geo);
      sync(intent?.error ?? "未识别选区。请圈住子树，或从一个节点划向另一个节点。");
    }
    schedule();
  });
  for (const type of ["pointercancel","lostpointercapture"]) {
    svg.addEventListener(type,e => { if (e.pointerId === pen?.id) cancel(); });
  }
  svg.addEventListener("dblclick",e => {
    if (e.target.closest(".tree-node,.edge") || performance.now() < geometry()[2].suppressClickUntil) return;
    e.preventDefault();
    clear();
    reset();
  });
  const release = () => { space = false; svg.classList.remove("space-pan"); };
  window.addEventListener("blur", () => { cancel(); release(); });
  document.addEventListener("keyup", e => { if (e.code === "Space") release(); });
  document.addEventListener("keydown",e => {
    if (e.isComposing) return;
    const overCanvas = svg.matches(":hover");
    if (!overCanvas && e.target.closest("input,textarea,select,[contenteditable=true]")) return;
    if (e.key === "Escape") cancel();
    if (e.code === "Space" && (overCanvas || !e.target.closest("button")) && enabled()) {
      e.preventDefault();
      space = true;
      svg.classList.add("space-pan");
    }
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const key = e.key.toLowerCase();
    if (key === "z" || key === "y") {
      e.preventDefault();
      move(key === "y" || e.shiftKey ? 1 : -1);
    }
  });
  return {
    enabled, setEnabled, panning: () => space,
    record(entry) { clear(); record(entry); },
    clearDataset() { clear(); entries.length = 0; cursor = -1; sync(); }
  };
}
