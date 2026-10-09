/* ============================== RULES: checks, combat, medical ============================== */
function auraFor(u){ if(!isSoldier(u)) return null; const p=posOf(u);
  return [...S.units.values()].find(o=>isSoldier(o)&&o.role==="sl"&&o.id!==u.id&&o.team===u.team&&o.auraRound===S.turn.round&&alive(o)&&o.map===u.map&&dist(posOf(o),p)<=EARSHOT&&!(o.auraUsed||[]).includes(u.id))||null; }
/** d20 + stat (+ role bonus) vs DC, with the sheet's advantage/disadvantage sources applied. */
function rollCheck(actor,{stat,dc,adv,dis,scope,extra=0,label:lbl,redo}){
  const adv0=!!adv, dis0=!!dis, notes=[]; let bonus=statBonus(actor,stat,scope)+extra;
  if(isSuppressed(actor)){ dis=true; notes.push("suppressed: disadvantage"); }
  if(stat==="MOB"&&actor.maxHp&&actor.hp<=actor.maxHp/2&&isSoldier(actor)){ dis=true; notes.push("wounded: disadvantage on Mobility"); }
  const v=vehOf(actor); if(v&&(vstate(v)==="DAMAGED"||vstate(v)==="CRITICAL")){ bonus-=2; notes.push("vehicle damaged: −2 crew checks"); }
  const sl=auraFor(actor); let aura=0; if(sl){ aura=1; notes.push(`${label(sl)}'s Command Aura +1`); W.patch(sl,{auraUsed:[...(sl.auraUsed||[]),actor.id]}); }
  const r=d20(adv,dis); const total=r.value+bonus+aura; const ok=r.value===20||(r.value!==1&&total>=dc);
  // Rifleman Versatile: a PC's last failed check this round can be rerolled with the same modifiers; `redo` replays what success would have done
  if(!ok&&actor.kind==="pc"&&redo!==false) W.patch(actor,{lastFail:{stat,dc,label:lbl||null,adv:adv0,dis:dis0,scope:scope||null,extra,round:S.turn.round,redo:redo||null}});
  return {r,total,ok,notes,detail:`d20${r.mode?` (${r.mode})`:""} [${r.faces.join(",")}] ${sgn(bonus)} ${stat}${aura?" +1 aura":""} = ${total} vs ${lbl||"DC"} ${dc}`};
}
function skillCheck(actor,stat,dc,opts={}){
  const c=rollCheck(actor,{stat,dc,...opts});
  if(c.ok&&actor.lastFail&&!opts.keepFail) W.patch(actor,{lastFail:null});
  W.log({kind:"check",actor:label(actor),team:actor.team,result:c.ok?"success":"fail",text:`${opts.label||STATS.find(s=>s[0]===stat)[1]+" check"}: ${c.ok?"success":"failure"}`,detail:c.detail,notes:c.notes.join(" · ")});
  return c;
}
/* ---------- weapons ---------- */
// choice: weapon key for soldiers ("rifle","lat"...), or vehicle weapon index (number)
function weaponOf(u,choice){
  if(isSoldier(u)){ const r=ROLES[u.role]; const key=choice&&WEAPONS[choice]?choice:r.primary; const w=WEAPONS[key]; return w&&w.dmg?{...w,key,ammoLeft:u.ammo?.[key]??0}:null; }
  if(u.kind==="vehicle"){ const list=VEH[u.vtype].w; const i=+choice||0; const w=list[i]; return w?{...w,key:i,vehicle:true,ammoLeft:u.vammo?.[i]??0}:null; }
  return null;
}
function shooterFor(u){ // vehicles fire through their gunner; returns {pos, eye, bonus, notes}
  if(u.kind==="vehicle"){ const g=crewIn(u,"gunner"); const notes=[];
    let bonus=g?statBonus(g,"MRK"):(u.autoCrew?2:0); if(!g&&!u.autoCrew) notes.push("no gunner");
    const st=vstate(u); if(!g&&(st==="DAMAGED"||st==="CRITICAL")){ bonus-=2; notes.push("damaged: −2"); } // a seated gunner gets this from rollCheck
    return {pos:{x:u.x,y:u.y},eye:eyeHeight(u),bonus,notes,gunner:g}; }
  const p=posOf(u); const v=vehOf(u); return {pos:p,eye:v?eyeHeight(v):eyeHeight(u),bonus:0,notes:[]};
}
function flankedBy(att,tgt){ // another friendly with LOS from a bearing 90°+ away from the attacker's
  const b0=bearing(tgt,posOf(att));
  return [...S.units.values()].some(o=>o.id!==att.id&&o.team===att.team&&(isSoldier(o)||o.kind==="vehicle")&&alive(o)&&o.map===tgt.map&&!o.in&&dist(o,tgt)<=300&&angDiff(bearing(tgt,o),b0)>=90&&lineOfSight(o,tgt).clear);
}
function heliEyes(team,tgt){ return [...S.units.values()].some(o=>o.kind==="vehicle"&&o.vtype==="heli"&&o.team===team&&alive(o)&&o.map===tgt.map&&dist(o,tgt)<=300&&(crewIn(o,"driver")||o.autoCrew)); }
function vehArmorVs(tgt,att,w){
  if(tgt.kind!=="vehicle") return {armor:0,notes:[]}; const notes=[]; let a=VEH[tgt.vtype].armor;
  if(w.ignoreArmor){ notes.push("ignores Armor"); return {armor:0,notes}; }
  if(w.ap){ a-=w.ap; notes.push(`Armor Breaker −${w.ap}`); }
  if(tgt.heading!=null){ const rel=angDiff(tgt.heading,bearing(tgt,posOf(att))); if(rel>=60){ a-=2; notes.push(rel>=120?"rear shot −2 Armor":"flank shot −2 Armor"); } }
  return {armor:Math.max(0,a),notes};
}
/** Resolve one attack. Returns {ok, msg} on refusal, otherwise logs and returns {ok:true, result}. */
function attack(att,tgt,opts={}){
  if(!tgt||att.id===tgt.id) return {ok:false,msg:"Pick a different target."};
  if(att.kind!=="vehicle"&&!alive(att)) return {ok:false,msg:`${label(att)} is ${att.status} and can't attack.`};
  if(att.kind==="vehicle"&&att.status==="dead") return {ok:false,msg:"That vehicle is destroyed."};
  if(att.kind==="vehicle"&&!crewIn(att,"gunner")&&!att.autoCrew) return {ok:false,msg:`${label(att)} needs a gunner.`};
  const w=weaponOf(att,opts.weapon); if(!w) return {ok:false,msg:`${label(att)} has no weapon for that.`};
  if(!(w.ammoLeft>0)) return {ok:false,msg:`${label(att)} is out of ${w.n} ammo. Resupply from an ammo bag, crate or truck.`};
  if(w.key==="hat"&&att.needReload) return {ok:false,msg:`${label(att)} must reload the HAT launcher first (takes an action).`};
  const v=vehOf(att); if(v&&isSoldier(att)){ const V=VEH[v.vtype]; if(V.armored||V.air) return {ok:false,msg:`Passengers can't fire from a closed ${V.n}. Disembark first.`}; }
  if(tgt.status==="dead") return {ok:false,msg:`${label(tgt)} is already ${isSoldier(tgt)?"dead":"destroyed"}.`};
  if(att.kind==="vehicle"){ const vw=VEH[att.vtype].w[w.key]; if(vw.once&&att.mainShot===S.turn.round) return {ok:false,msg:"The main gun fires once per round."};
    if(VEH[att.vtype].oneWeapon&&att.weaponRound&&att.weaponRound.r===S.turn.round&&att.weaponRound.i!==w.key) return {ok:false,msg:"Attack helicopters use one weapon system per round."}; }
  const P=opts.at?{...tgt,x:opts.at.x,y:opts.at.y}:tgt; // opts.at: where the target was when it drew the shot (an overwatch crossing)
  const sh=shooterFor(att); const d=dist(sh.pos,P); const rng=w.rng*ZONE;
  if(d>rng*2) return {ok:false,msg:`${label(tgt)} is ${Math.round(d)} m away; ${w.n} reaches ${rng} m (${rng*2} m at Disadvantage).`};
  const notes=[...sh.notes,`${Math.round(d)} m`,w.n]; let adv=false, dis=false;
  if(d>rng){ dis=true; notes.push("beyond listed range: disadvantage"); }
  const los=lineOfSight({...sh.pos},P,{eyeA:sh.eye,ignoreSmoke:VEH[att.vtype]?.thermal}); if(!los.clear&&!w.indirect){ dis=true; notes.push(`no line of sight (${los.by}): disadvantage`); }
  const called=w.key==="dmr"&&d>5*ZONE; const def=defense(tgt,{ignoreCover:called});
  if(tgt.cover==="hard"&&isSoldier(tgt)&&!tgt.in){ if(called) notes.push("Called Shot ignores cover"); else if(w.indirect) notes.push("arcing shot ignores hard-cover disadvantage"); else { dis=true; notes.push("hard cover: disadvantage"); } }
  if(w.key==="dmr"&&d<=3*ZONE){ dis=true; notes.push("Marksman weak at close range"); }
  if(flankedBy(att,P)){ adv=true; notes.push("flanking: advantage"); }
  if((tgt.calledBy||{})[att.team]===S.turn.round){ adv=true; notes.push("spotter call-out: advantage"); }
  if(att.kind==="vehicle"&&att.callRound===S.turn.round){ adv=true; notes.push("commander call: advantage"); }
  if(!att.in&&isSoldier(att)&&heliEyes(att.team,tgt)){ adv=true; notes.push("Eyes in the Sky: advantage"); }
  if(arch(att.faction||S.teams[att.team]?.f)==="ins"&&!att.struck){ adv=true; notes.push("ambush: advantage on first strike"); W.patch(att,{struck:true}); }
  if(tgt.kind==="vehicle"&&VEH[tgt.vtype].evasive&&evading(tgt)){ dis=true; notes.push("evasive driving: disadvantage"); }
  if(att.vtype==="mbt"&&isSoldier(tgt)&&(tgt.calledBy||{})[att.team]!==S.turn.round){ dis=true; notes.push("MBT spotting infantry without a call-out: disadvantage"); }
  let extra=sh.bonus; if(opts.overwatchShot&&arch(att.faction||S.teams[att.team]?.f)==="gb"){ extra+=1; notes.push("Overwatch +1"); }
  const shooter=att.kind==="vehicle"?(sh.gunner||att):att;
  const c=rollCheck(shooter,{stat:"MRK",dc:def,adv,dis,scope:w.launcher?"launcher":"attack",extra:att.kind==="vehicle"?extra-statBonus(shooter,"MRK"):extra,label:"Defense",
    redo:{k:"attack",a:att.id,t:tgt.id,w:w.key,n:`Attack on ${label(tgt)}`}});
  notes.push(...c.notes);
  const nat=c.r.value; let result, text, dmgText="";
  if(nat===1){
    const crowd=[...S.units.values()].filter(o=>isSoldier(o)&&o.id!==att.id&&o.id!==tgt.id&&o.team===att.team&&o.status!=="dead"&&onMap(o)&&dist(o,tgt)<=ZONE);
    if(crowd.length){ const ally=pick(crowd); dmgText=applyDamage(att,ally,w.dmg,{w}); result="fumble"; text=`Friendly fire! ${label(att)} hits ${label(ally)}`; }
    else { result="fumble"; text=`${label(att)} fumbles the shot at ${label(tgt)}`; }
  } else if(c.ok){ const crit=nat===20; result=crit?"crit":"hit"; text=`${label(att)} ${crit?"critically hits":"hits"} ${label(tgt)}`;
    if(w.area){ dmgText=blast(att,tgt,w.dmg,w.area,{w,crit}); } else dmgText=applyDamage(att,tgt,w.dmg,{w,crit}); }
  else { result="miss"; text=`${label(att)} misses ${label(tgt)}`; }
  const sup=applySupp(att,tgt,w.cls,result==="hit"||result==="crit"); if(sup) notes.push(sup);
  spend(att,w); afterFire(att,tgt,w);
  if(w.backblast){ const bb=backblast(att,tgt); if(bb) notes.push(bb); }
  if(att.overwatch&&!opts.keepOverwatch) W.patch(att,{overwatch:false});
  W.log({kind:"attack",actor:label(att),team:att.team,result,text,detail:c.detail+(dmgText?` → ${dmgText}`:""),notes:notes.join(" · ")});
  return {ok:true,result};
}
function spend(att,w){
  if(att.kind==="vehicle"){ const vam={...(att.vammo||{})}; vam[w.key]=Math.max(0,(vam[w.key]??0)-1); const p={vammo:vam,weaponRound:{r:S.turn.round,i:w.key}}; if(VEH[att.vtype].w[w.key]?.once) p.mainShot=S.turn.round; W.patch(att,p); return; }
  const am={...(att.ammo||{})}; am[w.key]=Math.max(0,(am[w.key]??0)-1); const p={ammo:am}; if(w.key==="hat") p.needReload=true; W.patch(att,p);
}
function afterFire(att,tgt,w){ const p={firedRound:S.turn.round}; if(w.loud||VEH[att.vtype]?.loud) p.loudRound=S.turn.round; W.patch(att,p);
  if(tgt?.kind==="vehicle"&&tgt.team!==att.team) W.patch(tgt,{firedOnRound:S.turn.round}); } // under fire: repairs need the DC 17 check
