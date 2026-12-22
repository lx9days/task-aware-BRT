// Conservative screen-space bands. Include the entire sloping edge segment
// intersecting each band and round outwards for stroke thickness.
const band = 3;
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

// Only ancestors of the submitted roots can change their child spacing.
// Every other block keeps its complete geometry under a single similarity.
export function packComparison(layout, roots, scale, gap, horizontalProgress = 1) {
  const byId = new Map(layout.nodes.map(n=>[n.id,n]));
  const selected = new Set(roots);
  const spine = new Set();
  for(const id of roots){
    for(let p=byId.get(id).parentId;p!=null;p=byId.get(p).parentId) spine.add(p);
  }
  const contours=[];
  function visit(id){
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
    if(!rigid){
      const children=root.childIds.map(visit).sort((a,b)=>a.root.x-b.root.x);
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
      for(const child of children){
        const dx=(root.x-anchor*last.offset+child.offset-child.root.x)*horizontalProgress;
        for(const p of child.nodes) p.x+=dx;
        nodes.push(...child.nodes);
        edges.push([top,child.root],...child.edges);
      }
    }
    const rows=profile({nodes,edges,root:top},1);
    if(rigid) contours.push({root:top,rows,focus:selected.has(id)});
    return {root:top,nodes,edges,rows};
  }
  const tree=visit(layout.nodes.find(n=>n.parentId==null).id);
  const moved=new Map(tree.nodes.map(n=>[n.id,n]));
  function distance(map){
    let sum=0,count=0;
    roots.forEach((a,i)=>roots.slice(i+1).forEach(b=>{
      sum+=Math.abs(map.get(a).x-map.get(b).x);
      count++;
    }));
    return sum/count;
  }
  return {...layout, nodes:layout.nodes.map(n=>moved.get(n.id)),
    links:layout.links.map(e=>({source:moved.get(e.source.id),target:moved.get(e.target.id)})),
    contours, before:distance(byId), after:distance(moved)};
}
