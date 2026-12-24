import { describe, it, expect, vi } from "vitest";
import { GestureSelection, TargetGrid, visibleFrom, type Target } from "../src/engine/gestureSelection";
import { poseOf, PoseHold } from "../src/engine/handPoses";
import { command, localAction, type GlobeControl } from "../src/engine/bruno";
import { encounterSummary } from "../src/engine/selectedObject";

const a:Target = {id:100, index:0, name:"Alpha", color:"blue", x:31, y:32};
const b = {...a,id:200,index:1,name:"Bravo", x:32};
describe("gesture selection", () => {
  it("finds the nearest marker across grid cells with a distance limit", () => {
    const grid = new TargetGrid();
    grid.add(b); grid.add(a); grid.add({...a, x:48});
    expect(grid.nearby(a)).toEqual([a,b]);
    expect(grid.nearby({x:0,y:0})).toEqual([]);
  });
  it("rejects objects behind Earth but preserves near-side and limb objects", () => {
    expect(visibleFrom(0,0,4,0,0,-1.1)).toBe(false);
    expect(visibleFrom(0,0,4,0,0,1.1)).toBe(true);
    expect(visibleFrom(0,0,4,1.8,0,-1.1)).toBe(true);
  });
  it("pins exactly once after a stable hold", () => {
    const s = new GestureSelection();
    const aim = (t:number)=>s.update(a,t,()=>[a,b]);
    for (const t of [0,200,400,600,699]) expect(aim(t).commit).toBe(false);
    expect(aim(700)).toMatchObject({target:a,commit:true});
    expect(aim(800).commit).toBe(false);
    s.reset();
    expect(aim(900).progress).toBe(0);
  });
  it("cycles overlapping objects and restarts the hold for the chosen ID", () => {
    const s = new GestureSelection();
    const aim = (t:number,x=31)=>s.update({x,y:32},t,()=>[a,b]);
    aim(0);aim(220);
    expect(aim(450,56)).toMatchObject({target:b,progress:0});
    expect(aim(700,56).commit).toBe(false);
    aim(900,56);
    expect(aim(1150,56)).toMatchObject({target:b,commit:true});
  });
  it("can walk a dense cluster without confirming during continuous cycling", () => {
    const s = new GestureSelection();
    const group = [a,b,{...a,id:300},{...a,id:400}];
    const aim = (t:number,x=31)=>s.update({x,y:32},t,()=>group);
    aim(0);aim(200);
    expect(aim(250,81)).toMatchObject({cycling:true,target:b,progress:0});
    aim(470,81);
    expect(aim(720,81).target?.id).toBe(300);
    aim(940,81);
    expect(aim(1190,81)).toMatchObject({commit:false,progress:0,target:{id:400}});
    expect(aim(1300)).toMatchObject({cycling:false,progress:0});
    aim(1500);aim(1750);
    expect(aim(2000)).toMatchObject({target:{id:400},commit:true});
  });
  it("cancels on tracking gaps, removal, movement and empty space", () => {
    const s = new GestureSelection();
    s.update(a,0,()=>[a]);
    expect(s.update(a,450,()=>[a]).progress).toBe(0);
    s.update(a,600,()=>[a]);
    expect(s.update(a,820,()=>[b])).toMatchObject({target:b,progress:0});
    expect(s.update({x:31,y:113},1000,()=>[]).target).toBeUndefined();
    expect(s.update(a,1100,()=>[b]).progress).toBe(0);
  });
});
describe("single-hand poses", () => {
  const hand = (count:number) => {
    const lm=Array.from({length:21},()=>({x:.5,y:.5,z:0,visibility:1}));
    lm[0].y=.8;
    [8,12,16,20].forEach((k,i)=>lm[k].y=i<count?.22:.58);
    if(count>0)lm[4].x=.72;
    return lm;
  };
  it("distinguishes pointing, a V, a fist, palm and thumb direction", () => {
    expect(poseOf(hand(0))).toBe("hide");
    expect(poseOf(hand(1))).toBe("point");
    expect(poseOf(hand(2))).toBe("path");
    expect(poseOf(hand(3))).toBeNull();
    expect(poseOf(hand(4))).toBe("reset");
    const thumb=hand(0);
    thumb[4].y=.15;expect(poseOf(thumb)).toBe("open");
    thumb[4].y=.86;expect(poseOf(thumb)).toBe("clear");
  });
  it("debounces actions and requires a longer hold for clear", () => {
    const h=new PoseHold();
    for(const t of [0,240,480,720]) expect(h.sample("clear",t)).toBeNull();
    expect(h.sample("clear",860)).toBe("clear");
    expect(h.sample("clear",980)).toBeNull();
    h.sample("open",1000); h.sample("open",1200);
    expect(h.sample("open",1700)).toBeNull();
    h.sample("open",1900);h.sample("open",2100);
    expect(h.sample("open",2260)).toBe("open");
  });
});
describe("selected satellite voice answers", () => {
  it("routes local questions to the pin only", () => {
    expect(command("Explain this satellite")).toBe("explain");
    expect(command("Check its collision risk.")).toBe("risk");
    const selectedAnswer=vi.fn(()=> "Alpha");
    const ctrl={selectedAnswer} as unknown as GlobeControl;
    expect(localAction("risk",ctrl,[],false,"en",vi.fn(),vi.fn())).toContain("Select");
    expect(selectedAnswer).not.toHaveBeenCalled();
    expect(localAction("explain",ctrl,[],true,"en",vi.fn(),vi.fn())).toBe("Alpha");
  });
  it("never reports an all-clear for stale or missing data", () => {
    const now = Date.now();
    const feed={captured:new Date(now-2e4).toISOString(),source:"test",rows:[
      {a:1,b:2,nameA:"Alpha",nameB:"Bravo",utc:new Date(now+1e4).toISOString(),km:1.2,speed:7}
    ]};
    expect(encounterSummary(2,feed,now)).toContain("Alpha");
    expect(encounterSummary(1,feed,now)).toContain("Bravo");
    expect(encounterSummary(3,feed,now)).toContain("incomplete");
    expect(encounterSummary(1,feed,now+86400000)).toContain("unknown");
    expect(encounterSummary(1,null,now)).toContain("unavailable");
  });
});
