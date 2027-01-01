// Conservative screen-space bands. Include the entire sloping edge segment
// intersecting each band and round outwards for stroke thickness.
export const band = 3;
export function profile(group, scale) {
  const rows = new Map();
  const x = p => (p.x-group.root.x)*scale;
  const y = p => (p.y-group.root.y)*scale;
  function add(top,bottom,bounds) {
    for(let k=Math.floor(top/band); k<=Math.floor(bottom/band); k++){
      const [l,r]=bounds(k*band);
      const row=rows.get(k);
      rows.set(k,row ? [Math.min(row[0],l),Math.max(row[1],r)] : [l,r]);
    }
  }
  for(const p of group.nodes){
    const radius=p.r*scale;
    add(y(p)-radius,y(p)+radius,()=>[x(p)-radius,x(p)+radius]);
  }
  for(const [p,q] of group.edges){
    const at = h => x(p)+(x(q)-x(p))*Math.max(0,Math.min(1,(h-y(p))/(y(q)-y(p))));
    add(y(p)-2,y(q)+2,h=>{
      const a=at(h-2), b=at(h+band+2);
      return [Math.min(a,b)-2,Math.max(a,b)+2];
    });
  }
  return rows;
}

export function outline(rows){
  const levels=[...rows.keys()].sort((a,b)=>a-b);
  const side=i=>levels.flatMap(k=>[[rows.get(k)[i],k*band],[rows.get(k)[i],(k+1)*band]]);
  return "M"+side(0).concat(side(1).reverse()).join("L")+"Z";
}


// Close the original horizontal gaps before scaling. Recompute the limiting
// contour at every scale rather than interpolating through adjacent branches.
export function packingStep(start, target, time) {
  const ease = t => t*t*(3-2*t);
  const split = target === start.percent ? 1 : (1-start.horizontal)*0.25;
  const horizontal = split === 0 ? 1 : start.horizontal +
    (1-start.horizontal)*ease(Math.min(1,time/split));
  const fraction = split === 1 ? 1 : ease(Math.max(0,(time-split)/(1-split)));
  return {horizontal, percent: time === 1 ? target : start.percent+(target-start.percent)*fraction};
}

// A protected subtree is one rigid block. A route is different: its nodes
// are fixed individually, but each can have independently shrinking children.
function targets(parent, selected, routes = [], fixed = false) {
  const spine = new Set();
  function connect(id) {
    for (let p=id; p!=null && !spine.has(p); p=parent(p)) spine.add(p);
  }
  for (const id of selected) connect(parent(id));
  for (const id of routes) connect(id);
  // Only manually submitted comparison roots may move closer to each other.
  return {selected, spine, movableRoots:fixed ? [] : [...selected]};
}

// Resolve on submission or an explicit scope change. Inspection and edits to the next
// selection must never change the scale or membership of a displayed block.
export function packingTargets(index, task, {keepCompared = false} = {}) {
  if (!task.valid) return null;
  const {mode, analysis, compare, pattern} = task;
  let ids;
  if (mode === "compare") {
    if (compare.overlap) return null;
    ids = compare.rootIds ?? compare.groups.flatMap(g=>[g.rootA,g.rootB]);
  } else if (mode === "patternSearch") {
    ids = pattern.discovery ? pattern.examples.flatMap(g=>g.ids)
      : [pattern.referenceId, ...pattern.hits.map(hit=>hit.id)];
  } else if (mode === "patternOutlier") {
    // Keep the entire sibling cohort, including its deliberately wider gaps.
    ids = pattern.cohorts.filter(c=>c.outliers.length).map(c=>c.parentId);
    if (!ids.length && task.parentId != null) ids = [task.parentId];
  } else if (analysis?.valid) {
    // The path itself is fixed. By default even the side branches being
    // compared share the slider scale. Keep the previous scope for comparison.
    ids = keepCompared ? analysis.steps.filter(step=>step.branches.filter(b=>b.length).length >= 2)
      .flatMap(step=>step.branches.flat()) : [];
  } else return null;

  // A nested match is already inside the outer rigid block. Count and move
  // it only once, without changing the task's list of highlighted matches.
  const candidates = new Set(ids), selected = new Set();
  let end = -1;
  for (const id of index.preorder) {
    if (!candidates.has(id)) continue;
    const [start,last] = index.subtreeRange.get(id);
    if (start <= end) continue;
    selected.add(id);
    end = last;
  }
  if (!selected.size && !analysis) return null;
  const result = targets(id=>index.parent.get(id), selected, analysis?.nodePaths.keys(), !compare?.rootIds);
  const background = [...result.spine].flatMap(id=>index.nodeMap.get(id).children)
    .filter(id=>!result.spine.has(id) && !selected.has(id));
  const families = mode === "pathPattern" && !keepCompared ? analysis.sideGroups : [];
  return {...result, background, families};
}

