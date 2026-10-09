/* ============================== OBJECTIVES: RAAS, AAS, Invasion, Territory Control, Destruction ============================== */
const CHAIN_TYPES = ["RAAS","AAS","Invasion"];
/** Builds the objective state for a layer. Doesn't write; the caller stores it with W.set("obj", ...). */
function setupObjective(L,{lane}={}){
  const base={type:L.mode,layer:L.id,layerName:L.n,map:S.game.map,done:null};
  if(L.mode==="RAAS"||L.mode==="Invasion"){
    const ln=(lane&&L.lanes.find(l=>l.n===lane))||pick(L.lanes);
    const end=ln.o.findIndex((k,i)=>i>0&&!L.clusters[k]&&/main/i.test(k)); // a lane stops at the enemy main
    const chain=(end>0?ln.o.slice(0,end):ln.o).filter(k=>L.clusters[k]).map(k=>{ const p=pick(L.clusters[k]); return {n:p.n,x:p.x,y:p.y,r:clamp(p.r,25,180)}; });
    const inv=L.mode==="Invasion";
    const own=chain.map((_,i)=>inv?2:(i===0?1:i===chain.length-1?2:0)); const v=own.map(o=>o===1?100:o===2?-100:0);
    return {...base,lane:ln.n,chain,own,v,attacker:inv?1:0};
  }
  if(L.mode==="AAS"){ const chain=L.chain.map(c=>({...c,r:clamp(c.r,25,180)})); const own=chain.map((_,i)=>i===0?1:i===chain.length-1?2:0); return {...base,chain,own,v:own.map(o=>o===1?100:o===2?-100:0)}; }
  if(L.mode==="TC"){ const hexes=L.hexes.map(h=>({n:h.n,x:h.x,y:h.y,r:Math.max(h.rx,h.ry),own:h.team,v:h.team===1?100:h.team===2?-100:0}));
    const nn=hexes.map(h=>Math.min(...hexes.filter(o=>o!==h).map(o=>dist(o,h)))).sort((a,b)=>a-b); const spacing=nn[Math.floor(nn.length/2)]||150;
    return {...base,hexes,adj:spacing*1.25}; }
  if(L.mode==="Destruction"){
    const att=L.att||1; const phases=L.phases.map(objs=>objs.flatMap(o=>{ let inside=L.spawns.filter(([x,y])=>pointInPoly({x,y},o.poly));
      if(!inside.length){ const cx=o.poly.reduce((a,p)=>a+p[0],0)/o.poly.length, cy=o.poly.reduce((a,p)=>a+p[1],0)/o.poly.length; inside=[[cx,cy]]; }
      const picks=[]; for(let i=0;i<(o.caches||1)&&inside.length;i++){ const c=pick(inside); picks.push({x:c[0],y:c[1]}); inside=inside.filter(s=>dist({x:s[0],y:s[1]},c)>=(o.minDist||20)); }
      return picks.map(p=>({...p,poly:o.poly})); }));
    return {...base,attacker:att,defender:other(att),phases,phase:0};
  }
  return {type:"free"};
}
function startDestructionPhase(i){ const O=S.obj; const ph=O.phases[i]; if(!ph) return;
  ph.forEach((c,k)=>W.add({id:rid(),kind:"cache",team:O.defender,map:S.game.map,x:Math.round(c.x),y:Math.round(c.y),hp:20,maxHp:20,status:"active",name:`Cache ${i+1}-${k+1}`,phase:i})); }
