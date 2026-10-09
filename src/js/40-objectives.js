/* ============================== OBJECTIVES: RAAS, AAS, Invasion, Territory Control, Destruction ============================== */
const CHAIN_TYPES = ["RAAS","AAS","Invasion"];
/** Builds the objective state for a layer. Doesn't write; the caller stores it with W.set("obj", ...). */
function setupObjective(L,{lane}={}){
  const base={type:L.mode,layer:L.id,layerName:L.n,map:S.game.map,done:null};
  if(L.mode==="RAAS"||L.mode==="Invasion"){
    const ln=(lane&&L.lanes.find(l=>l.n===lane))||pick(L.lanes);
    const chain=ln.o.filter(k=>L.clusters[k]).map(k=>{ const p=pick(L.clusters[k]); return {n:p.n,x:p.x,y:p.y,r:clamp(p.r,25,180)}; });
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
  W.set("obj",{phase:O.phase+1}); startDestructionPhase(O.phase);
  W.log({kind:"system",actor:"Objective",result:"crit",text:`Phase ${O.phase} cleared. Phase ${O.phase+1} caches are now in play.`,detail:"",notes:""});
}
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
const inZone = (z,team) => [...S.units.values()].filter(u=>isSoldier(u)&&u.team===team&&alive(u)&&onMap(u)&&dist(u,z)<=z.r).length;
/** Advances one flag's capture meter. Returns the team that lost it, if any. */
function stepFlag(z,lines,{locked}={}){
  const c1=inZone(z,1), c2=inZone(z,2); if(!c1&&!c2) return 0;
  const net=clamp(c1-c2,-3,3)*CAP_STEP; if(!net){ lines.push(`${z.n}: contested (${c1} v ${c2})`); return 0; }
  let o=z.own, v=z.v, lost=0;
  if(o===0){ v+=net; if(v>=100){o=1;v=100;lines.push(`${teamTag(1)} captured ${z.n}`);} else if(v<=-100){o=2;v=-100;lines.push(`${teamTag(2)} captured ${z.n}`);} else lines.push(`${z.n}: ${v>0?teamTag(1):teamTag(2)} capping ${Math.abs(v)}%`); }
  else if(o===1){ if(locked) return 0; v=Math.min(100,v+net); if(v<=0){ o=0; v=0; lost=1; lines.push(`${teamTag(2)} neutralized ${z.n}`);} else lines.push(`${z.n}: ${teamTag(1)} holds ${v}%`); }
  else { v=Math.max(-100,v+net); if(v>=0){ o=0; v=0; lost=2; lines.push(`${teamTag(1)} neutralized ${z.n}`);} else lines.push(`${z.n}: ${teamTag(2)} holds ${-v}%`); }
  z.own=o; z.v=v; return lost;
}
/** Runs at Cleanup: flag capture, TC territory and ticket bleed. */
function objectiveStep(lines){
  if(!objOn()) return; const O=clone(S.obj);
  if(O.chain){ const act=activeFlags();
    for(const k of Object.keys(act)){ const i=+k; const z={...O.chain[i],own:O.own[i],v:O.v[i]}; const lost=stepFlag(z,lines,{locked:O.type==="Invasion"});
      O.own[i]=z.own; O.v[i]=z.v; if(lost) W.ledger(lost,"tickets",-S.game.flagTickets,`lost ${z.n}`); }
  }
  if(O.hexes){ O.hexes.forEach((h,i)=>{ if(!(hexCapturable(i,1)||hexCapturable(i,2))) return; const z={...h}; const lost=stepFlag(z,lines); h.own=z.own; h.v=z.v; if(lost) W.ledger(lost,"tickets",-1,`lost ${h.n}`); });
    const c1=O.hexes.filter(h=>h.own===1).length, c2=O.hexes.filter(h=>h.own===2).length;
    if(c1!==c2){ const loser=c1<c2?1:2; const bleed=Math.ceil(Math.abs(c1-c2)/8); W.ledger(loser,"tickets",-bleed,"territory bleed"); lines.push(`Territory ${c1}–${c2}: ${teamTag(loser)} bleeds ${bleed} ticket${bleed>1?"s":""}`); } }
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
