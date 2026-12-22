import assert from "node:assert/strict";
import {createIncrementalLayoutSession,updateIncrementalLayoutSession} from "../taskAwareLayout.js";
import {packComparison,packingStep} from "../subtreeScale.js";
import {pointSegmentDistance} from "../edgeGeometry.js";

for (const rootIds of [["ZC-comb","ZA-tail"],["ZA-tail","ZC-tail"],["ZA","ZB","ZC"],["ZB-comb","ZB-tail"],["ZA-comb","ZB-tail","Z-wing","Z-spikes"]]) {
  const session=createIncrementalLayoutSession("shapeZoo");
  const {aware}=updateIncrementalLayoutSession(session,{mode:"compare",rootIds,fitContours:true});
  const before=structuredClone(aware.nodes);
  const original=new Map(before.map(n=>[n.id,n]));
  const frames = Array.from({length:41}, (_,i)=>packingStep({percent:100,horizontal:0},40,i/40));
  assert.deepEqual(frames[0],{percent:100,horizontal:0});
  assert.deepEqual(frames.at(-1),{percent:40,horizontal:1});
  for (const {percent,horizontal} of [...frames,...[40,55,65,80,100].map(percent=>({percent,horizontal:1}))]) {
    const result=packComparison(aware,rootIds,percent/100,session.config.minGap,horizontal);
    if(horizontal===0)assert.equal(result.before,result.after);
    const positions=new Map(result.nodes.map(n=>[n.id,n]));
    assert.equal(positions.size,before.length);
    for(const {root,focus} of result.contours){
      const scale=focus ? 1 : percent/100;
      for(const id of session.index.subtreeNodes.get(root.id)){
        const p=positions.get(id);
        assert.equal(p.viewScale,scale);
        for(const axis of ["x","y"]){
          const offset=original.get(id)[axis]-original.get(root.id)[axis];
          assert.ok(Math.abs(p[axis]-root[axis]-scale*offset)<1e-6);
        }
      }
    }
    for(const p of result.nodes){
      for(const q of result.nodes)if(p!==q)assert.ok(Math.hypot(p.x-q.x,p.y-q.y)>p.radius*p.viewScale+q.radius*q.viewScale);
      for(const {source:a,target:b} of result.links)if(p!==a&&p!==b)
        assert.ok(pointSegmentDistance(p,a,b)>p.radius*p.viewScale, [rootIds,percent,p.id,a.id,b.id].join(" "));
    }
    if(rootIds[0]==="ZA-tail"&&percent===65)assert.ok(result.after<result.before);
  }
  assert.deepEqual(aware.nodes,before);
}
console.log("Comparison scaling passed");