// Open-topped vehicles (truck, LUV, technical, TD) leave their riders exposed to blasts and suppression.
const exposed = o => o.map===S.game.map&&(!o.in||!!VEH[vehOf(o)?.vtype]?.open);
function backblast(att,tgt){ const a=posOf(att); const b=bearing(tgt,a); const behind={x:a.x+Math.sin(b*Math.PI/180)*ZONE,y:a.y-Math.cos(b*Math.PI/180)*ZONE};
  const hit=[...S.units.values()].filter(o=>isSoldier(o)&&o.id!==att.id&&o.status!=="dead"&&onMap(o)&&dist(o,behind)<=ZONE); if(!hit.length) return "";
  const {seen,unseen}=areaSplit(att.team,hit), dmg=o=>applyDamage(att,o,"2d6",{w:{cls:"explosive"}}); unseenLog("Caught in a backblast",unseen.map(o=>[o,dmg(o)]));
  return seen.length?"backblast: "+seen.map(o=>`${label(o)} ${dmg(o)}`).join(", "):""; }
// Area effects name only the victims the acting side can see. The others' share goes to their own side (the GM's for hidden units),
// so a blind blast or sweep can't find them.
function areaSplit(team,victims){ if(!team||!victims.length||typeof visibleUnits!=="function") return {seen:victims,unseen:[]};
  const s=new Set(visibleUnits(team).map(u=>u.id)); return {seen:victims.filter(o=>s.has(o.id)),unseen:victims.filter(o=>!s.has(o.id))}; }