function cacheDestroyed(c){
  const O=S.obj; if(O.type!=="Destruction") return;
  const left=[...S.units.values()].filter(u=>u.kind==="cache"&&u.phase===O.phase&&u.status!=="dead");
  if(left.length) return;
  if(O.phase+1>=O.phases.length){ W.set("obj",{done:O.attacker}); W.log({kind:"system",actor:"Objective",result:"crit",text:`Every cache is destroyed. ${teamTag(O.attacker)} wins.`,detail:"",notes:""}); return; }
  W.set("obj",{phase:O.phase+1}); startDestructionPhase(O.phase); if(O.front){ destructionFront(O.phase); W.set("obj",{regroup:true}); } // the sides regroup at Cleanup
  W.log({kind:"system",actor:"Objective",result:"crit",text:`Phase ${O.phase} cleared. Phase ${O.phase+1} caches are now in play.`,detail:"",notes:""});
}
/* ---------- front-start bases: gm.front places one FOB + HAB per team; Invasion flags and Destruction phases move them up ---------- */
const FRONT_SUPPLY = 10;   // add: supply in a front-start FOB
const FRONT_FOB = 200;     // add: front-start FOBs sit at most this far behind the front flag's edge (m)
const INV_FOB = 300;       // add: Invasion defenders' FOB this far past the next flag's edge (m)
const DES_FRONT = 180, DES_DEF = 300;   // add: Destruction FOBs: attackers this far from the caches toward their main, defenders this far behind them (m)
const alongLine = (a,b,d) => { const L=dist(a,b)||1; return {x:a.x+(b.x-a.x)*d/L,y:a.y+(b.y-a.y)*d/L}; };
function placeFront(t,p,name){
  const m=curMapMeta(S.game.map), q={x:Math.round(clamp(p.x,0,m.w)),y:Math.round(clamp(p.y,0,m.h))}; let supply=FRONT_SUPPLY;
  for(const o of [...S.units.values()].filter(x=>x.kind==="marker"&&(x.mtype==="fob"||x.mtype==="hab")&&x.team===t&&x.front)){ if(o.mtype==="fob"&&o.supply!=null) supply=o.supply; W.del(o); }
  W.add({id:rid(),kind:"marker",mtype:"fob",team:t,map:S.game.map,...q,supply,name:`FOB ${name}`,front:true});
  W.add({id:rid(),kind:"marker",mtype:"hab",team:t,map:S.game.map,x:q.x+12,y:q.y+12,name:`HAB ${name}`,front:true});
}
const INV_ATK = 240, INV_FORM = 200;   // add: Invasion attackers' FOB / form-up this far short of the next flag's centre (m), at the start and after each flag
const REGROUP = 250;       // add: when the front moves up, units farther than this from their side's form-up spot rejoin it (the walk between objectives is skipped like the opening approach)
/** Invasion bases once flag i is taken (-1 at the start): attackers short of the next flag, defenders behind it. */
function invasionFront(i){ const O=S.obj, c=O.chain, nx=c[i+1]; if(!nx) return;
  const from=i<0?mainOf(1)||{x:nx.x,y:nx.y+400}:c[i], back=c[i+2]||mainOf(2)||nx;
  placeFront(1,alongLine(nx,from,Math.min(nx.r+INV_ATK,dist(nx,from))),i<0?"forward":c[i].n);
  placeFront(2,back===nx?nx:alongLine(nx,back,Math.min(dist(nx,back)*.4,nx.r+INV_FOB)),nx.n); }
const invasionSpots = i => { const c=S.obj.chain, nx=c[i+1]; if(!nx) return null; const from=i<0?mainOf(1)||{x:nx.x,y:nx.y+400}:c[i];
  return {1:[alongLine(nx,from,Math.min(nx.r+INV_FORM,dist(nx,from)))],2:[{x:nx.x,y:nx.y}]}; };
function phaseCentre(i){ const cs=[...S.units.values()].filter(u=>u.kind==="cache"&&u.phase===i&&u.status!=="dead"); if(!cs.length) return null;
  return {x:cs.reduce((a,u)=>a+u.x,0)/cs.length,y:cs.reduce((a,u)=>a+u.y,0)/cs.length}; }
/** Destruction bases for phase i: attackers DES_FRONT m out toward their main, defenders beside the caches. */
function destructionFront(i){ const O=S.obj, c=phaseCentre(i); if(!c) return; const am=mainOf(O.attacker)||{x:c.x+400,y:c.y+400};
  placeFront(O.attacker,alongLine(c,am,DES_FRONT),"forward"); placeFront(O.defender,alongLine(c,am,-DES_DEF),`phase ${i+1}`); }
// Attackers form up DES_FRONT-60 m out; defenders split onto the caches, 20 m behind them.
function destructionSpots(i){ const O=S.obj, c=phaseCentre(i); if(!c) return null; const am=mainOf(O.attacker)||{x:c.x+400,y:c.y+400};
  return {[O.attacker]:[alongLine(c,am,DES_FRONT-60)],[O.defender]:[...S.units.values()].filter(u=>u.kind==="cache"&&u.phase===i&&u.status!=="dead").map(u=>alongLine(u,am,-20))}; }
