/* ============================== FIELD: movement, vehicles, logistics, spawning ============================== */
function phaseOrigin(u){ return u.mv&&u.mv.r===S.turn.round&&u.mv.p===S.turn.phase?u.mv:{o:{x:u.x,y:u.y},used:0}; }
function moveBudgetLeft(u){ const o=phaseOrigin(u); return Math.max(0,moveLimit(u)-(o.used||0)); }
const seatsOf = v => { const n=VEH[v.vtype].crew; return ["driver","gunner","commander"].slice(0,n); };
function canSit(u,v,seat){
  const V=VEH[v.vtype];
  if(seat==="pax") return (v.pax||[]).length<V.pax?null:`${V.n} is full.`;
  if(!seatsOf(v).includes(seat)) return `${V.n} has no ${seat} seat.`;
  if(v.seats?.[seat]&&v.seats[seat]!==u.id) return `The ${seat} seat is taken.`;
  if(V.air&&seat==="driver"&&u.role!=="pilot") return "Only a Pilot can fly a helicopter.";
  if(V.armored&&(seat==="driver"||seat==="gunner")&&u.role!=="crew") return `Only a Crewman can ${seat==="driver"?"drive":"gun"} an armored vehicle.`;
  return null;
}
/** Move a unit, enforcing the turn order and the distance budget. Triggers mines and overwatch. */
function moveUnit(u,to,{gm=false,ai=false}={}){
  if(u.kind==="marker"||u.kind==="cache"){ if(!gm) return {ok:false,msg:"Only the GM moves markers."}; W.patch(u,{x:Math.round(to.x),y:Math.round(to.y)}); return {ok:true}; }
  if(u.in) return {ok:false,msg:`${label(u)} is aboard a vehicle. Move the vehicle or disembark.`};
  const free=S.game.freeMove;
  if(!free&&!(phaseKind()==="move"&&phaseTeam()===u.team)) return {ok:false,msg:`${label(u)} can only move during ${teamTag(u.team)} Movement.`};
  if(isSoldier(u)&&u.status!=="active") return {ok:false,msg:`${label(u)} is ${u.status} and can't move.`};
  if(u.kind==="vehicle"){ if(u.status==="dead") return {ok:false,msg:"That vehicle is destroyed."}; if(!crewIn(u,"driver")&&!u.autoCrew) return {ok:false,msg:`${label(u)} needs a driver.`}; }
  const m=curMapMeta(S.game.map); to={x:clamp(to.x,0,m.w),y:clamp(to.y,0,m.h)};
  const o=phaseOrigin(u); const left=free?1e9:moveLimit(u)-(o.used||0); const d=dist(u,to);
  let dest=to, note="";
  if(d>left){ if(left<=1) return {ok:false,msg:`${label(u)} has no movement left this phase.`}; const k=left/d; dest={x:u.x+(to.x-u.x)*k,y:u.y+(to.y-u.y)*k}; note=` (stopped at the ${Math.round(moveLimit(u))} m limit)`; }
  if(u.kind==="vehicle"&&!VEH[u.vtype].air&&!gm){ const hit=minesFor(u).filter(mn=>dist(u,mn)>ZONE).map(mn=>({mn,...alongPath(u,dest,mn)})).filter(h=>dist(h,h.mn)<=ZONE).sort((a,b)=>a.t-b.t)[0]; // driving over a mine sets it off: the vehicle stops there (one it starts beside only goes off if it stays near)
    if(hit&&dist(dest,hit.mn)>ZONE){ dest={x:hit.x,y:hit.y}; note=""; } }
  const moved=dist(u,dest); const p={x:Math.round(dest.x),y:Math.round(dest.y),mv:{r:S.turn.round,p:S.turn.phase,o:o.o,used:(o.used||0)+moved,from:{x:u.x,y:u.y,...(u.kind==="vehicle"?{h:u.heading??null,er:u.evasiveRound??null,eu:u.evasiveUntil??null}:{})}}};
  if(moved>ZONE){ if(isSoldier(u)&&u.cover&&u.cover!=="none") p.cover="none"; if(u.setup) p.setup=false; if(u.overwatch&&!gm) p.overwatch=false; }
  if(u.kind==="vehicle"&&moved>2){ p.heading=Math.round(bearing(u,dest)); if(VEH[u.vtype].evasive&&(p.mv.used>=6*ZONE)){ p.evasiveRound=S.turn.round; p.evasiveUntil=evasiveUntil(u.team); } }
  W.patch(u,p);
  if(u.kind==="vehicle") for(const a of [...S.units.values()].filter(x=>x.in===u.id)) W.patch(a,{x:u.x,y:u.y,map:u.map});
  const extra=[]; afterMove(u,extra,p.mv.from);
  return {ok:true,msg:note,extra};
}
// Evasive Driving lasts "until next round": through the other team's next Action phase, whichever team moved.
function evasiveUntil(team){ for(let r=S.turn.round;r<S.turn.round+3;r++) for(const a of [2,4]) if((r>S.turn.round||S.turn.phase<a)&&phaseTeamAt(a,r)!==team) return r*10+a; return 0; }
function undoMove(u){
  const o=u.mv; if(!o||o.r!==S.turn.round||o.p!==S.turn.phase||!o.from) return {ok:false,msg:"Nothing to undo for this unit this phase."};
  if(u.acted===roundPhase()) return {ok:false,msg:"That unit already acted this phase."};
  const back=o.from; const used=Math.max(0,(o.used||0)-dist(back,u));
  W.patch(u,{x:back.x,y:back.y,mv:{...o,used,from:null},...(u.kind==="vehicle"&&"h" in back?{heading:back.h,evasiveRound:back.er,evasiveUntil:back.eu}:{})});
  if(u.kind==="vehicle") for(const a of [...S.units.values()].filter(x=>x.in===u.id)) W.patch(a,{x:back.x,y:back.y});
  return {ok:true};
}
// The point of segment a→b nearest p, with t its fraction of the way along.
function alongPath(a,b,p){ const dx=b.x-a.x, dy=b.y-a.y, L=dx*dx+dy*dy, t=L?clamp(((p.x-a.x)*dx+(p.y-a.y)*dy)/L,0,1):0; return {t,x:a.x+dx*t,y:a.y+dy*t}; }
const minesFor = u => [...S.units.values()].filter(x=>x.kind==="marker"&&x.mtype==="mine"&&x.team!==u.team&&x.map===u.map);
// Where along its move (from → where it is now) `u` first came within `rng` of `ow` and in its sight, or null.
function sightOnPath(ow,from,u,rng){ const n=Math.max(1,Math.ceil(dist(from,u)/ZONE));
  for(let i=1;i<=n;i++){ const t=i/n, q={...u,x:from.x+(u.x-from.x)*t,y:from.y+(u.y-from.y)*t}; if(dist(ow,q)<=rng&&lineOfSight(ow,q).clear) return {x:q.x,y:q.y}; } return null; }
