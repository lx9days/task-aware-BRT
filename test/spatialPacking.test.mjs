import assert from "node:assert/strict";
import {createIncrementalLayoutSession, updateIncrementalLayoutSession} from "../taskAwareLayout.js";
import {packComparison, packingTargets, packTask, packingStep} from "../subtreeScale.js";
import {datasets} from "../layout.js";
import {applySpatial, planSpatial} from "../spatialPacking.js";
import {pointSegmentDistance} from "../edgeGeometry.js";

const side=(a,b,c)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
function collisions(layout) {
  const problems = new Set();
  const r=n=>n.radius*(n.viewScale??1);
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

// Compare every new projection with the actual submitted result. Some input
// trees already have a shallow incoming edge grazing another node.
for (const [dataset,request,expected,keepCompared=false] of [
  ["pathTraceCase", {mode:"trace",paths:[["S","T"]]}, ["AS","BS","CS","LS","U"]],
  ["pathTraceCase", {mode:"trace",paths:[["L","A"]],fitContours:false}, ["S","LS","AS","B","U"]],
  ["pathRelationCase", {mode:"pathRelation",paths:datasets.pathRelationCase.suggestedPaths},
    ["U","SS","JS","KS1","KS2","KS3","KS4","KS5","KS6","ES","QS1","QS2"]],
  ["pathPatternCase", {mode:"pathPattern",paths:datasets.pathPatternCase.suggestedPaths},
    ["AF","BF","CF","AH","AG","BG","BH","CG","CH","AK","BK","BX","CK","U"]],
  ["pathPatternCase", {mode:"pathPattern",paths:datasets.pathPatternCase.suggestedPaths}, ["U"], true],
  ["pathRelationCase", {mode:"pathPattern",paths:datasets.pathRelationCase.suggestedPaths},
    ["U","SS","JS","KS1","KS2","KS3","KS4","KS5","KS6","ES","QS1","QS2"]],
  ["shapeZoo", {mode:"pathPattern",paths:datasets.shapeZoo.suggestedPathPatterns},
    ["ZA-eyes","ZA-ear","ZA-comb","ZA-tail","Z-spikes","Z-control","ZB","ZA-hornnnn","Z-antennannnnnnn"]],
  ["shapeZoo", {mode:"pathPattern",paths:datasets.shapeZoo.suggestedPathPatterns},
    ["ZA-eyes","ZA-ear","ZA-comb","ZA-tail","Z-spikes"], true],
  ["shapeZoo", {mode:"pathRelation",paths:[["Z","ZA-c3-1"],["Z","Z-wing-3"]]}],
  ["mediumIrregular", {mode:"trace",paths:[["MD2-S2","MB3-1"]],fitContours:false}],
  ["structuralPatterns", {mode:"patternSearch",referenceId:"A"}, ["D","X","U"]],
  ["structuralPatterns", {mode:"patternSearch",referenceId:"A",kind:"similar",threshold:.8}, ["X","U"]],
  ["structuralPatterns", {mode:"patternSearch",referenceId:"AF",kind:"similar",threshold:.55}, ["DL"]],
  ["structuralPatterns", {mode:"patternSearch",referenceId:"X"}, ["A","B","C","D","U"]],
  ["structuralPatterns", {mode:"patternSearch"}, ["DF","DL"]],
  ["structuralPatterns", {mode:"patternOutlier",parentId:"P"}, ["U"]],
  ["structuralPatterns", {mode:"compare",autoCompare:true}, ["X","U"]]
]) {
  const session=createIncrementalLayoutSession(dataset,{optimizeBudgetMs:5000});
  const {task,aware}=updateIncrementalLayoutSession(session,{fitContours:true,...request});
  const scope=packingTargets(session.index,task,{keepCompared});
  const {movableRoots,background}=scope;
  assert.deepEqual(movableRoots,[]);
  if(expected) assert.deepEqual(new Set(background),new Set(expected));
  const before=structuredClone(aware.nodes);
  const original=new Map(before.map(n=>[n.id,n]));
  const existing=collisions(aware);
  const owner=new Map();
  for(const root of background) for(const id of session.index.subtreeNodes.get(root)){
    assert.ok(!owner.has(id),"background blocks must be disjoint");
    owner.set(id,root);
  }
  if (dataset==="pathPatternCase") assert.equal(owner.size,keepCompared ? 4 : 37);
  function check(frame,scale){
    assert.ok(Number.isFinite(frame.before) && Number.isFinite(frame.after));
    assert.equal(frame.nodes.length,before.length);
    const byId=new Map(frame.nodes.map(n=>[n.id,n]));
    if (dataset==="pathPatternCase") {
      // Equal parent-to-root offsets must remain equal even mid-replay.
      // BK and BX are distinct shapes, so only the matched pair AK/CK is tied.
      for (const group of [["AF","BF","CF"],["AH","BH","CH"],["AG","BG","CG"],["AK","CK"]]) {
        for (const axis of ["x","y"]) {
          const offsets=group.map(id=>byId.get(id)[axis]-byId.get(session.index.parent.get(id))[axis]);
          assert.ok(Math.max(...offsets)-Math.min(...offsets)<1e-5, group.join("/"));
        }
      }
    }
    for (const p of frame.nodes){
      const root=owner.get(p.id);
      if (!root) {
        assert.equal(p.viewScale,1);
        assert.equal(p.x,original.get(p.id).x);
        assert.equal(p.y,original.get(p.id).y);
      } else {
        assert.equal(p.viewScale,scale);
        for(const axis of ["x","y"]) {
          const offset=original.get(p.id)[axis]-original.get(root)[axis];
          assert.ok(Math.abs(p[axis]-byId.get(root)[axis]-scale*offset)<1e-6);
        }
      }
    }
    for(const issue of collisions(frame)) assert.ok(existing.has(issue),[dataset,task.mode,scale,issue].join(" "));
  }
  const build=(scale,progress=1)=>packTask(aware,scope,scale,session.config.minGap,progress);
  for(let i=0;i<=12;i++){
    const {percent,horizontal}=packingStep({percent:100,horizontal:0},40,i/12);
    check(build(percent/100,horizontal),percent/100);
  }
  for(const scale of [.4,.65,1]){
    const plan=planSpatial(build(scale),movableRoots,session.config.minGap);
    assert.ok(plan.finalWidth<=plan.width+1e-5);
    const samples=task.mode==="pathPattern" ? Math.max(2*plan.steps.length,4) : 4;
    for(let i=0;i<=samples;i++) check(applySpatial(build(scale),movableRoots,plan,i/samples),scale);
    if(dataset==="pathTraceCase" && scale===.65) assert.ok(plan.finalWidth<build(scale).before);
  }
  assert.deepEqual(aware.nodes,before);
}

{
  const s=createIncrementalLayoutSession("structuralPatterns");
  const scope=request=>packingTargets(s.index,updateIncrementalLayoutSession(s,request).task);
  assert.equal(scope({mode:"overview"}),null);
  assert.equal(scope({mode:"trace",paths:[["A","A"]]}),null);
  assert.equal(scope({mode:"compare",rootIds:["A","AF"]}),null);
  assert.deepEqual(scope({mode:"patternSearch",referenceId:"R"}).background,[]);
  assert.deepEqual(scope({mode:"compare",rootIds:["A","C"]}).movableRoots,["A","C"]);
}
console.log("Spatial packing tests passed.");