// Preserve attachment offsets already aligned by the path solver. Different
// steps may reference the same physical branch on partially shared paths.
function alignedGroups(families, byId) {
  const groups = new Map();
  for (const {roots} of families) {
    const offsets = new Map();
    for (const id of new Set(roots)) {
      const p=byId.get(id), parent=byId.get(p.parentId);
      const key=[p.x-parent.x,p.y-parent.y].map(v=>Math.round(v*1e6)).join(",");
      const peers=offsets.get(key) ?? new Set();
      for (const peer of groups.get(id) ?? [id]) peers.add(peer);
      offsets.set(key,peers);
      if (peers.size>1) for (const peer of peers) groups.set(peer,peers);
    }
  }
  // Both packing phases process each group just once, at the first root.
  const aligned = new Map();
  for (const peers of new Set(groups.values())) {
    const members=[...peers];
    for (const id of members) aligned.set(id,members);
  }
  return aligned;
}

// A fixed route may turn back across the tree. A blocking contour can
// therefore belong to another parent. Compare all blocks in screen bands
// and visit free branches from the inside out, preserving their visual order.
function packAroundFixed(blocks, gap, progress, aligned) {
  const origin = {x:0,y:0};
  function refresh(b) {
    b.rows = profile({root:origin, nodes:b.nodes, edges:b.edges},1);
    b.incoming = b.parent ? profile({root:origin,nodes:[],edges:[[b.parent,b.root]]},1) : null;
  }
  for (const [i,b] of blocks.entries()) {
    b.order = i;
    refresh(b);
  }
  const length = b=>Math.abs(b.root.x-b.parent.x);
  const free = blocks.filter(b=>b.background).sort((a,b)=>length(a)-length(b));
  function clearance(b) {
    const dir = Math.sign(b.parent.x-b.root.x);
    let room = length(b);
    for (const other of blocks) {
      if (dir*(other.order-b.order)<=0) continue;
      for (const [k,[left,right]] of b.rows) {
        for (const wall of [other.rows.get(k), other.incoming?.get(k)]) {
          if (!wall) continue;
          room=Math.min(room,(dir>0 ? wall[0]-right : left-wall[1])-gap);
        }
      }
      // A long, shallow parent edge can graze a sibling circle even when
      // both nodes are well separated horizontally.
      if (other.parent===b.parent && dir*(b.parent.x-other.root.x)>0) {
        const dy=b.root.y-b.parent.y;
        const margin=other.root.r*Math.hypot(length(b),dy)/dy;
        room=Math.min(room,dir*(other.root.x-b.root.x)-margin);
      }
    }
    return room;
  }
  const byId = new Map(free.map(b=>[b.root.id,b]));
  for (const b of free) {
    const peers=aligned.get(b.root.id);
    if (peers && peers[0]!==b.root.id) continue;
    const group=peers ? peers.map(id=>byId.get(id)) : [b];
    // The tightest slot limits the whole group, including intermediate frames.
    const room=Math.min(...group.map(clearance));
    if (room<=0) continue;
    const dx=Math.sign(b.parent.x-b.root.x)*room*progress;
    for (const member of group) {
      for (const n of member.nodes) n.x+=dx;
      refresh(member);
    }
  }
}