function unseenLog(text,parts){ const by=new Map(); for(const [o,t] of parts){ const k=o.secret?0:o.team; if(!by.has(k)) by.set(k,[]); by.get(k).push(`${label(o)}: ${t}`); }
  for(const [k,d] of by) W.log({kind:"attack",actor:"",...(k?{team:k,priv:true}:{secret:true}),result:"hit",text,detail:d.join(" · "),notes:""}); }
/** Area damage around a point (frag, HE, rockets, strikes). Hard cover halves it, except for indirect fire arcing over the cover. */
function blast(src,center,dice,radius,{w,crit,halveHard=!w?.indirect,skip=null,seer=src?.team}={}){
  const victims=[...S.units.values()].filter(o=>(isSoldier(o)||o.kind==="vehicle"||o.kind==="cache")&&o.status!=="dead"&&(o.in?isSoldier(o)&&o.in!==skip&&exposed(o):o.map===S.game.map)&&dist(posOf(o),center)<=radius);
  const {seen,unseen}=areaSplit(seer,victims), dmg=o=>applyDamage(src,o,dice,{w,crit,halve:halveHard&&o.cover==="hard"&&isSoldier(o)});
  unseenLog(`Caught in a blast at ${gridRef(center.x,center.y)}`,unseen.map(o=>[o,dmg(o)]));
  return seen.length?seen.map(o=>`${label(o)}: ${dmg(o)}`).join(" · "):"no one seen in the blast";
}
/** Apply damage and every state change that follows (downed, killed, bleeding, vehicle states, wrecks, caches). */
function applyDamage(src,tgt,dice,{w={},crit=false,halve=false}={}){
  if(tgt.kind==="marker") return "no effect";
  if(tgt.kind==="cache"&&!(w.cls==="explosive"||w.ignoreArmor)) return "only explosives damage a cache";
  const weak=src&&isSoldier(src)&&arch(src.faction||S.teams[src.team]?.f)==="mil"?1:0;
  const r=rollExpr(dice,crit,weak); let total=r.total; if(halve) total=Math.floor(total/2);
  const {armor,notes}=vehArmorVs(tgt,src||tgt,w); const dmg=Math.max(0,total-armor); const hp=(tgt.hp??0)-dmg;
  const patch={hp:Math.max(0,hp)}; let tail="";
  if(isSoldier(tgt)){
    if(tgt.status!=="dead"&&hp<=-Math.ceil(tgt.maxHp/2)){ Object.assign(patch,{status:"dead",deadRound:S.turn.round,bleeding:false}); tail=", KILLED outright"; W.ledger(tgt.team,"tickets",-1,"death"); }
    else if(hp<=0&&tgt.status==="active"){ const b=tgt.bleedLeft??3; Object.assign(patch,{status:"downed",bleed:b,bleedLeft:b,stabilized:false,bleeding:false,cover:"none",setup:false,overwatch:false}); tail=`, DOWNED (${b}-round bleed-out)`; }
    else if(hp>0&&tgt.status==="active"&&hp<tgt.maxHp*.75&&dmg>tgt.maxHp*.1){ patch.bleeding=true; tail=", bleeding"; }
    W.patch(tgt,patch); if(tgt.status!=="active") benchCrew(tgt);
  } else if(tgt.kind==="vehicle"){
    const before=vstate(tgt); W.patch(tgt,patch); const after=vstate(tgt);
    if(hp<=0&&tgt.status!=="dead") tail=", "+destroyVehicle(tgt); else if(after!==before) tail=`, now ${after}`;
  } else if(tgt.kind==="cache"){ W.patch(tgt,patch); if(hp<=0&&tgt.status!=="dead"){ W.patch(tgt,{status:"dead"}); tail=", CACHE DESTROYED"; cacheDestroyed(tgt); } }
  return `${r.text}${halve?" (halved by hard cover)":""}${weak?" (weaker gear −1)":""}${notes.length?` (${notes.join(", ")})`:""}${armor?` −${armor} armor`:""} = ${dmg}${tail}`;
}
function destroyVehicle(v){
  const V=VEH[v.vtype]; W.patch(v,{status:"dead",hp:0}); const parts=["DESTROYED"];
  const cost=S.game.ticketScale==="sheet"?V.tickets:(v.tvalue||V.tickets); W.ledger(v.team,"tickets",-cost,`${v.name||V.n} destroyed`); parts.push(`−${cost} tickets`);
  if(V.explode) parts.push("explodes: "+blast(null,v,V.explode,20,{w:{cls:"explosive"},skip:v.id,seer:other(v.team)})); // those still aboard aren't caught here: they take it once, as they're thrown clear
  for(const u of [...S.units.values()].filter(o=>o.in===v.id)){
    W.patch(u,{in:null,seat:null,x:v.x+die(16)-8,y:v.y+die(16)-8,map:v.map});
    if(V.crash==="kill"){ W.patch(u,{hp:0,status:"dead",deadRound:S.turn.round}); W.ledger(u.team,"tickets",-1,"death"); parts.push(`${label(u)} killed in the crash`); }
    else if(V.crash||V.explode) parts.push(`${label(u)}: ${applyDamage(null,u,V.crash||V.explode,{w:{cls:"explosive"}})}`); // the sheet hurts riders only of a crash or an explosion
    else parts.push(`${label(u)} gets out`);
  }
  W.patch(v,{seats:{},pax:[]});
  const at=addWreck(v); if(at) parts.push(`respawns round ${at}`);
  return parts.join(", ");
}
// A destroyed pool vehicle holds its slot as a wreck until its respawn timer is up (returnWrecks frees it).
function addWreck(v){ const T=S.teams[v.team]; if(!T||!v.pool) return null; const at=S.turn.round+Math.max(1,Math.ceil((v.respawnMin||5)/(S.game.minutesPerRound||2)));
  W.set("teams",{[v.team]:{...T,wrecks:[...(T.wrecks||[]).filter(w=>w.id!==v.id),{name:v.pool,at,id:v.id}]}}); return at; }