const AWR_ROLLS = {rp:"",seen:new Set()}; // host memory, never stored on a unit (that would show the mine's owner who came near)
function afterMove(u,extra,from){
  // AT mines: an enemy vehicle within 10 m sets one off (moveUnit stops a vehicle at the first mine on its path).
  if(u.kind==="vehicle"&&!VEH[u.vtype].air) for(const mn of minesFor(u).filter(x=>dist(x,u)<=ZONE)){
    const out=applyDamage(null,u,"4d10",{w:{ignoreArmor:true,cls:"explosive"}}); W.del(mn);
    W.log({kind:"attack",actor:"AT mine",team:mn.team,result:"crit",text:`${label(u)} hits an AT mine`,detail:out,notes:"Mines ignore Armor"}); extra.push("mine");
  }
  // Infantry can spot enemy mines nearby (DC 14 AWR). A failed roll isn't kept for a Versatile reroll: it would show a mine is near.
  // One roll per soldier per mine per phase, so undoing a move and moving again can't re-roll it.
  if(isSoldier(u)) for(const mn of [...S.units.values()].filter(x=>x.kind==="marker"&&x.mtype==="mine"&&x.team!==u.team&&x.map===u.map&&dist(x,u)<=30&&!(x.spotted||{})[u.team])){
    const rp=roundPhase(), k=mn.id+"|"+u.id; if(AWR_ROLLS.rp!==rp){ AWR_ROLLS.rp=rp; AWR_ROLLS.seen.clear(); } if(AWR_ROLLS.seen.has(k)) continue; AWR_ROLLS.seen.add(k);
    const c=rollCheck(u,{stat:"AWR",dc:14,redo:false}); if(c.ok){ W.patch(mn,{spotted:{...(mn.spotted||{}),[u.team]:true}}); W.log({kind:"check",actor:label(u),team:u.team,result:"success",text:`${label(u)} spots an AT mine at ${gridRef(mn.x,mn.y)}`,detail:c.detail,notes:""}); extra.push("spotted"); }
  }
  spotCaches(); // an enemy cache in sight gets marked
  // Overwatch: the first enemy to move into a watcher's sector draws fire, also one that only crosses it. A player's watcher never fires at a GM-hidden mover: its log would name it.
  if(u.status!=="dead"&&(isSoldier(u)||u.kind==="vehicle")) for(const ow of [...S.units.values()].filter(x=>x.overwatch&&x.team!==u.team&&(!u.secret||x.secret)&&alive(x)&&x.map===u.map&&!x.in&&(x.kind!=="vehicle"||crewIn(x,"gunner")||x.autoCrew))){
    const w=weaponOf(ow); if(!w||!(w.ammoLeft>0)) continue; const at=sightOnPath(ow,from||u,u,w.rng*ZONE); if(!at) continue;
    const top=S.log[0]?.id; W.log({kind:"system",actor:label(ow),team:ow.team,result:"narration",text:`${label(ow)} fires from overwatch at ${label(u)}`,detail:"",notes:""});
    attack(ow,u,{overwatchShot:true,at}); W.patch(ow,{overwatch:false}); extra.push("overwatch");
    if(ow.secret) for(const e of S.log){ if(e.id===top) break; if(e.team==null||e.team===ow.team) e.secret=true; } // a hidden watcher's shot is GM-only, like its own orders
    if(!alive(u)) break;
  }
}
/* ---------- boarding ---------- */
function embark(u,v,seat){
  if(!isSoldier(u)||u.status!=="active") return {ok:false,msg:"Only active soldiers can board."};
  if(v.kind!=="vehicle"||v.team!==u.team) return {ok:false,msg:"That's not your team's vehicle."};
  if(v.status==="dead") return {ok:false,msg:"Pick a working vehicle."};
  if(u.in===v.id) return changeSeat(u,v,seat);
  if(dist(posOf(u),v)>ZONE) return {ok:false,msg:`Get within 1 zone (10 m) of ${label(v)} first.`};
  if(!S.game.freeMove&&!(phaseKind()==="move"&&phaseTeam()===u.team)) return {ok:false,msg:"Board during your Movement phase."};
  const why=canSit(u,v,seat); if(why) return {ok:false,msg:why};
  const o=phaseOrigin(u); if(!S.game.freeMove&&(o.used||0)>MOVE_ZONES*ZONE/2) return {ok:false,msg:"Boarding costs half your movement, and you've used more than that."};
  seatUnit(u,v,seat);
  W.patch(u,{in:v.id,seat,x:v.x,y:v.y,cover:"none",setup:false,overwatch:false,mv:{r:S.turn.round,p:S.turn.phase,o:o.o,used:Math.max(o.used||0,MOVE_ZONES*ZONE/2)}});
  W.log({kind:"system",actor:label(u),team:u.team,result:"narration",text:`${label(u)} boards ${label(v)} as ${seat==="pax"?"passenger":seat}`,detail:"",notes:""});
  return {ok:true};
}
function seatUnit(u,v,seat){ if(seat==="pax") W.patch(v,{pax:[...(v.pax||[]).filter(x=>x!==u.id),u.id]}); else W.patch(v,{seats:{...(v.seats||{}),[seat]:u.id}}); }
function unseat(u,v){ const seats={...(v.seats||{})}; for(const k in seats) if(seats[k]===u.id) seats[k]=null; W.patch(v,{seats,pax:(v.pax||[]).filter(x=>x!==u.id)}); gunLost(v); }
const gunLost = v => { if(v.overwatch&&!v.autoCrew&&!crewIn(v,"gunner")) W.patch(v,{overwatch:false}); };
function changeSeat(u,v,seat){ const why=canSit(u,v,seat); if(why) return {ok:false,msg:why}; unseat(u,v); seatUnit(u,v,seat); W.patch(u,{seat}); return {ok:true}; }
function disembark(u,to,{bail=false}={}){
  const v=vehOf(u); if(!v) return {ok:false,msg:`${label(u)} isn't aboard anything.`};
  if(!bail&&!S.game.freeMove&&!(phaseKind()==="move"&&phaseTeam()===u.team)) return {ok:false,msg:"Disembark during your Movement phase."};
  const V=VEH[v.vtype]; let p=to&&dist(to,v)<=15?to:{x:v.x+die(14)-7,y:v.y+die(14)-7};
  if(V.air&&to&&dist(to,v)<=20) p=to; // Rapid Insertion drops troops where the helicopter is
  unseat(u,v);
  const o=phaseOrigin(u); W.patch(u,{in:null,seat:null,x:Math.round(p.x),y:Math.round(p.y),map:v.map,mv:{r:S.turn.round,p:S.turn.phase,o:{x:Math.round(p.x),y:Math.round(p.y)},used:Math.max(o.used||0,MOVE_ZONES*ZONE/2)}});
  return {ok:true};
}
function bailOut(v,by){ const aboard=[...S.units.values()].filter(x=>x.in===v.id); for(const a of aboard) disembark(a,null,{bail:true});
  W.log({kind:"system",actor:label(by||v),team:v.team,result:"narration",text:`Bail out! ${aboard.length} soldiers leave ${label(v)}`,detail:"",notes:"Free action"}); return {ok:true}; }
