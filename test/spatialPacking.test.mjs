import assert from "node:assert/strict";
import {createIncrementalLayoutSession, updateIncrementalLayoutSession} from "../taskAwareLayout.js";
import {packComparison} from "../subtreeScale.js";
import {applySpatial, planSpatial} from "../spatialPacking.js";
import {pointSegmentDistance} from "../edgeGeometry.js";

const side=(a,b,c)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
function collisions(layout) {
  const problems = new Set();
  const r=n=>n.radius*n.viewScale;
  for(const p of layout.nodes){
    for(const q of layout.nodes) if(p!==q && Math.hypot(p.x-q.x,p.y-q.y)<r(p)+r(q))
      problems.add([p.id,q.id].join("/"));
    for(const {source:a,target:b} of layout.links)
      if(p!==a && p!==b && pointSegmentDistance(p,a,b)<r(p)+1)
        problems.add([p.id,a.id,b.id].join("/"));
  }
  for(const {source:a,target:b} of layout.links) for(const {source:c,target:d} of layout.links)
    if(side(a,b,c)*side(a,b,d)<0 && side(c,d,a)*side(c,d,b)<0)
      problems.add([a.id,b.id,c.id,d.id].join("/"));
  return problems;
}

let vertical=false,grown=false,improved=false;
for (const [dataset,...roots] of [
  ["shapeZoo","ZC-neck","ZA-tail"], ["shapeZoo","ZC-comb","ZA-tail"],
  ["shapeZoo","ZA-tail","ZC-tail"], ["shapeZoo","ZA","ZB","ZC"],
  ["shapeZoo","ZA-comb","ZB-tail","Z-wing","Z-spikes"],
  ["mediumIrregular","MA1","ME3"], ["largeIrregular","HP017","AC242"], ["balanced","B","C"]
]) {
  const session=createIncrementalLayoutSession(dataset);
  const {aware}=updateIncrementalLayoutSession(session,{mode:"compare",rootIds:roots,fitContours:true});
  const gap=session.config.minGap;
  for(const scale of [.4,.65,1]){
    const build=()=>packComparison(aware,roots,scale,gap);
    const base=build(), existing=collisions(base);
    const original=base.nodes.map(n=>[n.x,n.y,n.viewScale]);
    const plan=planSpatial(base,roots,gap,true);
    assert.deepEqual(base.nodes.map(n=>[n.x,n.y,n.viewScale]),original);
    assert.ok(plan.finalWidth<=plan.width+1e-5 && plan.distance<=base.after+1e-5);
    vertical ||= plan.steps.some(s=>s.y);
    grown ||= plan.steps.some(s=>s.factor>1);
    improved ||= plan.distance<base.after-1;
    const samples=Math.max(plan.steps.length*2,1);
    for(let i=0;i<=samples;i++){
      const frame=applySpatial(build(),roots,plan,i/samples);
      for(const problem of collisions(frame)) assert.ok(existing.has(problem),[dataset,roots,scale,i,problem].join(" "));
      const byId=new Map(frame.nodes.map(n=>[n.id,n]));
      for(const n of frame.nodes){
        if(n.parentId!=null) assert.ok(n.y>byId.get(n.parentId).y);
        assert.ok(n.viewScale>=scale-1e-6 && n.viewScale<=1+1e-6);
      }
      for(const {root,focus} of frame.contours){
        if(focus)assert.equal(root.viewScale,1);
        for(const id of session.index.subtreeNodes.get(root.id)){
          const p=byId.get(id), start=session.target.get(id), origin=session.target.get(root.id);
          for(const axis of ["x","y"]) assert.ok(Math.abs(p[axis]-root[axis]-(start[axis]-origin[axis])*root.viewScale)<1e-5);
        }
      }
      if(i===samples)assert.ok(Math.abs(frame.after-plan.distance)<1e-6);
    }
  }
}
assert.ok(vertical && grown && improved);
console.log("Spatial packing tests passed.");