/** Forms team t up around its spots (a spread spiral per spot). With `far`, only active units farther than that from every spot move. Returns how many moved. */
function formUp(t,sp,far=0){ const m=curMapMeta(S.game.map); let n=0;
  const list=[...S.units.values()].filter(x=>x.team===t&&(x.map===S.game.map||!far&&x.kind==="pc"&&!vehOf(x))&&!x.in&&((isSoldier(x)&&(far?x.status==="active":x.status!=="dead"))||(x.kind==="vehicle"&&x.status!=="dead")));
  list.forEach((x,k)=>{ if(far&&Math.min(...sp.map(s=>dist(s,x)))<=far) return;
    const j=Math.min(sp.length-1,Math.floor(k*sp.length/list.length)), c=sp[j], i=k-Math.ceil(j*list.length/sp.length), a=i*2.39996, r=x.kind==="vehicle"?50+10*i**.5:18*(i+.5)**.5;
    const q={x:Math.round(clamp(c.x+Math.cos(a)*r,0,m.w)),y:Math.round(clamp(c.y+Math.sin(a)*r,0,m.h))};
    W.patch(x,{x:q.x,y:q.y,map:S.game.map,mv:null,cover:isSoldier(x)?"none":x.cover,...(far?{setup:false,overwatch:false}:{})}); n++;
    if(x.kind==="vehicle") for(const p of [...S.units.values()].filter(o=>o.in===x.id)) W.patch(p,{x:q.x,y:q.y}); });
  return n; }
function regroup(sp,where){ if(!sp) return ""; const n=[1,2].map(t=>sp[t]?.length?formUp(t,sp[t],REGROUP):0); return n[0]+n[1]?`Both sides regroup at ${where}`:""; } // public line: no counts (fog, GM-hidden units)
/** Caches stay hidden from the other side until one of its units sees one (SPOT_CACHE, line of sight) or its recon covers it; then they stay marked. */
function spotCaches(){ for(const c of [...S.units.values()].filter(x=>x.kind==="cache"&&x.team&&x.status!=="dead"&&x.map===S.game.map)){ const t=other(c.team); if((c.spotted||{})[t]) continue;
  if((S.teams[t]?.recon||[]).some(r=>r.until>=S.turn.round&&dist(r,c)<=r.r)||viewersOf(t).some(v=>dist(v,c)<=spotRange(v,c)&&lineOfSight(v,c).clear)) W.patch(c,{spotted:{...(c.spotted||{}),[t]:true}}); } }
