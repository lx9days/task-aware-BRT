import {pointSegmentDistance as distance} from "./edgeGeometry.js";
import {profile, nodeSpan as span, packingMeasure} from "./subtreeScale.js?v=path-scope-2";

const side = (a,b,c) => (b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
const crosses = (a,b,c,d) => side(a,b,c)*side(a,b,d)<0 && side(c,d,a)*side(c,d,b)<0;
const radius = p => p.radius*p.viewScale;
function outside(p,a,b,margin) {
  return p.x<Math.min(a.x,b.x)-margin || p.x>Math.max(a.x,b.x)+margin ||
    p.y<Math.min(a.y,b.y)-margin || p.y>Math.max(a.y,b.y)+margin;
}

// A fixed point must stay outside the quadrilateral swept by a moving edge.
// A one-ended attachment sweeps a triangle. All moves preserve edge direction
// inside a block (translation or uniform scaling).
function swept(p,a,b,c,d,margin) {
  if(p.x<Math.min(a.x,b.x,c.x,d.x)-margin || p.x>Math.max(a.x,b.x,c.x,d.x)+margin ||
     p.y<Math.min(a.y,b.y,c.y,d.y)-margin || p.y>Math.max(a.y,b.y,c.y,d.y)+margin) return false;
  const v=[a,b,d,c];
  let positive=false, negative=false;
  for(let i=0;i<4;i++){
    const u=v[i], w=v[(i+1)%4];
    const s=side(u,w,p);
    positive ||= s>0;
    negative ||= s<0;
    if(distance(p,u,w)<margin) return true;
  }
  return positive!==negative;
}

function safe(block, fixed, movingEdges, fixedEdges, trial, gap) {
  for(const p of block){
    const q=trial.get(p.id);
    const r=Math.max(radius(p),radius(q));
    for(const other of fixed){
      const margin=r+radius(other)+gap;
      if(!outside(other,p,q,margin) && distance(other,p,q)<margin) return false;
    }
    for(const [a,b] of fixedEdges){
      if(Math.max(a.x,b.x)<Math.min(p.x,q.x)-r-4 || Math.min(a.x,b.x)>Math.max(p.x,q.x)+r+4 ||
         Math.max(a.y,b.y)<Math.min(p.y,q.y)-r-4 || Math.min(a.y,b.y)>Math.max(p.y,q.y)+r+4) continue;
      if(distance(p,a,b)<r+4 || distance(q,a,b)<r+4 || crosses(p,q,a,b) ||
         distance(a,p,q)<r+4 || distance(b,p,q)<r+4) return false;
    }
  }
  for(const [a,b] of movingEdges){
    const c=trial.get(a.id)??a, d=trial.get(b.id);
    for(const p of fixed){
      if(p!==a && swept(p,a,b,c,d,radius(p)+4)) return false;
    }
    if(!trial.has(a.id)){
      // The parent edge changes direction relative to its own descendants.
      for(const p of block){
        if(p===b) continue;
        const q=trial.get(p.id);
        const ratio=q.viewScale/p.viewScale;
        const end={x:b.x+(a.x-d.x)/ratio,y:b.y+(a.y-d.y)/ratio};
        if(swept(p,a,b,end,b,radius(p)+4)) return false;
      }
    }
    for(const [u,v] of fixedEdges){
      if(crosses(c,d,u,v)) return false;
    }
  }
  return true;
}

// Subdivide the root's displacement domain. Refine promising cells even
// when their center is blocked; a narrow gap can lie near a cell boundary.
function candidates(range,vertical,score,accept) {
  let cells=[{x:0,y:0,w:range,h:vertical}], best=0, choice=null;
  for(let depth=0;depth<5;depth++){
    const next=[];
    for(const cell of cells){
      const w=cell.w/2,h=cell.h/2;
      for(const x of [cell.x-w,cell.x+w]){
        for(const y of h ? [cell.y-h,cell.y+h] : [0]){
          const cost=score(x,y);
          if(!Number.isFinite(cost)) continue;
          const ok=cost<best && accept(x,y);
          if(ok){best=cost;choice={x,y};}
          next.push({x,y,w,h,rank:cost+(ok?0:w*0.5)});
        }
      }
    }
    const near=[...next].sort((a,b)=>Math.hypot(a.x,a.y)-Math.hypot(b.x,b.y)).slice(0,4);
    cells=[...new Set([...near,...next.sort((a,b)=>a.rank-b.rank).slice(0,6)])];
  }
  // Always include the layered alternative.
  if(vertical){
    for(const fraction of [-0.5,-0.25,-0.125,-0.0625]){
      const y=vertical*fraction, cost=score(0,y);
      if(cost<best && accept(0,y)){best=cost;choice={x:0,y};}
    }
    for(let i=-16;i<=16;i++){
      const x=range*i/16, cost=score(x,0);
      if(cost<best && accept(x,0)){best=cost;choice={x,y:0};}
    }
  }
  return choice;
}

function transform(p,origin,{x,y,factor=1}) {
  return {x:origin.x+x+(p.x-origin.x)*factor,y:origin.y+y+(p.y-origin.y)*factor,
    radius:p.radius,viewScale:p.viewScale*factor};
}

export function planSpatial(layout,roots,gap,adaptive=false) {
  const nodes=layout.nodes.map(p=>({...p}));
  const index=new Map(nodes.map(p=>[p.id,p]));
  const edges=layout.links.map(e=>[index.get(e.source.id),index.get(e.target.id)]);
  const background=new Set(layout.contours.filter(c=>!c.focus).map(c=>c.root.id));
  const movable=new Set(background);
  for(const id of roots){
    for(let p=index.get(id);p.parentId!=null;p=index.get(p.parentId)) movable.add(p.id);
  }
  const steps=[];
  const bottom=Math.max(...nodes.map(p=>p.y+radius(p)));
  const width=span(nodes);
  let checked=0;
  function improve(id,grow){
    const origin=index.get(id), parent=index.get(origin.parentId);
    // Aligned branches have equal attachment vectors on different paths.
    // Evaluate and replay them as one translation, never as independent moves.
    const members=layout.aligned?.get(id) ?? [id];
    if (members[0]!==id || (grow && members.length>1)) return;
    const block=members.map(k=>index.get(k));
    const slots=block.map(p=>{
      const anchor=index.get(p.parentId);
      const siblings=anchor.childIds.map(k=>index.get(k)).sort((a,b)=>a.x-b.x);
      const slot=siblings.indexOf(p);
      return {id:p.id,anchor,left:siblings[slot-1],right:siblings[slot+1]};
    });
    for(const p of block) for(const child of p.childIds) block.push(index.get(child));
    const ids=new Set(block.map(p=>p.id));
    const fixed=nodes.filter(p=>!ids.has(p.id));
    const movingEdges=edges.filter(([,b])=>ids.has(b.id));
    const fixedEdges=edges.filter(([,b])=>!ids.has(b.id));
    const level=origin.y-parent.y;
    const baseWidth=span(nodes);
    const bounds=list=>[Math.min(...list.map(p=>p.x-radius(p))),Math.max(...list.map(p=>p.x+radius(p)))];
    const [l,r]=bounds(block), [fl,fr]=bounds(fixed);
    const offsets=[];
    for(const a of roots) if(ids.has(a)) for(const b of roots) if(!ids.has(b))
      offsets.push(index.get(a).x-index.get(b).x);
    const length=Math.hypot(origin.x-parent.x,level);
    const trialFor=move=>new Map(block.map(p=>[p.id,transform(p,origin,move)]));
    function valid(x,y,factor=1){
      checked++;
      const trial=trialFor({x,y,factor});
      for(const {id,anchor,left,right} of slots) {
        const root=trial.get(id);
        if(root.y-anchor.y<radius(anchor)+radius(root)+gap) return false;
        if(left && (left.x>=root.x || side(anchor,left,root)>=0)) return false;
        if(right && (right.x<=root.x || side(anchor,root,right)>=0)) return false;
      }
      const moved=[...trial.values()];
      if(moved.some(p=>p.y+radius(p)>bottom+1e-6)) return false;
      if(span([...fixed,...moved])>baseWidth+1e-6) return false;
      return safe(block,fixed,movingEdges,fixedEdges,trial,gap);
    }
    function score(x,y){
      const delta=roots.length<2 ? 0 :
        offsets.reduce((sum,d)=>sum+Math.abs(d+x)-Math.abs(d),0)*2/(roots.length*(roots.length-1));
      if(delta>1e-6) return Infinity;
      const widthDelta=Math.max(fr,r+x)-Math.min(fl,l+x)-baseWidth;
      if(widthDelta>1e-6) return Infinity;
      const edgeDelta=Math.hypot(origin.x+x-parent.x,level+y)-length;
      return delta+0.28*widthDelta+0.12*edgeDelta+0.018*Math.hypot(x,y);
    }
    let move;
    if(grow){
      if(block.length===1) return;
      for(const scale of [1,0.9,0.8,0.7,0.6,0.5]){
        const factor=scale/origin.viewScale;
        if(factor>1.001 && valid(0,0,factor)){move={x:0,y:0,factor};break;}
      }
    }else{
      move=candidates(Math.min(360,Math.max(96,length)),background.has(id)?level*0.8:0,score,valid);
    }
    if(!move) return;
    const trial=trialFor(move);
    steps.push({id,members,ids:[...ids],...move});
    for(const p of block) Object.assign(p,trial.get(p.id));
  }
  const order=[...movable].sort((a,b)=>index.get(b).depth-index.get(a).depth);
  for(let pass=0;pass<2;pass++) for(const id of order) improve(id,false);
  if(adaptive) for(const id of background) improve(id,true);
  return {steps,checked,width,finalWidth:span(nodes),distance:packingMeasure(index,roots)};
}

// Apply accepted moves in solver order to a fresh horizontal projection.
// Each stage is reversible, including partially played steps.
export function applySpatial(layout,roots,plan,progress=1){
  const map=new Map(layout.nodes.map(n=>[n.id,n]));
  const count=plan.steps.length;
  for(let i=0;i<count && i<count*progress;i++){
    const step=plan.steps[i], origin={...map.get(step.id)};
    const t=Math.min(1,count*progress-i);
    const move={x:t*step.x,y:t*step.y,factor:1+t*((step.factor??1)-1)};
    for(const id of step.ids){
      const p=map.get(id);
      Object.assign(p,transform(p,origin,move));
      p.r=radius(p)+3;
    }
  }
  for(const contour of layout.contours){
    const nodes=[contour.root], edges=[];
    for(const p of nodes) for(const id of p.childIds){
      const child=map.get(id);
      nodes.push(child);
      edges.push([p,child]);
    }
    contour.rows=profile({root:contour.root,nodes,edges},1);
  }
  layout.after=packingMeasure(map,roots);
  return layout;
}