/* ---------- repair, supply, building ---------- */
function repair(u,v){
  if(v.kind!=="vehicle"||v.status==="dead") return {ok:false,msg:"Pick a working vehicle."};
  if(!(u.role==="eng"||u.role==="crew")) return {ok:false,msg:"Combat Engineers and Crewmen repair vehicles."};
  if(u.in!==v.id&&dist(posOf(u),v)>ZONE) return {ok:false,msg:"Be in or adjacent to the vehicle."};
  if(v.mv&&v.mv.r===S.turn.round&&(v.mv.used||0)>2) return {ok:false,msg:"Can't repair while the vehicle is moving this round."};
  if(v.hp>=v.maxHp) return {ok:false,msg:`${label(v)} is undamaged.`};
  let amt=u.role==="crew"?2:1; let detail="";
  if(recentFire(v.firedOnRound)||[...S.units.values()].some(e=>e.team&&e.team!==u.team&&recentFire(e.firedRound)&&(isSoldier(e)||e.kind==="vehicle")&&e.map===v.map&&dist(posOf(e),v)<=150)){ const c=rollCheck(u,{stat:"CRF",dc:17,redo:{k:"repair",t:v.id,amt,n:`Repair ${label(v)}`}}); detail=c.detail+" (under fire)"; if(!c.ok) amt=0; }
  const hp=Math.min(v.maxHp,v.hp+amt); W.patch(v,{hp});
  W.log({kind:"check",actor:label(u),team:u.team,result:amt?"success":"fail",text:amt?`${label(u)} repairs ${label(v)} +${amt} HP (${hp}/${v.maxHp}, ${vstate(v)})`:`${label(u)} can't get the repair done under fire`,detail,notes:u.role==="crew"?"Crewman: 2 HP per round":"Engineer: 1 HP per round"});
  return {ok:true};
}
// An ammo bag carries ammo, grenades and bandages: it doesn't refill another bag, medkits, mines or C4 (those need a crate or truck).
const BAG_SKIPS = ["ammobag","medkit","atmine","c4"];
function restock(u,{bag=false}={}){ const it=newLoadout(u.role); if(bag) for(const k of BAG_SKIPS) if(k in it) it[k]=u.ammo?.[k]??0; W.patch(u,{ammo:it,needReload:false}); }
function resupplyFrom(src,tgt){
  if(!isSoldier(tgt)||tgt.team!==src.team) return {ok:false,msg:"Pick a teammate."};
  if(dist(posOf(src),posOf(tgt))>ZONE) return {ok:false,msg:"Get within 10 m."};
  restock(tgt,{bag:true}); return {ok:true};
}
const supplySources = (team,pt) => [...S.units.values()].filter(x=>x.team===team&&x.map===S.game.map&&((x.kind==="vehicle"&&x.vtype==="truck"&&x.status!=="dead"&&(x.cargo||0)>0&&dist(x,pt)<=20)||(x.kind==="marker"&&x.mtype==="fob"&&(x.supply||0)>0&&dist(x,pt)<=BUILD.fob.r)));
function spendSupply(team,pt,n){ for(const s of supplySources(team,pt)){ const have=s.kind==="vehicle"?s.cargo:s.supply; if(have>=n){ W.patch(s,s.kind==="vehicle"?{cargo:have-n}:{supply:have-n}); return true; } } return false; }
function loadSupply(v){
  if(v.vtype!=="truck") return {ok:false,msg:"Only logistics trucks carry supply."};
  const m=baseOf(v.team); if(!m||dist(v,m)>m.r+20) return {ok:false,msg:`Load supply at your ${m?.free?"deployment zone":"main base"}.`};
  const room=VEH.truck.cargo-(v.cargo||0); const avail=res(v.team,"supply"); const n=Math.min(room,avail);
  if(n<=0) return {ok:false,msg:avail<=0?"Your team has no Supply Points left to load.":"The truck is already full."};
  W.ledger(v.team,"supply",-n,"loaded onto a truck"); W.patch(v,{cargo:(v.cargo||0)+n});
  W.log({kind:"system",actor:label(v),team:v.team,result:"narration",text:`${label(v)} loads ${n} Supply Points`,detail:`Cargo ${(v.cargo||0)}/${VEH.truck.cargo}`,notes:""}); return {ok:true};
}
function build(u,kind,pt){
  const B=BUILD[kind]; if(!B) return {ok:false,msg:"Unknown build."};
  if(u.role!=="eng"&&kind!=="crate") return {ok:false,msg:"Combat Engineers build FOBs and emplacements."};
  if(dist(posOf(u),pt)>20) return {ok:false,msg:"Build within 20 m of yourself."};
  const team=u.team; const m=curMapMeta(S.game.map);
  if(kind==="fob"){
    const truck=[...S.units.values()].find(x=>x.kind==="vehicle"&&x.vtype==="truck"&&x.team===team&&x.status!=="dead"&&dist(x,pt)<=20&&(x.cargo||0)>=B.cost);
    if(!truck) return {ok:false,msg:`A FOB needs a logistics truck within 20 m carrying at least ${B.cost} supply.`};
    const vis=new Set(visibleUnits(team).map(x=>x.id)); // FOBs the builder's side can't see don't count: the refusal would range them
    const nearFob=[...S.units.values()].find(x=>x.kind==="marker"&&x.mtype==="fob"&&x.map===S.game.map&&vis.has(x.id)&&dist(x,pt)<m.excl);
    if(nearFob) return {ok:false,msg:`Too close to another FOB (${Math.round(dist(nearFob,pt))} m). FOBs need ${m.excl} m between them on this map.`};
    for(const n of [1,2]){ const mn=mainOf(n); if(mn&&dist(mn,pt)<mn.r+(n===team?0:300)) return {ok:false,msg:n===team?"Can't build a FOB inside your main.":"Too close to the enemy main."}; }
    const stock=truck.cargo-B.cost; W.patch(truck,{cargo:0});
    W.add({id:rid(),kind:"marker",mtype:"fob",team,map:S.game.map,x:Math.round(pt.x),y:Math.round(pt.y),supply:stock,name:`FOB ${gridRef(pt.x,pt.y)}`});
    W.log({kind:"system",actor:label(u),team,result:"success",text:`${label(u)} builds a FOB at ${gridRef(pt.x,pt.y)}`,detail:`${stock} supply unloaded into the FOB`,notes:`${B.cost} supply spent`}); return {ok:true};
  }
  if(B.needFob&&![...S.units.values()].some(x=>x.kind==="marker"&&x.mtype==="fob"&&x.team===team&&x.map===S.game.map&&dist(x,pt)<=BUILD.fob.r)) return {ok:false,msg:`A ${B.n} must be inside your FOB's ${BUILD.fob.r} m radius.`};
  if(!spendSupply(team,pt,B.cost)) return {ok:false,msg:`Needs ${B.cost} supply from a FOB or truck nearby.`};
  W.add({id:rid(),kind:"marker",mtype:kind,team,map:S.game.map,x:Math.round(pt.x),y:Math.round(pt.y),name:`${B.n.split(" (")[0]} ${gridRef(pt.x,pt.y)}`});
  if(kind==="sandbags") for(const s of [...S.units.values()].filter(x=>isSoldier(x)&&x.team===team&&onMap(x)&&dist(x,pt)<=8)) W.patch(s,{cover:"hard"});
  W.log({kind:"system",actor:label(u),team,result:"success",text:`${label(u)} builds ${B.n.split(" (")[0].toLowerCase()} at ${gridRef(pt.x,pt.y)}`,detail:"",notes:`${B.cost} supply spent`}); return {ok:true};
}
function fortify(u,tgt){
  if(u.role!=="eng") return {ok:false,msg:"Fortify is a Combat Engineer ability."};
  if(dist(posOf(u),posOf(tgt))>ZONE) return {ok:false,msg:"Get within 10 m."};
  const pt=posOf(u); const paid=spendSupply(u.team,pt,1)||(res(u.team,"supply")>0&&W.ledger(u.team,"supply",-1,"fortify"));
  if(!paid) return {ok:false,msg:"Fortify needs 1 supply (FOB, truck or team pool)."};
  const c=skillCheck(u,"CRF",14,{label:`Fortify ${label(tgt)}'s position`,redo:{k:"fortify",t:tgt.id}}); if(c.ok) W.patch(tgt,{cover:"hard"}); return {ok:true};
}
function placeMine(u,pt){
  if(u.role!=="eng") return {ok:false,msg:"Only Combat Engineers place AT mines."};
  if(!(u.ammo?.atmine>0)) return {ok:false,msg:"No AT mines left."};
  if(dist(posOf(u),pt)>ZONE) return {ok:false,msg:"Place the mine within 10 m of yourself."};
  if([...S.units.values()].some(v=>v.kind==="vehicle"&&v.team!==u.team&&!v.secret&&v.status!=="dead"&&v.map===S.game.map&&!VEH[v.vtype].air&&dist(v,pt)<=ZONE)) return {ok:false,msg:"A mine goes on a vehicle's path, not under it. Use C4."};
  const am={...u.ammo}; am.atmine--; W.patch(u,{ammo:am});
  W.add({id:rid(),kind:"marker",mtype:"mine",team:u.team,map:S.game.map,x:Math.round(pt.x),y:Math.round(pt.y),spotted:{}});
  W.log({kind:"system",actor:label(u),team:u.team,priv:true,result:"narration",text:`${label(u)} places an AT mine`,detail:"",notes:"Hidden from the enemy until spotted (DC 14 AWR)"}); return {ok:true};
}
function c4(u,tgt){
  if(u.role!=="eng") return {ok:false,msg:"Only Combat Engineers carry C4."};
  if(!(u.ammo?.c4>0)) return {ok:false,msg:"No C4 left."};
  if(!(tgt.kind==="vehicle"||tgt.kind==="cache"||(tgt.kind==="marker"&&["fob","hab","crate","sandbags","rally"].includes(tgt.mtype)))) return {ok:false,msg:"C4 goes on a vehicle, cache or emplacement."};
  if(dist(posOf(u),tgt)>ZONE) return {ok:false,msg:"Get adjacent to the target."};
  const am={...u.ammo}; am.c4--; W.patch(u,{ammo:am});
  let out; if(tgt.kind==="marker"){ W.del(tgt); out=`${label(tgt)} destroyed`; } else out=applyDamage(u,tgt,WEAPONS.c4.dmg,{w:{ignoreArmor:true,cls:"explosive"}});
  W.log({kind:"attack",actor:label(u),team:u.team,result:"crit",text:`${label(u)} detonates C4 on ${label(tgt)}`,detail:out,notes:"C4 ignores Armor"}); return {ok:true};
}
/* ---------- spawning ---------- */
const FREE_BASE = {1:[.3,.5],2:[.7,.5]}; // add: without a layer each side deploys on its own flank (where the new-game wizard spawns it)
function baseOf(team){ const m=mainOf(team); if(m) return m; const f=FREE_BASE[team]; if(!f) return null; const mm=curMapMeta(S.game.map); return {x:Math.round(mm.w*f[0]),y:Math.round(mm.h*f[1]),r:50,free:true}; }
function spawnPoints(team,sq){
  const pts=[]; const m=baseOf(team); if(m) pts.push({id:"main",n:m.free?"Deployment zone":"Main base",x:m.x,y:m.y});
  for(const x of S.units.values()){ if(x.kind!=="marker"||x.team!==team||x.map!==S.game.map) continue;
    if(x.mtype==="hab"&&!habBlocked(x)) pts.push({id:x.id,n:label(x),x:x.x,y:x.y});
    if(x.mtype==="rally"&&(!sq||x.sq===sq)) pts.push({id:x.id,n:label(x),x:x.x,y:x.y}); }
  return pts;
}
const habBlocked = h => [...S.units.values()].some(e=>isSoldier(e)&&e.team!==h.team&&!e.secret&&alive(e)&&onMap(e)&&dist(e,h)<=50); // a GM-hidden squad doesn't give itself away
function freshSoldier(base){ const hp=maxHpFor(base); return {...base,hp,maxHp:hp,supp:0,cover:"none",status:"active",bleed:null,bleedLeft:3,bleeding:false,stabilized:false,ammo:newLoadout(base.role),needReload:false,setup:false,overwatch:false,in:null,seat:null,struck:false,used:base.used||{}}; }
function respawn(u,pointId){
  if(u.status!=="dead") return {ok:false,msg:`${label(u)} isn't dead.`};
  if(S.turn.round<(u.deadRound??0)+2) return {ok:false,msg:`Respawn opens in round ${(u.deadRound??0)+2}.`};
  const pt=spawnPoints(u.team,u.sq).find(p=>p.id===pointId)||spawnPoints(u.team,u.sq)[0]; if(!pt) return {ok:false,msg:"Your team has no spawn point: a main, a HAB, or your squad's Rally Point."};
  const f=freshSoldier(u); W.patch(u,{...f,x:Math.round(pt.x)+die(16)-8,y:Math.round(pt.y)+die(16)-8,map:S.game.map,mv:null,acted:null});
  W.ledger(u.team,"tickets",-1,"respawn");
  W.log({kind:"system",actor:label(u),team:u.team,...(u.secret?{secret:true}:{}),result:"narration",text:`${label(u)} respawns at ${pt.n}`,detail:"",notes:"−1 ticket"}); return {ok:true};
}
function npcSoldier(team,role,tier,sq,ft,x,y,name){ return freshSoldier({id:rid(),kind:"npc",role,tier,team,sq,ft,faction:fac(S.teams[team].f),map:S.game.map,x:Math.round(x),y:Math.round(y),name}); }
function spawnSquad(team,tier,at,{secret=false}={}){
  const sq=Math.max(0,...[...S.units.values()].filter(u=>isSoldier(u)&&u.team===team).map(u=>u.sq||0))+1;
  const slots=[["SL","sl"],...FIRETEAMS.B.tmpl.map(r=>["B",r]),...FIRETEAMS.C.tmpl.map(r=>["C",r])];
  if(teamSoldiers(team).length+slots.length>TEAM_MAX) return {ok:false,msg:`Team ${team} would pass ${TEAM_MAX} soldiers.`};
  slots.forEach(([ft,role],i)=>{ const a=i*(2*Math.PI/slots.length); const u=npcSoldier(team,role,tier,sq,ft,at.x+Math.cos(a)*18,at.y+Math.sin(a)*18,`${fac(S.teams[team].f)} ${sq}-${ROLES[role].abbr}${i||""}`); if(secret) u.secret=true; W.add(u); });
  return {ok:true,sq};
}
function poolAvailable(team){ const u=unitData(team); if(!u) return []; const T=S.teams[team]; const used=T.used||{}; const wr=T.wrecks||[];
  return u.v.map(([name,count,vt,tval,delay,resp,pax])=>{ const mine=wr.filter(w=>w.name===name), waiting=mine.filter(w=>w.at>S.turn.round).length, busy=(used[name]||0)-(mine.length-waiting); // a wreck whose round has come is free already
    const delayRound=1+Math.ceil((delay||0)/(S.game.minutesPerRound||2)); return {name,count,vt,vtype:VTYPE[vt]||"apc",tval,delay,resp,left:count-busy,waiting,delayRound,ready:S.turn.round>=delayRound}; }); }