const HEX_TICKETS = 1;     // add: tickets a team loses with each TC hex
const TC_BLEED = 8;        // add: TC bleed is 1 ticket per this many hexes of difference (rounded up)
const objOn = () => S.obj&&S.obj.type!=="free"&&S.obj.map===S.game.map;
/** Which chain flags each team may capture right now: {index: [teams]}. */
function activeFlags(){
  const O=S.obj; if(!objOn()||!O.chain) return {}; const own=O.own, n=own.length, out={};
  const add=(i,t)=>{ if(i>=0&&i<n) out[i]=(out[i]||[]).concat(t); };
  let a1=-1; for(let i=0;i<n;i++) if(own[i]!==1){a1=i;break;}
  add(a1,1);
  if(O.type!=="Invasion"){ let a2=-1; for(let i=n-1;i>=0;i--) if(own[i]!==2){a2=i;break;} add(a2,2); }
  return out;
}
function hexCapturable(i,team){ const O=S.obj; const h=O.hexes[i]; if(h.own===team) return false; return O.hexes.some(o=>o!==h&&o.own===team&&dist(o,h)<=O.adj); }
// GM-hidden (secret) units don't count: the public meter would give them away.
const inZone = (z,team) => [...S.units.values()].filter(u=>isSoldier(u)&&u.team===team&&!u.secret&&alive(u)&&onMap(u)&&dist(u,z)<=z.r).length;
/** Advances one flag's capture meter. Returns the team that lost it, if any. */
// `may`: the teams allowed to capture it now; the other team's presence only drains a neutral flag back to 0.
function stepFlag(z,lines,{locked,may}={}){
  const c1=inZone(z,1), c2=inZone(z,2); if(!c1&&!c2) return 0;
  const net=clamp(c1-c2,-3,3)*CAP_STEP; if(!net){ lines.push(`${z.n}: contested`); return 0; }
  let o=z.own, v=z.v, lost=0;
  if(o===0){ v+=net; if(may&&v&&!may.includes(v>0?1:2)){ v=0; lines.push(`${z.n}: ${teamTag(net>0?1:2)} holds off the capture`); }
    else if(v>=100){o=1;v=100;lines.push(`${teamTag(1)} captured ${z.n}`);} else if(v<=-100){o=2;v=-100;lines.push(`${teamTag(2)} captured ${z.n}`);} else lines.push(`${z.n}: ${v>0?teamTag(1):teamTag(2)} capping ${Math.abs(v)}%`); }
  else if(o===1){ if(locked) return 0; v=Math.min(100,v+net); if(v<=0){ o=0; v=0; lost=1; lines.push(`${teamTag(2)} neutralized ${z.n}`);} else lines.push(`${z.n}: ${teamTag(1)} holds ${v}%`); }
  else { v=Math.max(-100,v+net); if(v>=0){ o=0; v=0; lost=2; lines.push(`${teamTag(1)} neutralized ${z.n}`);} else lines.push(`${z.n}: ${teamTag(2)} holds ${-v}%`); }
  z.own=o; z.v=v; return lost;
}
/** Runs at Cleanup: flag capture, TC territory and ticket bleed. */
function objectiveStep(lines){
  if(!objOn()) return; const O=clone(S.obj);
  if(O.chain){ const act=activeFlags(), had=O.own.slice();
    for(const k of Object.keys(act)){ const i=+k; const z={...O.chain[i],own:O.own[i],v:O.v[i]}; const lost=stepFlag(z,lines,{locked:O.type==="Invasion",may:act[k]});
      O.own[i]=z.own; O.v[i]=z.v; if(!lost) continue;
      // Invasion (Squad Wiki): defenders lose nothing for a lost flag; the attackers gain tickets for taking it
      if(O.type==="Invasion") W.ledger(other(lost),"tickets",S.game.flagTickets,`took ${z.n}`); else W.ledger(lost,"tickets",-S.game.flagTickets,`lost ${z.n}`); }
    if(O.type==="Invasion"&&O.front){ const i=O.own.findIndex((o,k)=>o===1&&had[k]!==1); if(i>=0&&O.chain[i+1]){ W.set("obj",O); invasionFront(i); lines.push(`The front moves up to ${O.chain[i+1].n}`); const rg=regroup(invasionSpots(i),O.chain[i+1].n); if(rg) lines.push(rg); } }
  }
  if(O.hexes){ O.hexes.forEach((h,i)=>{ const may=[1,2].filter(n=>hexCapturable(i,n)); if(!may.length) return; const z={...h}; const lost=stepFlag(z,lines,{may}); h.own=z.own; h.v=z.v; if(lost) W.ledger(lost,"tickets",-HEX_TICKETS,`lost ${h.n}`); });
    const c1=O.hexes.filter(h=>h.own===1).length, c2=O.hexes.filter(h=>h.own===2).length;
    if(c1!==c2){ const loser=c1<c2?1:2; const bleed=Math.ceil(Math.abs(c1-c2)/TC_BLEED); W.ledger(loser,"tickets",-bleed,"territory bleed"); lines.push(`Territory ${c1}–${c2}: ${teamTag(loser)} bleeds ${bleed} ticket${bleed>1?"s":""}`); } }
  if(O.phases) spotCaches();
  if(O.phases&&O.regroup){ O.regroup=false; const rg=regroup(destructionSpots(O.phase),`the phase ${O.phase+1} caches`); if(rg) lines.push(rg); }
  W.set("obj",O);
}
function winner(){
  const t1=res(1,"tickets"), t2=res(2,"tickets");
  if(t1<=0&&t2<=0) return {team:0,why:"Both teams are out of tickets."};
  if(t1<=0) return {team:2,why:`${teamTag(1)} is out of tickets.`};
  if(t2<=0) return {team:1,why:`${teamTag(2)} is out of tickets.`};
  if(!objOn()) return null; const O=S.obj;
  if(O.done) return {team:O.done,why:"Objective complete."};
  if(O.chain){ if(O.own.every(o=>o===1)) return {team:1,why:`${teamTag(1)} holds every flag.`}; if(O.type!=="Invasion"&&O.own.every(o=>o===2)) return {team:2,why:`${teamTag(2)} holds every flag.`}; }
  return null;
}