// Preserve the original comparison entry point for existing callers.
export function packComparison(layout, roots, scale, gap, horizontalProgress = 1) {
  const parent = new Map(layout.nodes.map(n=>[n.id,n.parentId]));
  return packTask(layout, targets(id=>parent.get(id), new Set(roots)), scale, gap, horizontalProgress);
}

export function packTask(layout, {selected, spine, movableRoots, families=[]}, scale, gap, horizontalProgress = 1) {
  const byId = new Map(layout.nodes.map(n=>[n.id,n]));
  const fixed = !movableRoots.length;
  const contours=[], blocks=[];
  function visit(id, parent=null){
    const root=byId.get(id);
    const nodes=[], edges=[];
    const rigid=!spine.has(id);
    const factor=rigid && !selected.has(id) ? scale : 1;
    function add(n,parent){
      const p={...n, x:root.x+(n.x-root.x)*factor, y:root.y+(n.y-root.y)*factor,
        r:n.radius*factor+3, viewScale:factor};
      nodes.push(p);
      if(parent) edges.push([parent,p]);
      if(rigid) for(const child of n.childIds) add(byId.get(child),p);
      return p;
    }
    const top=add(root);
    if (fixed) blocks.push({root:top,parent,nodes:rigid?nodes:[top],edges:rigid?edges:[],
      background:rigid && !selected.has(id)});
    if(!rigid && root.childIds.length){
      const children=[...root.childIds].sort((a,b)=>byId.get(a).x-byId.get(b).x).map(id=>visit(id,top));
      if (!fixed) {
        // The right wall includes earlier siblings that extend below the last one.
        const wall=new Map();
        for(const child of children){
          let x=0;
          for(const [k,[left]] of child.rows){
            if(wall.has(k)) x=Math.max(x,wall.get(k)+gap-left);
          }
          child.offset=x;
          for(const [k,[,right]] of child.rows) wall.set(k,Math.max(wall.get(k)??-Infinity,x+right));
        }
        const first=children[0],last=children.at(-1);
        const span=last.root.x-first.root.x;
        const anchor=span ? (root.x-first.root.x)/span : 0;
        for(const child of children) child.x=root.x-anchor*last.offset+child.offset;
      }
      for(const child of children){
        const dx=(child.x-child.root.x)*horizontalProgress;
        for(const p of child.nodes) p.x+=dx;
        nodes.push(...child.nodes);
        edges.push([top,child.root],...child.edges);
      }
    }
    const rows=rigid || !fixed ? profile({nodes,edges,root:top},1) : null;
    if(rigid) contours.push({root:top,rows,focus:selected.has(id)});
    return {root:top,nodes,edges,rows,x:top.x};
  }
  const tree=visit(layout.nodes.find(n=>n.parentId==null).id);
  const aligned = alignedGroups(families,byId);
  if (fixed) packAroundFixed(blocks,gap,horizontalProgress,aligned);
  const moved=new Map(tree.nodes.map(n=>[n.id,n]));
  return {...layout, nodes:layout.nodes.map(n=>moved.get(n.id)),
    links:layout.links.map(e=>({source:moved.get(e.source.id),target:moved.get(e.target.id)})),
    contours, aligned, before:packingMeasure(byId,movableRoots), after:packingMeasure(moved,movableRoots)};
}

// A single target or a pinned path has no meaningful pairwise distance.
export function packingMeasure(map,roots) {
  if (roots.length<2) return nodeSpan([...map.values()]);
  let sum=0;
  for(let i=0;i<roots.length;i++) for(let j=0;j<i;j++)
    sum+=Math.abs(map.get(roots[i]).x-map.get(roots[j]).x);
  return 2*sum/(roots.length*(roots.length-1));
}

export function nodeSpan(nodes) {
  const r=p=>p.radius*(p.viewScale??1);
  return Math.max(...nodes.map(p=>p.x+r(p)))-Math.min(...nodes.map(p=>p.x-r(p)));
}