function deployVehicle(team,name,at){
  const p=poolAvailable(team).find(x=>x.name===name); if(!p) return {ok:false,msg:"That vehicle isn't in this unit's pool."};
  if(p.left<=0) return {ok:false,msg:`No ${name} left in the pool${p.waiting?` (${p.waiting} respawning)`:""}.`};
  if(!p.ready) return {ok:false,msg:`${name} is delayed until round ${p.delayRound}.`};
  const T=S.teams[team]; W.set("teams",{[team]:{...T,used:{...(T.used||{}),[name]:(T.used?.[name]||0)+1}}});
  const v=makeVehicle(team,p.vtype,at,{name,pool:name,tvalue:p.tval,respawnMin:p.resp}); W.add(v); return {ok:true,v};
}
function makeVehicle(team,vtype,at,extra={}){
  const V=VEH[vtype]; const hp=V.hp+(arch(S.teams[team].f)==="ru"?2:0);
  return {id:rid(),kind:"vehicle",vtype,team,faction:fac(S.teams[team].f),map:S.game.map,x:Math.round(at.x),y:Math.round(at.y),hp,maxHp:hp,status:"active",seats:{},pax:[],vammo:Object.fromEntries(V.w.map((w,i)=>[i,w.ammo])),cargo:V.cargo?0:null,smoke:V.smoke||0,flares:V.flares||0,heading:0,...extra};
}
// Pool vehicles in use: the live ones on the board plus the wrecks still waiting to respawn. `fresh` (a new battle) drops the wrecks.
function syncPool(team,{fresh=false}={}){ const T=S.teams[team]; if(!T) return; const wrecks=fresh?[]:(T.wrecks||[]), used={};
  for(const v of S.units.values()) if(v.kind==="vehicle"&&v.team===team&&v.pool&&v.status!=="dead") used[v.pool]=(used[v.pool]||0)+1;
  for(const w of wrecks) used[w.name]=(used[w.name]||0)+1;
  if(JSON.stringify(used)!==JSON.stringify(T.used||{})||wrecks.length!==(T.wrecks||[]).length) W.set("teams",{[team]:{...T,used,wrecks}}); }
// A GM-restored wreck takes its slot back from the wreck list; the recount keeps `used` honest.
function unwreck(v){ const T=S.teams[v.team]; if(!T||!v.pool) return; const w=[...(T.wrecks||[])]; let i=w.findIndex(x=>x.id===v.id); if(i<0) i=w.map(x=>x.name).lastIndexOf(v.pool);
  if(i>=0){ w.splice(i,1); W.set("teams",{[v.team]:{...T,wrecks:w}}); } syncPool(v.team); }
// Wrecks come back into the pool once their respawn timer is up: Cleanup frees those due next round, so "respawns round N" is deployable in round N.
function returnWrecks(say=()=>{}){ for(const n of [1,2]){ const T=S.teams[n], R=S.turn.round+1; const ready=(T.wrecks||[]).filter(w=>w.at<=R); if(!ready.length) continue;
  const used={...(T.used||{})}; for(const w of ready){ used[w.name]=Math.max(0,(used[w.name]||0)-1); say(n,`${w.name} is back in the pool`); }
  W.set("teams",{[n]:{...T,used,wrecks:(T.wrecks||[]).filter(w=>w.at>R)}}); } }