/* ---------- suppression (Squad Wiki archetypes) ---------- */
function applySupp(att,tgt,clsKey,hit,mult=1,radius){
  const c=SUPP[clsKey]||SUPP.rifle; const r=radius??c.r; const hits=[];
  const victims=[...S.units.values()].filter(o=>isSoldier(o)&&o.status==="active"&&exposed(o)&&o.id!==att.id&&(c.all||o.team!==att.team)&&(o.id===tgt.id?(!hit||r>0):(r>0&&dist(posOf(o),tgt)<=r)));
  const seen=new Set(areaSplit(att.team,victims).seen);
  for(const o of victims){ const cur=o.supp||0; const add=Math.min(c.pts*mult,Math.max(0,c.cap-cur)); if(add>0){ W.patch(o,{supp:cur+add}); if(seen.has(o)) hits.push(`${label(o)} +${add}`); } }
  return hits.length?`${c.n} suppression: ${hits.join(", ")}`:"";
}
/** Automatic Rifleman Suppressive Fire: a zone, no to-hit roll; +1 Suppression, +2 on a failed DC 12 GRT save. */
function suppressiveFire(att,pt){
  const w=weaponOf(att,"autorifle"); if(!w||!(w.ammoLeft>0)) return {ok:false,msg:"No automatic rifle ammo left."};
  if(dist(posOf(att),pt)>w.rng*ZONE) return {ok:false,msg:`That zone is beyond the automatic rifle's ${w.rng*ZONE} m.`};
  const vic=[...S.units.values()].filter(o=>isSoldier(o)&&o.status==="active"&&exposed(o)&&o.team!==att.team&&dist(posOf(o),pt)<=15);
  const {seen,unseen}=areaSplit(att.team,vic), sv=o=>{ const save=rollCheck(o,{stat:"GRT",dc:12,scope:"suppression",redo:{k:"supp",n:"Suppression save"}}); const add=save.ok?1:2; W.patch(o,{supp:(o.supp||0)+add}); return `+${add} (save ${save.total})`; };
  const parts=seen.map(o=>`${label(o)} ${sv(o)}`); unseenLog(`Under suppressive fire at ${gridRef(pt.x,pt.y)}`,unseen.map(o=>[o,sv(o)]));
  spend(att,w); afterFire(att,pt,w);
  W.log({kind:"attack",actor:label(att),team:att.team,result:"hit",text:`${label(att)} lays down suppressive fire at ${gridRef(pt.x,pt.y)}`,detail:parts.join(" · ")||"no enemies seen in that zone",notes:"No to-hit roll"});
  return {ok:true};
}
function throwGrenade(att,pt,key){
  const w=WEAPONS[key]; if(!(att.ammo?.[key]>0)) return {ok:false,msg:`No ${w.n} left.`};
  const p=posOf(att); const d=dist(p,pt); if(d>w.rng*ZONE) return {ok:false,msg:`Too far: ${Math.round(d)} m (max ${w.rng*ZONE} m).`};
  let land={x:pt.x,y:pt.y}; let detail="";
  if(w.thrown&&w.dmg){ const c=rollCheck(att,{stat:"MRK",dc:10,redo:false}); detail=c.detail; // the grenade has landed: nothing to reroll
    if(!c.ok){ const a=RNG()*Math.PI*2; land={x:pt.x+Math.cos(a)*ZONE,y:pt.y+Math.sin(a)*ZONE}; detail+=" → scatters 1 zone"; } }
  const am={...att.ammo}; am[key]--; W.patch(att,{ammo:am});
  if(w.smoke){ addSmoke(land,w.smoke,3,att.team); W.log({kind:"system",actor:label(att),team:att.team,result:"narration",text:`${label(att)} pops smoke at ${gridRef(land.x,land.y)}`,detail:"Blocks line of sight for 3 rounds",notes:""}); return {ok:true}; }
  const out=blast(att,land,w.dmg,w.area,{w}); const sup=applySupp(att,{...land,id:"blast"},w.cls,false);
  afterFire(att,land,w);
  W.log({kind:"attack",actor:label(att),team:att.team,result:"hit",text:`${label(att)} throws a ${w.n.toLowerCase()} at ${gridRef(land.x,land.y)}`,detail:`${detail} → ${out}`,notes:sup});
  return {ok:true};
}
function addSmoke(pt,r,rounds,team){ W.add({id:rid(),kind:"marker",mtype:"smoke",team:0,map:S.game.map,x:Math.round(pt.x),y:Math.round(pt.y),r,until:S.turn.round+rounds}); refreshSmokes(); }
function refreshSmokes(){ SMOKES=[...S.units.values()].filter(u=>u.kind==="marker"&&u.mtype==="smoke"&&u.map===S.game.map).map(u=>({x:u.x,y:u.y,r:u.r||15})); }
/* ---------- medical (Weapons & Gear: Bandage, Medkit; Roles: Revive) ---------- */
function bandage(actor,tgt){
  if(!isSoldier(tgt)) return {ok:false,msg:"Only soldiers can be bandaged."};
  if(tgt.id!==actor.id&&dist(posOf(actor),posOf(tgt))>ZONE) return {ok:false,msg:`Get within 1 zone (10 m) of ${label(tgt)} first.`};
  if(!(actor.ammo?.bandage>0)) return {ok:false,msg:`${label(actor)} is out of bandages. An ammo bag, crate or truck restocks them.`};
  if(tgt.status!=="downed"&&!tgt.bleeding&&tgt.hp>=tgt.maxHp) return {ok:false,msg:`${label(tgt)} doesn't need a bandage.`};
  const am={...actor.ammo}; am.bandage--; W.patch(actor,{ammo:am});
  let ok=true, detail="Medic: automatic";
  if(actor.role!=="medic"){ const supp=isSuppressed(actor); const c=rollCheck(actor,{stat:"CRF",dc:supp?20:15,scope:"medical",redo:{k:"bandage",t:tgt.id,n:`Bandage ${label(tgt)}`}}); ok=c.ok; detail=c.detail+(supp?" (DC 20 while suppressed)":""); }
  if(!ok){ W.log({kind:"check",actor:label(actor),team:actor.team,result:"fail",text:`${label(actor)} fumbles the bandage on ${label(tgt)}`,detail,notes:""}); return {ok:true}; }
  bandaged(actor,tgt,detail,`${am.bandage} bandages left`); return {ok:true};
}
function bandaged(actor,tgt,detail,notes){
  const h=rollExpr("1d4"); const p={bleeding:false};
  if(tgt.status==="downed"){ p.stabilized=true; } else p.hp=Math.min(tgt.maxHp,tgt.hp+h.total);
  W.patch(tgt,p);
  W.log({kind:"check",actor:label(actor),team:actor.team,result:"success",text:tgt.status==="downed"?`${label(actor)} stabilizes ${label(tgt)}: bleed-out clock stopped`:`${label(actor)} bandages ${label(tgt)}`,detail:tgt.status==="downed"?detail:`${detail} · heals ${h.text}`,notes});
}
/** What a successful Versatile reroll does: the effect the failed check would have had. Returns a note for the log. */
function versatileRedo(u,R,crit){
  const t=R.t&&S.units.get(R.t);
  if(R.k==="bandage") return t&&isSoldier(t)&&t.status!=="dead"&&(t.status==="downed"||t.bleeding||t.hp<t.maxHp)?(bandaged(u,t,"Versatile reroll",""),"bandage applied"):"nothing left to bandage";
  if(R.k==="supp"){ if(u.supp>0) W.patch(u,{supp:u.supp-1}); return "saves: −1 Suppression"; }
  if(R.k==="fortify"){ if(t&&t.status==="active"&&!t.in){ W.patch(t,{cover:"hard"}); return `${label(t)} in hard cover`; } return "the position is gone"; }
  if(R.k==="repair"){ const v=t; if(!v||v.status==="dead") return "the vehicle is gone"; const was=v.hp, hp=Math.min(v.maxHp,was+(R.amt||1)); W.patch(v,{hp}); return `${label(v)} +${hp-was} HP`; }
  if(R.k==="attack"){ const a=S.units.get(R.a), w=a&&weaponOf(a,R.w); if(!t||t.status==="dead"||!w) return "the target is gone";
    return `hits ${label(t)} → ${w.area?blast(a,t,w.dmg,w.area,{w,crit}):applyDamage(a,t,w.dmg,{w,crit})}`; }
  return "";
}
function revive(actor,tgt){
  if(actor.role!=="medic") return {ok:false,msg:"Revive is a Medic ability."};
  if(tgt.status!=="downed") return {ok:false,msg:`${label(tgt)} isn't downed.`};
  if(dist(posOf(actor),posOf(tgt))>ZONE) return {ok:false,msg:"Get within 1 zone (10 m) first."};
  W.patch(tgt,{hp:1,status:"active",bleed:null,stabilized:false,bleeding:false});
  W.log({kind:"check",actor:label(actor),team:actor.team,result:"success",text:`${label(actor)} revives ${label(tgt)} at 1 HP`,detail:"Revive takes a full action",notes:`${tgt.bleedLeft??3} bleed-out round(s) left if downed again (the clock doesn't reset)`});
  return {ok:true};
}
function medkit(actor,tgt){
  if(actor.role!=="medic") return {ok:false,msg:"Only medics use the medkit."};
  if(!(actor.ammo?.medkit>0)) return {ok:false,msg:"Medkit uses are spent."};
  if(tgt.id!==actor.id&&dist(posOf(actor),posOf(tgt))>ZONE) return {ok:false,msg:"Get within 10 m first."};
  if(tgt.status!=="active") return {ok:false,msg:`${label(tgt)} must be revived first.`};
  if(tgt.bleeding) return {ok:false,msg:`Bandage ${label(tgt)} before using the medkit.`};
  if(tgt.medkitScene===S.game.scene) return {ok:false,msg:`${label(tgt)} already had a medkit this scene.`};
  const h=rollExpr("2d6"); const hp=Math.min(tgt.maxHp,tgt.hp+h.total); const am={...actor.ammo}; am.medkit--;
  W.patch(actor,{ammo:am}); W.patch(tgt,{hp,medkitScene:S.game.scene});
  W.log({kind:"check",actor:label(actor),team:actor.team,result:"success",text:`${label(actor)} treats ${label(tgt)} with the medkit: ${hp}/${tgt.maxHp} HP`,detail:`heals ${h.text}`,notes:`${am.medkit} medkit uses left`});
  return {ok:true};
}
// Downed or dead crew leave their crew seat (they stay aboard as a casualty), so the vehicle needs a new driver or gunner.
function benchCrew(u){ const v=vehOf(u); if(!v||!u.seat||u.seat==="pax") return; const seats={...(v.seats||{})}; for(const k in seats) if(seats[k]===u.id) seats[k]=null;
  W.patch(v,{seats,pax:[...(v.pax||[]).filter(x=>x!==u.id),u.id]}); W.patch(u,{seat:"pax"}); gunLost(v); }
const crewIn = (v,k) => { const s=S.units.get(v?.seats?.[k]); return s&&alive(s)?s:null; };
const evading = v => { const t=v.evasiveUntil; return !!t&&S.turn.round*10+S.turn.phase<=t; };
function killSoldier(u,why){ if(u.status==="dead") return; W.patch(u,{status:"dead",deadRound:S.turn.round,bleed:0,bleedLeft:0,bleeding:false,in:null,seat:null}); W.ledger(u.team,"tickets",-1,why||"death"); }
