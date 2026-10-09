/* ============================== ORDERS: every player, GM and AI action, validated; the Cleanup step ==============================
 * The host runs ORD.apply(order, ctx). Screens that aren't the host use ORD.can / ORD.actionsFor for prechecks only.
 */
const LAYERS = {};
function syncLayer(){ S.layer=(LAYERS[S.game.map]||[]).find(l=>l.id===S.obj?.layer)||null; return S.layer; }
/** Why `role` can't join squad `sq` fireteam `ft` of `team` (null when it can). */
function roleBlock(team,sq,ft,role,exceptId){
  const F=FIRETEAMS[ft], R=ROLES[role]; if(!F) return "Pick a fireteam"; if(!R) return "Pick a kit";
  const m=[...S.units.values()].filter(u=>isSoldier(u)&&u.team===team&&u.sq===sq&&u.id!==exceptId);
  if(m.length>=SQUAD_MAX) return `Squad is full (${SQUAD_MAX})`;
  if(m.filter(u=>u.ft===ft).length>=F.size) return `${F.name} is full`;
  if(!F.roles.includes(role)&&!(arch(S.teams[team]?.f)==="pla"&&(ft==="B"||ft==="C")&&!["sl","crew","pilot"].includes(role))) return `Not a ${F.name} kit`;
  const lim=(PER_SQUAD[role]||99)+(role==="hat"&&hasChar(team,"HAT+")?1:0); if(m.filter(u=>u.role===role).length>=lim) return `Limit ${lim} per squad`;
  if(R.kit==="fs"&&m.filter(u=>ROLES[u.role]?.kit==="fs").length>=3) return "Fire Support limit (3) reached";
  if(teamSoldiers(team).filter(u=>u.id!==exceptId).length>=TEAM_MAX) return `Team is at ${TEAM_MAX}`;
  return null;
}
function canCommand(ctx,u){
  if(!u||!ctx) return false; if(ctx.admin) return true; const T=S.teams[u.team]; if(!u.team||!T) return false;
  if(ctx.ai) return u.team===ctx.team&&!u.owner&&T.ctl==="ai";
  if(!ctx.uid||u.team!==ctx.team) return false;
  if(u.kind==="vehicle"){ const own=["driver","gunner","commander"].map(k=>crewIn(u,k)).filter(s=>s&&s.kind==="pc"&&s.owner).map(s=>s.owner); if(own.length) return own.includes(ctx.uid); }
  return (u.kind==="pc"&&u.owner===ctx.uid)||(!u.owner&&T.ctl==="players");
}
function canActNow(u){ return !!S.game.freeMove||(phaseKind()==="act"&&phaseTeam()===u?.team); }

const ORD = (()=>{
  const NO=msg=>({ok:false,msg}), OK=(msg="")=>({ok:true,msg});
  const RALLY_OVERRUN=50;      // add: enemies this close overrun a rally (same radius as habBlocked)
  const RALLY_RANGE=20, RALLY_OFFSET=12, TRUCK_R=20, ENLIST_JITTER=15, DEPLOY_JITTER=20, RING=18;
  const RECON_R=300, STRIKE_R=20, STRIKE_SUPP_R=40, STRIKE_DICE="3d6"; // add: support numbers (the sheet gives none); a barrage hits like the Artillery vehicle's 3d6 over 20 m
  const AIR_ASSET=/F\/A|Hornet|Apache|Cobra|helicopter|Su-|J-|jet|gun run|rocket strike|Typhoon|Harrier|A-10/i, RECON_ASSET=/recon|uav|drone/i;
  const SOLDIER_W=["rifle","sidearm","autorifle","gpmg","dmr","glhe","lat","hat"], THROWN=["frag","smoke","glsmoke"];
  const OVER_OK=["join","roll","check"];
  const SEATS="driver|gunner|commander|pax";
  const units=()=>[...S.units.values()];
  const meta=()=>curMapMeta(S.game.map);
  const inMap=p=>{ const m=meta(); return {x:Math.round(clamp(p.x,0,m.w)),y:Math.round(clamp(p.y,0,m.h))}; };
  const center=()=>{ const m=meta(); return {x:m.w/2,y:m.h/2}; };
  const jit=(p,r)=>inMap({x:p.x+(RNG()*2-1)*r,y:p.y+(RNG()*2-1)*r});
  const first=(...a)=>a.find(Boolean)||null;
  const KIND_MSG={soldier:"Only soldiers can do that.",vehicle:"Only vehicles can do that.",unit:"Pick a soldier or a vehicle.",pc:"Only player characters can do that."};
  const kindOk=(k,u)=>k==="soldier"?isSoldier(u):k==="vehicle"?u.kind==="vehicle":k==="unit"?isSoldier(u)||u.kind==="vehicle":k==="pc"?u.kind==="pc":true;
  const active=u=>u.status==="active"||!u.status?null:`${label(u)} is ${u.status}.`;
  const onFoot=u=>u.in?`${label(u)} is aboard ${label(vehOf(u))}. Disembark first.`:null;
  const vOK=v=>v.status==="dead"?`${label(v)} is destroyed.`:null;
  const gunner=v=>crewIn(v,"gunner")||v.autoCrew?null:`${label(v)} needs a gunner.`;
  const closed=u=>{ const v=vehOf(u); return v&&(VEH[v.vtype].armored||VEH[v.vtype].air)?`Passengers can't fire from a closed ${VEH[v.vtype].n}. Disembark first.`:null; };
  const freeSeat=u=>{ const v=vehOf(u); if(v) unseat(u,v); };
  const operator=v=>crewIn(v,"gunner")||crewIn(v,"driver"); // the seated soldier a vehicle's action uses
  const humanOn=t=>units().some(x=>x.kind==="pc"&&x.owner&&x.team===t&&x.status==="active"&&x.map===S.game.map);
  const teamOf=t=>t?S.teams[t]:null;
  const assetsOf=team=>{ const ca=unitData(team)?.ca; return ca&&ca.length?ca:["Artillery barrage","Recon drone"]; };
  const AIR_CP=2;              // add: air assets cost 2 CP (US perk: 1 less). At 1 the perk made US air free and unlimited
  const assetCost=(a,team)=>AIR_ASSET.test(a)?AIR_CP-(arch(S.teams[team]?.f)==="us"?1:0):1;
  function statsOf(o){ if(!o||typeof o!=="object") return null; const st={}; for(const [k] of STATS){ const v=+o[k]; if(!Number.isInteger(v)) return null; st[k]=v; }
    return Object.values(st).sort((a,b)=>b-a).join()===ARRAY.join()?st:null; }
  function sqWhy(team,sq,exceptId){ if(!(Number.isInteger(sq)&&sq>=1)) return "Pick a squad.";
    const max=Math.max(0,...units().filter(x=>isSoldier(x)&&x.team===team&&x.id!==exceptId).map(x=>x.sq||0));
    return sq>max+1?`Squad ${sq} doesn't exist yet. Pick squad 1–${max+1}.`:null; }
  const UNSEEN="Your team can't see that target.";
  function canSee(ctx,u,t){ if(ctx.admin||!S.game.fog||!t.team||t.team===u.team) return true; const s=spottedBy(u.team); return s.has(t.id)||!!(t.in&&s.has(t.in)); }
  function setObj(O){ const p={}; for(const k in S.obj) p[k]=null; W.set("obj",Object.assign(p,O)); }
  function defaultUnit(f){ const d=S.unitsData; if(!d) return null; const ks=Object.keys(d).filter(k=>fac(d[k].f)===f); return ks.find(k=>/air\s*assault/i.test(d[k].t||k))||ks[0]||null; }
  function tgtWhy(u,t,ctx){
    if(!t||t.id===u.id) return "Pick a different target.";
    if(!(isSoldier(t)||t.kind==="vehicle"||t.kind==="cache")) return "That can't be attacked.";
    if(t.team&&t.team===u.team) return `${label(t)} is on your team.`;
    if(!canSee(ctx,u,t)) return UNSEEN; // before anything that would describe a hidden target
    if(t.map!==S.game.map) return "That target isn't on this map.";
    if(t.status==="dead") return `${label(t)} is already ${isSoldier(t)?"dead":"destroyed"}.`;
    const tv=vehOf(t); if(tv&&(VEH[tv.vtype].armored||VEH[tv.vtype].air)) return `${label(t)} is inside ${label(tv)}. Target the vehicle.`;
    return null;
  }

  /* ---------- params schema: "n" number, "i" integer, "b" bool, "id" unit id, "sN" text ≤N, "e:a|b" enum, "team" 1|2, "team0" 0|1|2, "w" weapon, "o" object; "?" = optional ---------- */
  function parse(spec,raw,ctx){
    const p={}; raw=raw&&typeof raw==="object"&&!Array.isArray(raw)?raw:{};
    for(const k in spec){ const t0=spec[k], opt=t0.endsWith("?"), t=opt?t0.slice(0,-1):t0; let v=raw[k];
      if(v==null||v===""){ if(opt) continue; return {err:`Missing ${k}.`}; }
      if(t==="n"||t==="i"){ v=typeof v==="boolean"||typeof v==="object"?NaN:Number(v); if(!Number.isFinite(v)) return {err:`${k} must be a number.`}; if(t==="i") v=Math.round(v); }
      else if(t==="b") v=v===true||v==="true"||v===1;
      else if(t==="id"){ const u=typeof v==="string"&&S.units.get(v); if(!u||(u.secret&&!ctx.admin&&u.team!==ctx.team)) return {err:"That unit isn't there any more."}; }
      else if(t==="team"||t==="team0"){ v=+v; if(!(v===1||v===2||(t==="team0"&&v===0))) return {err:"Pick team 1 or 2."}; }
      else if(t==="w"){ if(!((typeof v==="string"&&v.length<=16)||(typeof v==="number"&&Number.isInteger(v)))) return {err:"Pick a weapon."}; }
      else if(t==="o"){ if(typeof v!=="object"||Array.isArray(v)) return {err:`${k} must be an object.`}; v=clone(v); }
      else if(t.startsWith("e:")){ const ok=t.slice(2).split("|"); v=String(v); if(!ok.includes(v)) return {err:`Unknown ${k}: ${v.slice(0,24)}.`}; }
      else if(t[0]==="s"){ if(typeof v!=="string"&&typeof v!=="number") return {err:`${k} must be text.`}; v=String(v).trim().slice(0,+t.slice(1)); if(!v&&!opt) return {err:`Missing ${k}.`}; }
      p[k]=v; }
    if(p.x!=null&&p.y!=null){ const m=meta(); p.x=clamp(p.x,0,m.w); p.y=clamp(p.y,0,m.h); } else { delete p.x; delete p.y; }
    return {p};
  }

  /* ---------- order types ---------- */
  const TYPES={};
  const def=(type,o)=>{ TYPES[type]={type,actor:null,phase:"any",cost:null,admin:type.startsWith("gm."),label:type,tgt:"none",ps:{},...o}; };
  const costOf=(T,p,u)=>typeof T.cost==="function"?T.cost(p||{},u):T.cost;
  const toggle=key=>(p,u)=>(p.on??!u?.[key])?"action":"free";

  /* turn and roster */
  function advWhy(ctx){
    if(S.game.over) return "The game is over.";
    if(ctx.admin||ctx.host) return null;
    const pt=phaseTeam(), ctl=n=>S.teams[n]?.ctl, rt=ctx.uid?S.roster[ctx.uid]?.team||0:0;
    if(!pt){ if(ctx.ai) return [1,2].some(n=>ctl(n)==="players")?"The players advance this phase.":null; return rt&&ctl(rt)==="players"?null:"Join a team to advance the turn."; }
    if(ctl(pt)==="ai") return (ctx.ai?ctx.team===pt:rt===pt&&humanOn(pt))?null:"The AI is playing this phase."; // a player's soldier on the AI's side gets the phase too
    if(ctl(pt)==="gm") return "The GM is playing this phase.";
    return !ctx.ai&&rt===pt?null:`Only ${teamTag(pt)} can end this phase.`;
  }
  def("phase",{label:"Next phase",ps:{from:"s16"},pre:(u,ctx,p)=>p.from!=null&&p.from!==roundPhase()?"Already advanced.":advWhy(ctx),run:()=>{
    const r=S.turn.round, ph=S.turn.phase;
    if(ph>=5){ const lines=cleanup(); W.set("turn",{round:r+1,phase:0,phaseStart:Date.now()});
      // what happened to one side's units goes to that side only (GM-only for hidden units), so Cleanup can't reveal them
      for(const [team,secret] of [[1,false],[2,false],[0,true]]){ const own=lines.priv.filter(x=>secret?x.secret:!x.secret&&x.team===team); if(!own.length) continue;
        W.log({kind:"system",actor:"Cleanup",...(team?{team,tt:team}:{}),...(secret?{secret:true}:{}),result:"narration",text:secret?"Hidden units":teamTag(team),detail:own.map(x=>x.text).join(" · "),notes:`Round ${r} Cleanup`}); }
      W.log({kind:"system",actor:"Cleanup",result:"narration",text:`Round ${r+1} begins`,detail:lines.pub.join(" · ")||`Suppression decays by ${S.game.suppDecay}.`,notes:""}); }
    else { W.set("turn",{phase:ph+1,phaseStart:Date.now()}); const P=PHASES[ph+1], pt=phaseTeamAt(ph+1);
      W.log({kind:"system",actor:"Turn",result:"narration",text:`${pt?teamTag(pt)+" ":""}${P[0]}`,detail:P[1],notes:`Round ${r}`}); }
    return OK(); }});
  // Sides lock once the battle is under way (and while you have a soldier on the other side): a switch would hand over the enemy's view and NPCs.
  function sideWhy(ctx,team){ if(ctx.admin) return null;
    const pc=units().find(x=>x.kind==="pc"&&x.owner===ctx.uid&&x.team&&x.team!==team); if(pc) return `Your soldier ${label(pc)} is on ${teamTag(pc.team)}. Ask the GM to move you.`;
    if(S.game.over) return null; // only the battle lock lifts once it's over
    const cur=+S.roster[ctx.uid]?.team||0; return cur&&cur!==team&&(S.turn.round>1||S.turn.phase>0)?`You're on ${teamTag(cur)}. Sides lock once the battle starts; ask the GM to move you.`:null; }
  def("join",{label:"Join team",ps:{team:"team"},pre:(u,ctx,p)=>!ctx.uid?"Sign in to join a team.":p.team&&S.teams[p.team].ctl!=="players"&&!ctx.admin?`${teamTag(p.team)} is run by the ${S.teams[p.team].ctl==="ai"?"AI":"GM"}.`:sideWhy(ctx,p.team),run:(u,p,ctx)=>{
    const pc=units().find(x=>x.kind==="pc"&&x.owner===ctx.uid&&x.team===p.team);
    W.set("roster",{[ctx.uid]:{team:p.team,pc:pc?.id||null,ts:Date.now()}});
    W.log({kind:"system",actor:"Roster",result:"narration",text:`A player joins ${teamTag(p.team)}`,detail:"",notes:""}); return OK(`You're on ${teamTag(p.team)}.`); }});
  def("enlist",{label:"Enlist",ps:{name:"s32",team:"team",sq:"i",ft:"e:"+Object.keys(FIRETEAMS).join("|"),role:"e:"+Object.keys(ROLES).join("|"),stats:"o"},tgt:"form",
    pre:(u,ctx,p)=>!ctx.uid?"Sign in to enlist.":units().some(x=>x.kind==="pc"&&x.owner===ctx.uid)?"You already have a soldier. Edit it instead.":p.team&&S.teams[p.team].ctl!=="players"&&!ctx.admin?`${teamTag(p.team)} isn't open to players.`:sideWhy(ctx,p.team),
    run:(u,p,ctx)=>{
      const st=statsOf(p.stats); if(!st) return NO("Use each value from the array once: 14, 13, 12, 10, 9, 8.");
      const sw=sqWhy(p.team,p.sq,null); if(sw) return NO(sw);
      const rb=roleBlock(p.team,p.sq,p.ft,p.role,null); if(rb) return NO(`${rb}. Pick another kit or fireteam.`);
      const pts=spawnPoints(p.team,p.sq), mt=x=>S.units.get(x.id)?.mtype, sp=pts.find(x=>mt(x)==="rally")||pts.find(x=>mt(x)==="hab");
      const at=jit(sp||baseOf(p.team)||center(),ENLIST_JITTER); // a squad rally or a HAB puts new soldiers near the fight
      const pc=freshSoldier({id:rid(),kind:"pc",owner:ctx.uid,name:p.name,role:p.role,team:p.team,sq:p.sq,ft:p.ft,faction:fac(S.teams[p.team].f),stats:st,map:S.game.map,x:at.x,y:at.y,used:{}});
      W.add(pc); W.set("roster",{[ctx.uid]:{team:p.team,pc:pc.id,ts:Date.now()}});
      W.log({kind:"system",actor:p.name,team:p.team,result:"narration",text:`${p.name} (${ROLES[p.role].name}) joins Squad ${p.sq} ${FIRETEAMS[p.ft].name}, ${teamTag(p.team)}`,detail:"",notes:""});
      return {ok:true,msg:"",id:pc.id}; }});
  const kitOpen=u=>{ if(u.status==="dead"||S.turn.round===1) return true; const m=baseOf(u.team); return !!m&&!u.in&&dist(u,m)<=m.r; };
  def("editpc",{label:"Edit soldier",actor:"pc",tgt:"form",anyStatus:true,ps:{name:"s32?",role:"e:"+Object.keys(ROLES).join("|")+"?",sq:"i?",ft:"e:"+Object.keys(FIRETEAMS).join("|")+"?",stats:"o?"},run:(u,p)=>{
    const patch={}; if(p.name&&p.name!==u.name) patch.name=p.name;
    const kit=["role","sq","ft"].some(k=>p[k]!=null&&p[k]!==u[k])||(p.stats&&JSON.stringify(statsOf(p.stats))!==JSON.stringify(u.stats));
    if(kit){
      if(!kitOpen(u)) return NO("Kit, squad and stats change only while dead, inside your main base, or in round 1.");
      if(u.in) return NO("Disembark before changing kit.");
      if(p.stats){ const st=statsOf(p.stats); if(!st) return NO("Use each value from the array once: 14, 13, 12, 10, 9, 8."); patch.stats=st; }
      const role=p.role??u.role, sq=p.sq??u.sq, ft=p.ft??u.ft;
      if(role!==u.role||sq!==u.sq||ft!==u.ft){ const sw=sqWhy(u.team,sq,u.id); if(sw) return NO(sw); const rb=roleBlock(u.team,sq,ft,role,u.id); if(rb) return NO(`${rb}. Pick another kit or fireteam.`); Object.assign(patch,{role,sq,ft}); }
    }
    if(!Object.keys(patch).length) return NO("Nothing to change.");
    const oldMax=u.maxHp, roleChanged=patch.role&&patch.role!==u.role; W.patch(u,patch);
    if(patch.stats){ const mx=maxHpFor(u); W.patch(u,{maxHp:mx,hp:u.status==="dead"?u.hp:u.hp>=oldMax?mx:Math.min(u.hp,mx)}); }
    if(roleChanged){ restock(u); W.patch(u,{setup:false,overwatch:false}); }
    W.log({kind:"system",actor:label(u),team:u.team,result:"narration",text:`${label(u)} updates their soldier`,detail:[patch.name&&"callsign",patch.role&&ROLES[patch.role].name,patch.sq&&`Squad ${patch.sq} ${FIRETEAMS[patch.ft].name}`,patch.stats&&"stats"].filter(Boolean).join(" · "),notes:""});
    return OK(); }});
  def("roll",{label:"Roll dice",actor:"opt",ps:{expr:"s20",label:"s80?"},run:(u,p)=>{
    const e=p.expr.toLowerCase().replace(/\s/g,""); const m=e.match(/^(\d{0,2})d(\d{1,3})([+-]\d{1,3})?$/);
    if(!m||(m[1]!==""&&+m[1]<1)||+m[2]<2) return NO("Use dice like d20, 2d6 or 3d8+2.");
    const r=rollExpr(e); W.log({kind:"roll",actor:u?label(u):"Dice tray",team:u?.team,result:"",text:`${p.label||"Rolls"} ${e}: ${r.total}`,detail:r.text,notes:""});
    return OK(`${e}: ${r.total}`); }});
  def("check",{label:"Skill check",actor:"soldier",tgt:"form",anyStatus:true,ps:{stat:"e:"+STATS.map(s=>s[0]).join("|"),dc:"i",adv:"b?",dis:"b?",label:"s80?"},
    pre:u=>u.status==="dead"?`${label(u)} is dead.`:null,
    run:(u,p)=>{ if(p.dc<1||p.dc>40) return NO("The DC must be 1–40."); const c=skillCheck(u,p.stat,p.dc,{adv:p.adv,dis:p.dis,label:p.label||undefined}); return OK(c.ok?"Success.":"Failure."); }});
  // A rerolled attack is the same shot taken again: in the shooter's Action phase, at a target it could still attack.
  function redoWhy(u,ctx){ const R=u.lastFail?.redo; if(R?.k!=="attack") return null; if(!canActNow(u)) return "Reroll an attack during your Action phase.";
    const a=S.units.get(R.a), t=S.units.get(R.t), w=a&&weaponOf(a,R.w); if(!a||!w||(a.id!==u.id&&crewIn(a,"gunner")?.id!==u.id)||(a.kind==="vehicle"&&a.status==="dead")) return "That weapon isn't in your hands any more.";
    if(a.id===u.id){ const c=closed(u); if(c) return c; } if(!t) return "The target is gone."; const tw=tgtWhy(a,t,ctx); if(tw) return tw;
    return dist(shooterFor(a).pos,t)>w.rng*ZONE*2?`${label(t)} is out of range now.`:null; }
  def("reroll",{label:"Versatile reroll",actor:"pc",role:["rifle"],
    pre:(u,ctx)=>first(active(u),u.used?.versatile?"Versatile is spent for this scene.":null,!(u.lastFail&&u.lastFail.round===S.turn.round)?"No failed check to reroll this round.":null,redoWhy(u,ctx)),
    run:u=>{ const lf=u.lastFail, R=lf.redo; W.patch(u,{used:{...(u.used||{}),versatile:true},lastFail:null});
      const c=rollCheck(u,{stat:lf.stat,dc:lf.dc,adv:lf.adv,dis:lf.dis,scope:lf.scope||undefined,extra:lf.extra||0,label:lf.label||undefined,redo:false});
      const what=R?.n||lf.label||STATS.find(s=>s[0]===lf.stat)[1]+" check", out=c.ok&&R?versatileRedo(u,R,c.r.value===20):"";
      W.log({kind:"check",actor:label(u),team:u.team,result:c.ok?"success":"fail",text:`Versatile reroll: ${what}: ${c.ok?"success":"failure"}`,detail:c.detail+(out?` → ${out}`:""),notes:c.notes.join(" · ")});
      return OK(c.ok?"Success.":"Failure."); }});
  // Players may hand their team's NPCs (never a PC) to the AI for one phase; each NPC order is checked with the player's own ctx.
  def("auto",{label:"Auto-play NPCs",pre:(u,ctx)=>{ const t=ctx.team, k=phaseKind();
      if(!t) return "Join a team first."; if(S.teams[t]?.ctl!=="players") return `${teamTag(t)} is run by the ${S.teams[t]?.ctl==="ai"?"AI":"GM"}.`;
      if(!(k==="move"||k==="act")||(!S.game.freeMove&&phaseTeam()!==t)) return "Auto-play runs in your team's Movement or Action phase.";
      if(typeof AI==="undefined") return "The AI isn't loaded."; return null; },
    run:(u,p,ctx)=>{ const c={...ctx,ai:false}; const st=AI.run(ctx.team,o=>apply(o,c));
      return OK(st.ok?`Your NPCs carried out ${st.ok} order${st.ok>1?"s":""}.`:"Your NPCs had nothing to do."); }});
  function deployWhy(ctx,team){
    if(ctx.admin) return null; team=team||ctx.team; const T=teamOf(team); if(!T) return "Join a team first.";
    if(ctx.ai?!(ctx.team===team&&T.ctl==="ai"):!(ctx.uid&&ctx.team===team&&T.ctl==="players")) return "You can only deploy your own team's vehicles.";
    const pt=phaseTeam(); return !S.game.freeMove&&pt&&pt!==team?"Deploy in the Orders phase or during your team's phases.":null;
  }
  def("deploy",{label:"Deploy vehicle",ps:{team:"team",name:"s80",x:"n?",y:"n?"},pre:(u,ctx,p)=>deployWhy(ctx,p.team),run:(u,p,ctx)=>{
    const fwd=units().filter(x=>x.kind==="marker"&&(x.mtype==="fob"||x.mtype==="hab")&&x.front&&x.team===p.team&&x.map===S.game.map), fob=fwd.find(x=>x.mtype==="fob")||fwd[0]; // a front start moves the vehicle park up with the soldiers (its HAB if the FOB is gone)
    const xy=ctx.admin&&p.x!=null, base=fob||baseOf(p.team); const at=xy?inMap(p):jit(base||center(),DEPLOY_JITTER);
    const r=deployVehicle(p.team,p.name,at); if(!r.ok) return r;
    if(S.teams[p.team].ctl!=="players") W.patch(r.v,{autoCrew:true});
    W.log({kind:"system",actor:teamTag(p.team),team:p.team,result:"narration",text:`${teamTag(p.team)} deploys ${p.name}`,detail:xy?gridRef(at.x,at.y):fob?`at ${label(fob)}`:base?.free?"in the deployment zone":"at the main base",notes:""});
    return {ok:true,msg:"",id:r.v.id}; }});

  /* movement and posture */
  def("move",{label:"Move",actor:"unit",phase:"move",cost:"free",ps:{x:"n",y:"n"},tgt:"point",
    pre:u=>first(isSoldier(u)?active(u):vOK(u),onFoot(u),u.kind==="vehicle"&&!crewIn(u,"driver")&&!u.autoCrew?`${label(u)} needs a driver.`:null,!S.game.freeMove&&moveBudgetLeft(u)<=1?`${label(u)} has no movement left this phase.`:null),
    run:(u,p,ctx)=>{ const shown=()=>new Set(visibleUnits(u.team).filter(x=>x.team&&x.team!==u.team).map(x=>x.id)); // what the mover's side is shown: never GM-hidden units
      const seen=S.game.fog&&!ctx.ai?shown():null; const r=moveUnit(u,{x:p.x,y:p.y},{ai:!!ctx.ai}); if(!r.ok) return r; const ex=r.extra||[];
      if(seen&&[...shown()].some(id=>!seen.has(id))) ex.push("spotted");
      if(ex.length&&u.mv) W.patch(u,{mv:{...u.mv,from:null}}); // drawing fire, hitting a mine or spotting something new can't be undone
      return {ok:true,msg:[(r.msg||"").trim(),ex.includes("mine")&&"Hit an AT mine!",ex.includes("overwatch")&&"Drew overwatch fire!"].filter(Boolean).join(" "),extra:ex}; }});
  def("undoMove",{label:"Undo move",actor:"unit",phase:"move",cost:"free",
    pre:u=>u.mv&&u.mv.r===S.turn.round&&u.mv.p===S.turn.phase&&u.mv.from?null:"Nothing to undo for this unit this phase.",run:u=>undoMove(u)});
  def("cover",{label:"Cover",actor:"soldier",phase:"own",cost:"free",ps:{level:"e:none|light|hard"},pre:u=>first(active(u),onFoot(u)),
    run:(u,p)=>(u.cover||"none")===p.level?NO(`${label(u)} is already ${p.level==="none"?"out of cover":"in "+p.level+" cover"}.`):(W.patch(u,{cover:p.level}),OK())});
  def("embark",{label:"Board",actor:"soldier",phase:"move",cost:"free",ps:{vehicle:"id",seat:"e:"+SEATS},tgt:"seat",pre:u=>active(u),run:(u,p)=>{
    const v=S.units.get(p.vehicle); if(v.kind!=="vehicle"||v.team!==u.team) return NO("Pick one of your team's vehicles.");
    if(u.in&&u.in!==v.id) return NO(onFoot(u)); if(u.in===v.id&&u.seat===p.seat) return NO("Already in that seat.");
    return embark(u,v,p.seat); }});
  def("seat",{label:"Change seat",actor:"soldier",phase:"own",cost:"free",ps:{seat:"e:"+SEATS},tgt:"seat",pre:u=>first(!u.in?`${label(u)} isn't aboard anything.`:null,active(u)),
    run:(u,p)=>u.seat===p.seat?NO("Already in that seat."):changeSeat(u,vehOf(u),p.seat)});
  def("disembark",{label:"Disembark",actor:"soldier",phase:"move",cost:"free",ps:{x:"n?",y:"n?"},pre:u=>first(!u.in?`${label(u)} isn't aboard anything.`:null,active(u)),run:(u,p)=>{
    const v=vehOf(u); const air=v&&VEH[v.vtype].air; const r=disembark(u,p.x!=null?{x:p.x,y:p.y}:null); if(!r.ok) return r;
    W.log({kind:"system",actor:label(u),team:u.team,result:"narration",text:`${label(u)} ${air?"drops from":"leaves"} ${label(v)}`,detail:"",notes:air?"Rapid Insertion":""}); return OK(); }});
  def("bail",{label:"Bail out",actor:"vehicle",cost:"free",pre:(v,ctx)=>first(vOK(v),!units().some(x=>x.in===v.id)?"No one is aboard.":null,vstate(v)!=="CRITICAL"&&!ctx.admin?"Bail-out is ordered when the vehicle is CRITICAL.":null),
    run:v=>bailOut(v,S.units.get(v.seats?.commander)||null)});
  def("drag",{label:"Drag",actor:"soldier",phase:"act",cost:"action",ps:{target:"id"},tgt:"unit",pre:u=>first(active(u),onFoot(u)),run:(u,p)=>{
    const t=S.units.get(p.target); if(!isSoldier(t)||t.team!==u.team||t.status!=="downed") return NO("Pick a downed teammate."); if(t.in) return NO(`${label(t)} is aboard a vehicle.`);
    if(dist(u,t)>ZONE) return NO(`Get within 1 zone (10 m) of ${label(t)} first.`);
    const at=inMap({x:u.x+3,y:u.y+3}); W.patch(t,{x:at.x,y:at.y,cover:"none"});
    W.log({kind:"system",actor:label(u),team:u.team,result:"narration",text:`${label(u)} drags ${label(t)} to safety`,detail:"",notes:""}); return OK(); }});

  /* combat */
  def("attack",{label:"Attack",actor:"unit",phase:"act",cost:"action",ps:{target:"id",weapon:"w?",target2:"id?",weapon2:"w?"},tgt:"unit",
    pre:u=>isSoldier(u)?first(active(u),closed(u)):first(vOK(u),gunner(u)),
    run:(u,p,ctx)=>{
      const t=S.units.get(p.target); const tw=tgtWhy(u,t,ctx); if(tw) return NO(tw);
      let w=p.weapon, w2=null, t2=null;
      if(isSoldier(u)){ if(w==null) w=ROLES[u.role].primary; if(!SOLDIER_W.includes(w)) return NO("Pick a firearm or launcher.");
        if(!(w in (ROLES[u.role]?.items||{}))) return NO(`${label(u)} doesn't carry a ${WEAPONS[w].n}.`); }
      else { w=w==null?0:+w; if(!Number.isInteger(w)||!VEH[u.vtype].w[w]) return NO(`${label(u)} has no such weapon.`); }
      if(p.target2!=null){
        if(!(u.kind==="vehicle"&&VEH[u.vtype].dual)) return NO("Only an IFV gunner fires two weapons in one action.");
        if(p.target2===p.target) return NO("The second weapon needs a different target.");
        w2=p.weapon2==null?(w===0?1:0):+p.weapon2; if(!Number.isInteger(w2)||!VEH[u.vtype].w[w2]||w2===w) return NO("Pick the other weapon for the second target.");
        t2=S.units.get(p.target2); const tw2=tgtWhy(u,t2,ctx); if(tw2) return NO(tw2);
      }
      const r=attack(u,t,{weapon:w}); if(!r.ok) return r; const notes=[];
      if(isSoldier(u)&&u.role==="mg"&&u.setup&&t.status!=="dead"&&alive(u)){ const r2=attack(u,t,{weapon:w}); if(!r2.ok) notes.push(`Second burst: ${r2.msg}`); }
      if(t2){ if(t2.status==="dead") notes.push(`${label(t2)} is already down.`); else { const r3=attack(u,t2,{weapon:w2}); if(!r3.ok) notes.push(`Second weapon: ${r3.msg}`); } }
      return OK(notes.join(" ")); }});
  def("suppress",{label:"Suppressive fire",actor:"soldier",role:["ar"],phase:"act",cost:"action",ps:{x:"n",y:"n"},tgt:"point",pre:u=>first(active(u),closed(u)),run:(u,p)=>suppressiveFire(u,{x:p.x,y:p.y})});
  def("throw",{label:"Throw",actor:"soldier",phase:"act",cost:"action",ps:{x:"n",y:"n",item:"e:"+THROWN.join("|")},tgt:"point",pre:u=>first(active(u),closed(u)),
    run:(u,p)=>u.ammo?.[p.item]>0?throwGrenade(u,{x:p.x,y:p.y},p.item):NO(`${label(u)} has no ${WEAPONS[p.item].n} left.`)});
  def("reload",{label:"Reload HAT",actor:"soldier",role:["hat"],phase:"act",cost:"action",pre:u=>first(active(u),!u.needReload?"The HAT launcher is already loaded.":null),run:u=>{
    W.patch(u,{needReload:false}); W.log({kind:"system",actor:label(u),team:u.team,result:"narration",text:`${label(u)} reloads the HAT launcher`,detail:"",notes:"Reload takes an action"}); return OK(); }});
  def("setup",{label:"Bipod",actor:"soldier",role:["mg"],phase:"act",cost:toggle("setup"),ps:{on:"b?"},pre:u=>first(active(u),onFoot(u)),run:(u,p)=>{
    const on=p.on??!u.setup; if(on===!!u.setup) return NO(on?"The bipod is already deployed.":"The bipod isn't deployed.");
    W.patch(u,{setup:on}); W.log({kind:"system",actor:label(u),team:u.team,result:"narration",text:`${label(u)} ${on?"deploys the bipod":"packs up the bipod"}`,detail:on?"Bound Fire: two attacks per action while set up":"",notes:on?"Setup takes a turn":""}); return OK(); }});
  def("overwatch",{label:"Overwatch",actor:"unit",phase:"act",cost:toggle("overwatch"),ps:{on:"b?"},pre:u=>isSoldier(u)?first(active(u),onFoot(u)):first(vOK(u),gunner(u)),run:(u,p)=>{
    const on=p.on??!u.overwatch; if(on===!!u.overwatch) return NO(on?`${label(u)} is already on overwatch.`:`${label(u)} isn't on overwatch.`);
    W.patch(u,{overwatch:on}); W.log({kind:"system",actor:label(u),team:u.team,result:"narration",text:on?`${label(u)} goes on overwatch`:`${label(u)} stands down from overwatch`,detail:on?"Fires at the first enemy that moves into range and sight":"",notes:""}); return OK(); }});
  def("recover",{label:"Recover",actor:"soldier",phase:"act",cost:"action",pre:u=>first(active(u),!u.cover||u.cover==="none"?"Get into cover first.":null,!(u.supp>0)?`${label(u)} isn't suppressed.`:null),run:u=>{
    W.patch(u,{supp:0}); W.log({kind:"check",actor:label(u),team:u.team,result:"success",text:`${label(u)} spends the action in cover and shakes off suppression`,detail:"",notes:""}); return OK(); }});
  def("callout",{label:"Call out",actor:"soldier",phase:"act",cost:"action",ps:{target:"id"},tgt:"unit",pre:u=>active(u),run:(u,p,ctx)=>{
    const t=S.units.get(p.target); if(!t.team||t.team===u.team||!(isSoldier(t)||t.kind==="vehicle"||t.kind==="cache")) return NO("Call out an enemy.");
    if(!canSee(ctx,u,t)) return NO(UNSEEN);
    if(t.status==="dead"||t.map!==S.game.map) return NO(`${label(t)} isn't a threat any more.`);
    const tp=vehOf(t)||t, from=posOf(u), d=dist(from,tp), sr=spotRange(u,t);
    if(d>sr) return NO(`${label(t)} is ${Math.round(d)} m away; ${label(u)} spots out to ${Math.round(sr)} m.`);
    const los=lineOfSight(from,tp,{eyeA:eyeHeight(vehOf(u)||u)}); if(!los.clear) return NO(`No line of sight to ${label(t)} (${los.by}).`);
    W.patch(t,{calledBy:{...(t.calledBy||{}),[u.team]:S.turn.round}});
    W.log({kind:"system",actor:label(u),team:u.team,result:"success",text:`${label(u)} calls out ${label(t)} at ${gridRef(tp.x,tp.y)}`,detail:`${Math.round(d)} m`,notes:"Advantage on attacks against it this round"}); return OK(); }});
  def("vsmoke",{label:"Smoke launchers",actor:"vehicle",phase:"own",cost:"free",pre:v=>first(vOK(v),!(v.smoke>0)?`${label(v)} has no smoke left.`:null),run:v=>{
    addSmoke({x:v.x,y:v.y},WEAPONS.smoke.smoke,3,v.team); W.patch(v,{smoke:v.smoke-1});
    W.log({kind:"system",actor:label(v),team:v.team,result:"narration",text:`${label(v)} fires its smoke launchers`,detail:"Blocks line of sight in its zone and the adjacent ones for 3 rounds",notes:`${v.smoke} left`}); return OK(); }});
  def("command",{label:"Commander call",actor:"vehicle",phase:"own",cost:"free",
    pre:v=>first(vOK(v),!(crewIn(v,"commander")||v.autoCrew)?`${label(v)} needs a commander.`:null,v.callRound===S.turn.round?"The commander already called this round.":null),run:v=>{
    W.patch(v,{callRound:S.turn.round}); W.log({kind:"system",actor:label(v),team:v.team,result:"narration",text:`${label(v)}'s commander calls the shots`,detail:"Advantage on this vehicle's attacks this round",notes:""}); return OK(); }});

  /* medical and logistics */
  const mate=(u,t)=>isSoldier(t)&&t.team===u.team;
  def("bandage",{label:"Bandage",actor:"soldier",phase:"act",cost:"action",ps:{target:"id"},tgt:"unit",pre:u=>active(u),
    run:(u,p)=>{ const t=S.units.get(p.target); return !mate(u,t)||t.status==="dead"?NO("Pick a living teammate."):bandage(u,t); }});
  def("revive",{label:"Revive",actor:"soldier",role:["medic"],phase:"act",cost:"action",ps:{target:"id"},tgt:"unit",pre:u=>active(u),
    run:(u,p)=>{ const t=S.units.get(p.target); return mate(u,t)?revive(u,t):NO("Pick a downed teammate."); }});
  def("medkit",{label:"Medkit",actor:"soldier",role:["medic"],phase:"act",cost:"action",ps:{target:"id"},tgt:"unit",pre:u=>first(active(u),!(u.ammo?.medkit>0)?"Medkit uses are spent.":null),
    run:(u,p)=>{ const t=S.units.get(p.target); return mate(u,t)?medkit(u,t):NO("Pick a teammate."); }});
  def("giveup",{label:"Give up",actor:"soldier",anyStatus:true,pre:u=>u.status!=="downed"?"Only a downed soldier can give up.":null,run:u=>{
    freeSeat(u); killSoldier(u,"gave up"); W.log({kind:"system",actor:label(u),team:u.team,result:"fumble",text:`${label(u)} gives up`,detail:"",notes:"−1 ticket"}); return OK(); }});
  def("respawn",{label:"Respawn",actor:"soldier",anyStatus:true,anyMap:true,ps:{point:"s40?"},
    pre:u=>first(u.status!=="dead"?`${label(u)} isn't dead.`:null,S.turn.round<(u.deadRound??0)+2?`Respawn opens in round ${(u.deadRound??0)+2}.`:null,res(u.team,"tickets")<=0?`${teamTag(u.team)} has no tickets left.`:null),
    run:(u,p)=>{ if(p.point&&!spawnPoints(u.team,u.sq).some(x=>x.id===p.point)) return NO("That spawn point isn't available."); freeSeat(u); return respawn(u,p.point); }});
  def("resupply",{label:"Resupply",actor:"unit",phase:"act",cost:"action",ps:{target:"id?"},tgt:"unit",
    pre:u=>isSoldier(u)?first(u.role!=="rifle"?"Only a Rifleman carries an ammo bag.":null,active(u),!(u.ammo?.ammobag>0)?"The ammo bag is used up.":null)
      :first(u.vtype!=="truck"?"Only a logistics truck resupplies.":null,vOK(u),!(u.cargo>0)?`${label(u)} has no supply aboard.`:null),
    run:(u,p)=>{
      if(isSoldier(u)){ const t=S.units.get(p.target); if(!mate(u,t)) return NO("Pick a teammate to resupply."); if(t.status!=="active") return NO(`${label(t)} is ${t.status}.`);
        const r=resupplyFrom(u,t); if(!r.ok) return r; const am={...(u.ammo||{})}; am.ammobag=Math.max(0,(am.ammobag||0)-1);
        W.patch(u,{ammo:am,used:{...(u.used||{}),ammobag:true}});
        W.log({kind:"system",actor:label(u),team:u.team,result:"success",text:`${label(u)} resupplies ${label(t)} from the ammo bag`,detail:"Ammo, grenades and bandages restocked",notes:""}); return OK(); }
      const got=units().filter(s=>isSoldier(s)&&s.team===u.team&&s.status==="active"&&s.map===S.game.map&&dist(posOf(s),u)<=TRUCK_R);
      if(!got.length) return NO(`No teammates within ${TRUCK_R} m of ${label(u)}.`); got.forEach(restock);
      W.log({kind:"system",actor:label(u),team:u.team,result:"success",text:`${label(u)} resupplies ${got.length} soldier${got.length>1?"s":""}`,detail:got.map(label).join(", "),notes:""}); return OK(); }});
  def("rearm",{label:"Rearm",actor:"soldier",phase:"act",cost:"action",pre:u=>active(u),run:u=>{
    const p=posOf(u); const src=units().find(x=>x.team===u.team&&x.map===S.game.map&&((x.kind==="marker"&&x.mtype==="crate"&&dist(x,p)<=ZONE)||(x.kind==="vehicle"&&x.vtype==="truck"&&x.status!=="dead"&&(x.cargo||0)>0&&dist(x,p)<=TRUCK_R)));
    if(!src) return NO(`Rearm within ${ZONE} m of a friendly ammo crate or ${TRUCK_R} m of a supplied truck.`);
    restock(u); W.log({kind:"system",actor:label(u),team:u.team,result:"success",text:`${label(u)} rearms at ${label(src)}`,detail:"",notes:""}); return OK(); }});
  def("loadSupply",{label:"Load supply",actor:"vehicle",vt:"truck",phase:"own",cost:"free",pre:v=>vOK(v),run:v=>loadSupply(v)});
  def("repair",{label:"Repair",actor:"soldier",role:["eng","crew"],phase:"act",cost:"action",ps:{vehicle:"id"},tgt:"unit",pre:u=>active(u),run:(u,p)=>{
    const v=S.units.get(p.vehicle); if(v.kind!=="vehicle"||v.team!==u.team) return NO("Repair your own team's vehicles."); return repair(u,v); }});

  /* building and demolition */
  def("build",{label:"Build",actor:"soldier",phase:"act",cost:"action",ps:{kind:"e:"+Object.keys(BUILD).join("|"),x:"n",y:"n"},tgt:"point",pre:u=>first(active(u),onFoot(u)),run:(u,p)=>build(u,p.kind,{x:p.x,y:p.y})});
  def("fortify",{label:"Fortify",actor:"soldier",role:["eng"],phase:"act",cost:"action",ps:{target:"id"},tgt:"unit",pre:u=>first(active(u),onFoot(u)),run:(u,p)=>{
    const t=S.units.get(p.target); if(!mate(u,t)||t.status!=="active"||t.in) return NO("Fortify a teammate's position on foot."); if(t.cover==="hard") return NO(`${label(t)} is already in hard cover.`); return fortify(u,t); }});
  def("mine",{label:"Place AT mine",actor:"soldier",role:["eng"],phase:"act",cost:"action",ps:{x:"n",y:"n"},tgt:"point",pre:u=>first(active(u),onFoot(u),!(u.ammo?.atmine>0)?"No AT mines left.":null),run:(u,p)=>placeMine(u,{x:p.x,y:p.y})});
  def("c4",{label:"C4",actor:"soldier",role:["eng"],phase:"act",cost:"action",ps:{target:"id"},tgt:"unit",pre:u=>first(active(u),onFoot(u),!(u.ammo?.c4>0)?"No C4 left.":null),run:(u,p,ctx)=>{
    const t=S.units.get(p.target); if(!canSee(ctx,u,t)) return NO(UNSEEN); if(t.map!==S.game.map||t.status==="dead") return NO("Pick a target that's still standing."); return c4(u,t); }});

  /* squad leader */
  def("aura",{label:"Command Aura",actor:"soldier",role:["sl"],phase:"own",cost:"free",pre:u=>first(active(u),u.auraRound===S.turn.round?"Command Aura is already up this round.":null),run:u=>{
    W.patch(u,{auraRound:S.turn.round,auraUsed:[]}); W.log({kind:"system",actor:label(u),team:u.team,result:"narration",text:`${label(u)} takes command`,detail:`Allies within ${EARSHOT} m get +1 on their next roll this round`,notes:""}); return OK(); }});
  def("rally",{label:"Rally Point",actor:"soldier",role:["sl"],phase:"own",cost:"free",ps:{x:"n?",y:"n?"},tgt:"point",pre:u=>first(active(u),onFoot(u),u.used?.rally?"The Rally Point is spent for this mission.":null),run:(u,p)=>{
    const at=inMap(p.x!=null?p:{x:u.x+RALLY_OFFSET,y:u.y+RALLY_OFFSET}); if(dist(u,at)>RALLY_RANGE) return NO(`Place the Rally Point within ${RALLY_RANGE} m of ${label(u)}.`);
    const vis=new Set(visibleUnits(u.team).map(x=>x.id)); // enemies the SL's side can't see don't count: a free refusal would sweep for them
    const e=units().find(o=>isSoldier(o)&&o.team&&o.team!==u.team&&vis.has(o.id)&&alive(o)&&onMap(o)&&dist(o,at)<=RALLY_OVERRUN); if(e) return NO(`Enemies within ${RALLY_OVERRUN} m. The Rally Point can't go down here.`);
    for(const old of units().filter(x=>x.kind==="marker"&&x.mtype==="rally"&&x.team===u.team&&x.sq===u.sq)) W.del(old);
    W.add({id:rid(),kind:"marker",mtype:"rally",team:u.team,sq:u.sq,map:S.game.map,x:at.x,y:at.y,name:"Rally "+u.sq});
    W.patch(u,{used:{...(u.used||{}),rally:true}});
    W.log({kind:"system",actor:label(u),team:u.team,result:"narration",text:`${label(u)} places a Rally Point at ${gridRef(at.x,at.y)}`,detail:`Squad ${u.sq} can respawn here`,notes:"Once per mission"}); return OK(); }});
  def("support",{label:"Call support",actor:"soldier",role:["sl"],phase:"act",cost:"action",ps:{asset:"i",x:"n",y:"n"},tgt:"point",pre:u=>first(active(u),closed(u)),run:(u,p)=>{
    const assets=assetsOf(u.team), a=assets[p.asset]; if(!a) return NO("Pick a support asset.");
    const cost=assetCost(a,u.team), cp=res(u.team,"cp"); if(cp<cost) return NO(`Not enough Command Points (${cp} left, ${cost} needed).`);
    const pt={x:p.x,y:p.y}, notes=[`−${cost} CP`];
    if(RECON_ASSET.test(a)){ const T=S.teams[u.team]; W.set("teams",{[u.team]:{...T,recon:[...(T.recon||[]).filter(r=>r.until>=S.turn.round),{x:Math.round(pt.x),y:Math.round(pt.y),r:RECON_R,until:S.turn.round+1}]}});
      spotCaches(); W.ledger(u.team,"cp",-cost,a); W.log({kind:"system",actor:label(u),team:u.team,result:"success",text:`${a} is up over ${gridRef(pt.x,pt.y)}`,detail:`Reveals enemies within ${RECON_R} m until the end of next round`,notes:notes.join(" · ")}); return OK(); }
    const out=blast(u,pt,STRIKE_DICE,STRIKE_R,{w:{cls:"explosive"}}); const s=applySupp(u,{...pt,id:"strike"},"explosive",false,1,STRIKE_SUPP_R); if(s) notes.push(s);
    W.ledger(u.team,"cp",-cost,a); W.patch(u,{firedRound:S.turn.round,loudRound:S.turn.round});
    W.log({kind:"attack",actor:label(u),team:u.team,result:"crit",text:`${a} hits ${gridRef(pt.x,pt.y)}`,detail:`${STRIKE_DICE} within ${STRIKE_R} m → ${out}`,notes:notes.join(" · ")}); return OK(); }});

  /* GM */
  // A side handed to the AI or the GM lets go of its players (they'd be locked out of the new game, seeing that side's view), except one whose soldier is still on it.
  function unroster(){ const q={}; for(const [id,r] of Object.entries(S.roster||{})) if(r&&r.team&&S.teams[r.team]?.ctl!=="players"&&!units().some(x=>x.kind==="pc"&&x.owner===id&&x.team===r.team)) q[id]=null;
    if(Object.keys(q).length) W.set("roster",q); }
  const GAME_SPEC={map:"e:"+MAPS.map(m=>m.id).join("|")+"?",mode:"e:"+Object.keys(MODES).join("|")+"?",type:"e:"+Object.keys(GAMETYPES).join("|")+"?",mission:"s80?",briefing:"s2000?",suppDecay:"i?",flagTickets:"i?",freeMove:"b?",fog:"b?",ticketScale:"e:layer|sheet?",turnSeconds:"i?",npcRespawn:"b?",minutesPerRound:"n?",hostNote:"s200?",autoPhase:"b?"};
  const RANGES={suppDecay:[0,10],flagTickets:[0,1000],turnSeconds:[0,3600],minutesPerRound:[.5,60]};
  def("gm.game",{label:"Game settings",ps:{patch:"o"},run:(u,p,ctx)=>{
    const raw=p.patch, bad=Object.keys(raw).find(k=>!(k in GAME_SPEC)&&k!=="events"); if(bad) return NO(`${bad} isn't a game setting.`);
    const r=parse(GAME_SPEC,raw,ctx); if(r.err) return NO(r.err); const q=r.p;
    for(const k of ["briefing","hostNote"]) if(raw[k]==="") q[k]="";
    for(const k in RANGES) if(q[k]!=null) q[k]=clamp(q[k],...RANGES[k]);
    if(raw.events!=null){ if(!Array.isArray(raw.events)||!raw.events.length||raw.events.length>12) return NO("The event table needs 1–12 entries."); q.events=raw.events.map(e=>String(e??"").trim().slice(0,80)||"—"); }
    if(!Object.keys(q).length) return NO("Nothing to change.");
    const mapChanged=q.map!=null&&q.map!==S.game.map; if(mapChanged) Object.assign(q,{type:"free",over:null});
    W.set("game",q);
    if(q.mode){ W.set("teams",{1:{...S.teams[1],ctl:"players"},2:{...S.teams[2],ctl:q.mode==="pvp"?"players":q.mode}}); unroster(); }
    if(mapChanged){ setObj({type:"free"}); syncLayer(); refreshSmokes(); }
    W.log({kind:"system",actor:"GM",result:"narration",text:mapChanged?`The battle moves to ${curMapMeta(q.map).name}`:"GM updates the game settings",detail:Object.keys(q).filter(k=>k!=="over").join(", "),notes:""}); return mapChanged?{...OK(),noEnd:true}:OK(); }}); // a new map is a new battle: the old tickets don't end it
  def("gm.team",{label:"Team settings",ps:{team:"team",patch:"o"},run:(u,p)=>{
    const q=p.patch, T=S.teams[p.team], np={...T}, d=S.unitsData;
    if(q.f!=null){ if(!FACTIONS[q.f]) return NO("Unknown faction."); np.f=q.f; }
    if(q.u!=null){ if(typeof q.u!=="string"||(d&&!d[q.u])) return NO("Unknown unit."); np.u=q.u; if(q.f==null&&d) np.f=fac(d[q.u].f); }
    else if(q.f!=null) np.u=defaultUnit(np.f)||T.u;
    if(q.ctl!=null){ if(!["players","gm","ai"].includes(q.ctl)) return NO("Control is players, gm or ai."); np.ctl=q.ctl; }
    if(np.f!==T.f||np.u!==T.u){ np.used={}; np.wrecks=[]; }
    W.set("teams",{[p.team]:np}); if(np.ctl!==T.ctl) unroster();
    W.log({kind:"system",actor:"GM",result:"narration",text:`${teamTag(p.team)}: ${facName(np.f)}`,detail:[d?.[np.u]?.n||np.u,np.ctl==="ai"?"AI":np.ctl==="gm"?"GM":"players"].join(" · "),notes:""}); return OK(); }});
  // A new battle starts at round 1: round stamps on the units left on the board are cleared or rebased, and the pools recounted.
  const STAMPS=["mv","acted","firedRound","loudRound","firedOnRound","callRound","auraRound","auraUsed","evasiveRound","evasiveUntil","mainShot","weaponRound","calledBy","lastFail","struck","medkitScene"];
  function newBattle(teams){ const R0=S.turn.round;
    for(const x of units()){ const q={}; for(const k of STAMPS) if(x[k]!=null) q[k]=null; if(isSoldier(x)&&x.used&&Object.keys(x.used).length) q.used={}; // a new mission: the Rally Point and once-per-scene kit are back
      if(x.deadRound!=null) q.deadRound=x.deadRound-R0+1; if(x.kind==="marker"&&x.until!=null) q.until=x.until-R0+1;
      if(Object.keys(q).length) W.patch(x,q); }
    W.set("teams",teams); for(const n of [1,2]) syncPool(n,{fresh:true}); refreshSmokes();
    W.set("turn",{round:1,phase:0,phaseStart:Date.now()}); if(typeof AI!=="undefined"&&AI.reset) AI.reset(); }
  def("gm.layer",{label:"Layer",ps:{layer:"s80?",lane:"s40?",factions:"b?"},run:(u,p)=>{
    const fresh=n=>({...S.teams[n],recon:[],epoch:(S.teams[n].epoch||1)+1}); // a new epoch: the last battle's tickets, supply and CP no longer count
    if(!p.layer){ setObj({type:"free"}); syncLayer(); newBattle({1:fresh(1),2:fresh(2)}); W.set("game",{type:"free",over:null});
      W.log({kind:"system",actor:"GM",result:"narration",text:"Free play: layer objectives cleared",detail:"A new battle: round 1, tickets back to the start",notes:`Tickets ${res(1,"tickets")} / ${res(2,"tickets")}`}); return OK(); }
    const list=LAYERS[S.game.map]; if(!list||(!list.length&&S.layerIndex?.[S.game.map]?.length)) return NO("Layer data for this map isn't loaded yet.");
    const L=list.find(l=>l.id===p.layer); if(!L) return NO("That layer isn't on this map.");
    if(p.lane&&L.lanes&&!L.lanes.some(l=>l.n===p.lane)) return NO("That lane isn't on this layer.");
    for(const c of units().filter(x=>x.kind==="cache"&&x.phase!=null)) W.del(c);
    const teams={};
    for(const n of [1,2]){ const T=fresh(n);
      if(p.factions&&L.df?.[n-1]){ T.u=L.df[n-1]; const du=S.unitsData?.[T.u]; if(du) T.f=fac(du.f); }
      if(S.game.ticketScale==="layer"&&L.t?.[n-1]!=null){ let t=L.t[n-1]; if(arch(T.f)==="mil") t=Math.round(t*1.1); T.start={...T.start,tickets:t}; }
      teams[n]=T; }
    newBattle(teams);
    const O=setupObjective(L,{lane:p.lane}); setObj(O); syncLayer();
    W.set("game",{type:L.mode,over:null});
    if(L.mode==="Destruction") startDestructionPhase(0);
    W.log({kind:"system",actor:"GM",result:"narration",text:`${L.n}${O.lane?`: lane ${O.lane}`:""}`,
      detail:O.chain?O.chain.map((f,i)=>`${i+1} ${f.n}`).join(" → "):O.hexes?`${O.hexes.length} hexes`:O.phases?`${O.phases.length} phases, ${O.phases[0]?.length||0} caches in phase 1`:"",
      notes:`Tickets ${res(1,"tickets")} / ${res(2,"tickets")}`});
    return OK(); }});
  def("gm.res",{label:"Resources",ps:{team:"team",res:"e:tickets|supply|cp",delta:"i"},run:(u,p)=>{
    if(!p.delta) return NO("Pick a non-zero amount."); W.ledger(p.team,p.res,p.delta,"GM");
    W.log({kind:"system",actor:"GM",team:p.team,result:"narration",text:`${teamTag(p.team)} ${p.res} ${sgn(p.delta)}`,detail:`Now ${res(p.team,p.res)}`,notes:""}); return OK(); }});
  // Layer tickets are sized for Squad's 50-a-side; table scale shrinks them by the larger side's strength so a few squads still finish.
  def("gm.tickets",{label:"Table tickets",ps:{scale:"e:table|layer"},run:(u,p)=>{
    const L=S.layer&&S.obj.layer===S.layer.id?S.layer:null, n=Math.max(...[1,2].map(t=>teamSoldiers(t).length)), k=p.scale==="table"?clamp(n/TABLE_SIDE,.1,1):1, teams={};
    for(const t of [1,2]){ const T=S.teams[t], def=L?.mode==="Invasion"?2:L?.mode==="Destruction"?S.obj.defender:0, base=(L?.t?.[t-1]??DEFAULTS.teams[t].start.tickets)*(p.scale==="table"?(L?.mode==="TC"?TABLE_TC:1)*(t===def?TABLE_DEF:1):1); teams[t]={...T,start:{...T.start,tickets:Math.max(10,Math.round(base*(arch(T.f)==="mil"?1.1:1)*k-(res(t,"tickets")-T.start.tickets)))}}; }
    W.set("teams",teams); W.log({kind:"system",actor:"GM",result:"narration",text:`Tickets ${res(1,"tickets")} / ${res(2,"tickets")}`,detail:p.scale==="table"?`Table scale: ${n} soldiers a side out of Squad's ${TABLE_SIDE}`:"Layer tickets",notes:""}); return OK(); }});
  def("gm.spawn",{label:"Spawn",ps:{what:"e:npc|squad|marker|vehicle|cache",team:"team0",x:"n",y:"n",role:"e:"+Object.keys(ROLES).join("|")+"?",tier:"e:"+Object.keys(TIERS).join("|")+"?",
      mtype:"e:"+Object.keys(MARKERS).join("|")+"?",vtype:"e:"+Object.keys(VEH).join("|")+"?",count:"i?",secret:"b?",name:"s32?"},run:(u,p)=>{
    const n=p.team, cnt=clamp(p.count||1,1,12), tier=p.tier||"rnf", at={x:p.x,y:p.y}, what=p.what==="marker"&&p.mtype==="cache"?"cache":p.what;
    if(!n&&["npc","squad","vehicle"].includes(what)) return NO("Pick team 1 or 2.");
    const insHidden=!!n&&S.game.mode==="gm"&&S.teams[n].ctl==="gm"&&arch(S.teams[n].f)==="ins";
    const secret=!!p.secret||((what==="npc"||what==="squad")&&insHidden);
    const ring=i=>{ const a=i*2*Math.PI/cnt, r=cnt>1?RING:0; return inMap({x:at.x+Math.cos(a)*r,y:at.y+Math.sin(a)*r}); };
    const nm=(i,dflt)=>p.name?(cnt>1?`${p.name} ${i+1}`:p.name):dflt;
    let what2=what;
    if(what==="squad"){ const r=spawnSquad(n,tier,inMap(at),{secret}); if(!r.ok) return r; what2=`Squad ${r.sq}`; }
    else if(what==="npc"){ const role=p.role||"rifle"; if(teamSoldiers(n).length+cnt>TEAM_MAX) return NO(`Team ${n} would pass ${TEAM_MAX} soldiers.`);
      for(let i=0;i<cnt;i++){ const q=ring(i); const s=npcSoldier(n,role,tier,0,"X",q.x,q.y,nm(i,`${fac(S.teams[n].f)} ${ROLES[role].abbr} ${i+1}`)); if(secret) s.secret=true; W.add(s); }
      what2=`${cnt} × ${ROLES[role].name} (${TIERS[tier].name})`; }
    else if(what==="vehicle"){ const vt=p.vtype||"apc"; for(let i=0;i<cnt;i++) W.add(makeVehicle(n,vt,ring(i),{autoCrew:true,...(p.name?{name:nm(i)}:{}),...(secret?{secret:true}:{})})); what2=`${cnt} × ${VEH[vt].n}`; }
    else if(what==="cache"){ for(let i=0;i<cnt;i++){ const q=ring(i); W.add({id:rid(),kind:"cache",team:n,map:S.game.map,x:q.x,y:q.y,hp:20,maxHp:20,status:"active",name:nm(i,cnt>1?`Cache ${i+1}`:"Weapons cache"),...(secret?{secret:true}:{})}); } what2=`${cnt} × cache`; }
    else { const mt=p.mtype||"obj";
      for(let i=0;i<cnt;i++){ const q=ring(i);
        if(mt==="smoke"){ addSmoke(q,WEAPONS.smoke.smoke,3,0); continue; }
        W.add({id:rid(),kind:"marker",mtype:mt,team:mt==="obj"?0:n,map:S.game.map,x:q.x,y:q.y,name:nm(i,`${MARKERS[mt][0]}${cnt>1?" "+(i+1):""}`),...(mt==="fob"?{supply:0}:{}),...(mt==="mine"?{spotted:{}}:{}),...(secret?{secret:true}:{})}); }
      what2=`${cnt} × ${MARKERS[mt][0]}`; }
    if(!secret) W.log({kind:"system",actor:"GM",team:n||undefined,...(what==="marker"&&p.mtype==="mine"?{priv:true}:{}),result:"narration",text:`GM spawns ${what2}${n?` for ${teamTag(n)}`:""}`,detail:gridRef(at.x,at.y),notes:""});
    return OK(secret?"Spawned hidden.":""); }});
  const PATCH_SPEC={hp:"i?",supp:"i?",status:"e:active|downed|dead?",name:"s32?",secret:"b?",cover:"e:none|light|hard?",team:"team0?",tier:"e:"+Object.keys(TIERS).join("|")+"?",bleeding:"b?",stabilized:"b?",overwatch:"b?",setup:"b?",cargo:"i?",supply:"i?"};
  def("gm.patch",{label:"Edit unit",actor:"any",anyMap:true,ps:{patch:"o"},run:(u,p,ctx)=>{
    const raw=p.patch, bad=Object.keys(raw).find(k=>!(k in PATCH_SPEC)); if(bad) return NO(`${bad} can't be edited here.`);
    const r=parse(PATCH_SPEC,raw,ctx); if(r.err) return NO(r.err); const q=r.p; if(!Object.keys(q).length) return NO("Nothing to change.");
    if(q.hp!=null) q.hp=clamp(q.hp,0,u.maxHp||999); if(q.supp!=null) q.supp=clamp(q.supp,0,20);
    if(q.cargo!=null) q.cargo=clamp(q.cargo,0,VEH[u.vtype]?.cargo||0); if(q.supply!=null) q.supply=clamp(q.supply,0,999);
    if(q.tier&&u.kind==="npc"){ const mx=TIERS[q.tier].hp; q.maxHp=mx; if(q.hp==null) q.hp=Math.min(u.hp??mx,mx); }
    if(isSoldier(u)){
      const st=q.status??(q.hp!=null?(q.hp<=0&&u.status==="active"?"downed":q.hp>0&&u.status==="downed"?"active":null):null);
      if(st==="downed"&&u.status!=="downed"){ const b=u.status==="dead"?3:u.bleedLeft??3; Object.assign(q,{status:"downed",hp:0,bleed:b,bleedLeft:b,stabilized:q.stabilized??false,bleeding:false,cover:"none",setup:false,overwatch:false}); }
      else if(st==="dead"&&u.status!=="dead"){ freeSeat(u); Object.assign(q,{status:"dead",hp:0,deadRound:S.turn.round,bleed:0,bleedLeft:0,bleeding:false,in:null,seat:null}); }
      else if(st==="active"&&u.status!=="active"){ Object.assign(q,{status:"active",hp:Math.max(1,q.hp??1),bleed:null,stabilized:false,...(u.status==="dead"?{bleedLeft:3}:{})}); }
    } else if(u.kind==="vehicle"||u.kind==="cache"){
      if(q.status==="downed") return NO("Vehicles and caches are active or destroyed.");
      if(q.status==null&&q.hp!=null) q.status=q.hp>0?"active":"dead";
      if(q.status==="dead"&&u.status!=="dead"){ if(u.kind==="vehicle") bailOut(u,null); q.hp=0; }
      else if(q.status==="active"&&u.status==="dead"&&!(q.hp>0)) q.hp=u.maxHp;
    }
    const moved=q.team!=null&&q.team!==u.team; if(moved&&u.kind==="pc"&&!ctx.admin) return NO("Only the GM moves soldiers between teams.");
    if(moved&&isSoldier(u)){ if(u.in){ freeSeat(u); Object.assign(q,{in:null,seat:null}); } if(q.team) q.faction=fac(S.teams[q.team].f); }
    const was=u.status; W.patch(u,q); if(u.kind==="cache"&&was!=="dead"&&u.status==="dead") cacheDestroyed(u); // a GM-ruled demolition clears the phase like a hit
    if(moved&&u.kind==="pc"&&u.owner) W.set("roster",{[u.owner]:q.team?{team:q.team,pc:u.id,ts:Date.now()}:null}); // the player's view and orders follow their soldier
    if(u.kind==="vehicle"&&u.pool&&was!==u.status){ if(u.status==="dead") addWreck(u); else unwreck(u); } if(u.kind==="marker"&&u.mtype==="smoke") refreshSmokes(); if(isSoldier(u)&&u.status==="downed") benchCrew(u);
    if(!u.secret) W.log({kind:"system",actor:"GM",team:u.team||undefined,result:"narration",text:`GM edits ${label(u)}`,detail:Object.keys(q).join(", "),notes:""});
    return OK(); }});
  def("gm.place",{label:"Place",actor:"any",anyMap:true,ps:{x:"n",y:"n"},tgt:"point",run:(u,p)=>{
    const at=inMap(p);
    if(u.kind==="marker"||u.kind==="cache"){ const r=moveUnit(u,at,{gm:true}); if(!r.ok) return r; if(u.map!==S.game.map) W.patch(u,{map:S.game.map}); if(u.mtype==="smoke") refreshSmokes(); return OK(); }
    freeSeat(u); W.patch(u,{x:at.x,y:at.y,map:S.game.map,mv:null,in:null,seat:null});
    if(u.kind==="vehicle") for(const a of units().filter(x=>x.in===u.id)) W.patch(a,{x:at.x,y:at.y,map:S.game.map});
    return OK(); }});
  def("gm.restore",{label:"Restore",actor:"any",anyMap:true,run:u=>{
    if(isSoldier(u)){ const f=freshSoldier(u); delete f.in; delete f.seat; if(u.in&&!vehOf(u)) Object.assign(f,{in:null,seat:null});
      if(u.map!==S.game.map){ const q=jit(baseOf(u.team)||center(),ENLIST_JITTER); Object.assign(f,{map:S.game.map,x:q.x,y:q.y,in:null,seat:null,mv:null}); if(u.in) freeSeat(u); } // left behind on the last map: back to this one's main
      W.patch(u,f); }
    else if(u.kind==="vehicle"||u.kind==="cache"){ const was=u.status; W.patch(u,{hp:u.maxHp,status:"active"}); if(was==="dead"&&u.kind==="vehicle") unwreck(u); }
    else return NO("Markers have nothing to restore.");
    if(!u.secret) W.log({kind:"system",actor:"GM",team:u.team||undefined,result:"narration",text:`GM restores ${label(u)}`,detail:"",notes:""}); return OK(); }});
  def("gm.remove",{label:"Remove",actor:"any",anyMap:true,run:u=>{
    if(u.kind==="vehicle") for(const a of units().filter(x=>x.in===u.id)){ const q=inMap({x:u.x+die(14)-7,y:u.y+die(14)-7}); W.patch(a,{in:null,seat:null,x:q.x,y:q.y}); }
    freeSeat(u);
    if(u.kind==="pc"&&u.owner&&S.roster[u.owner]?.pc===u.id) W.set("roster",{[u.owner]:{...S.roster[u.owner],pc:null}});
    const smoke=u.mtype==="smoke"; W.del(u); if(smoke) refreshSmokes(); if(u.kind==="cache"&&u.phase===S.obj.phase&&u.status!=="dead") cacheDestroyed(u); if(u.kind==="vehicle"&&u.pool) syncPool(u.team);
    if(!u.secret) W.log({kind:"system",actor:"GM",team:u.team||undefined,result:"narration",text:`GM removes ${label(u)}`,detail:"",notes:""}); return OK(); }});
  def("gm.clearBoard",{label:"Clear the board",ps:{keepPCs:"b?"},run:(u,p)=>{
    const gone=units().filter(x=>!(p.keepPCs&&x.kind==="pc")); if(!gone.length) return NO("The board is already empty.");
    for(const x of units().filter(x=>x.in&&!gone.some(g=>g.id===x.id))){ const v=vehOf(x); if(v&&gone.includes(v)) W.patch(x,{in:null,seat:null}); }
    for(const x of gone) W.del(x); syncPool(1); syncPool(2);
    const ro={}; for(const k in S.roster){ const r=S.roster[k]; if(r?.pc&&!S.units.has(r.pc)) ro[k]={...r,pc:null}; } if(Object.keys(ro).length) W.set("roster",ro);
    refreshSmokes(); W.log({kind:"system",actor:"GM",result:"narration",text:"GM clears the board",detail:`${gone.length} units removed${p.keepPCs?"; player soldiers stay":""}`,notes:""}); return OK(); }});
  // add: a lane is kilometres long at 60 m per Movement phase, so the GM can skip the approach: each side holds the flags up
  // to the middle one, gets a FOB (10 supply) and HAB behind its line, and its forces form up a short way from the middle flag.
  // Invasion and Destruction start at the first flag or the first caches; their bases then move up with the objective (40-objectives).
  const FRONT_GAP=[135,135];   // add: form-up distance past the front flag's edge (m), per team; an even split measured best in simulate.js
  def("gm.front",{label:"Start at the front",run:()=>{
    const O=S.obj; if(!objOn()||!(O.chain&&O.chain.length>=2||O.phases||O.hexes?.length)) return NO("Start at the front needs a layer with flags, hexes or caches.");
    const inv=O.type==="Invasion", toward=(a,b,d)=>inMap(alongLine(a,b,d));
    let front, at={}, spots={}, detail;
    if(O.hexes){ const H=O.hexes, open=H.filter(h=>!h.own), goal=open.length?{x:open.reduce((a,h)=>a+h.x,0)/open.length,y:open.reduce((a,h)=>a+h.y,0)/open.length}:center();
      for(const t of [1,2]){ const edge=H.filter(h=>h.own===t&&H.some(o=>o.own!==t&&dist(o,h)<=O.adj)); const h=edge.sort((a,b)=>dist(a,goal)-dist(b,goal))[0]||H.find(x=>x.own===t);
        if(!h) return NO(`${teamTag(t)} holds no hexes.`); at[t]=inMap(h); placeFront(t,toward(h,goal,-Math.min(40,h.r/2)),h.n||"forward"); }
      front={...goal,n:open.length?"the neutral hexes":"the border"}; detail="Each side forms up on its border hex nearest the open ground, with a FOB and HAB"; }
    else if(O.phases){ const c=phaseCentre(O.phase); if(!c) return NO("No caches are in play.");
      front={...c,n:"the caches"}; spots=destructionSpots(O.phase); destructionFront(O.phase); // defenders guard their caches
      detail=`${teamTag(O.attacker)} forms up ${DES_FRONT-60} m from the phase ${O.phase+1} caches; both sides have a FOB and HAB, and they move up with each phase`; }
    else if(inv){ front=O.chain[0]; spots=invasionSpots(-1); invasionFront(-1);
      detail=`${teamTag(1)} forms up ${Math.round(dist(spots[1][0],front))} m from the first flag; both sides have a FOB and HAB, and they move up with each flag taken`; }
    else { const n=O.chain.length, mid=n>=3?Math.floor(n/2):1, own=O.chain.map((_,i)=>i<mid?1:i>mid?2:0);
      W.set("obj",{own,v:own.map(o=>o===1?100:o===2?-100:0)}); front=O.chain[mid]; const holds={1:O.chain[mid-1],2:O.chain[mid+1]||mainOf(2)};
      const lim=Math.min(...[1,2].map(t=>dist(front,holds[t]||mainOf(t)||front)));   // both sides use the shorter side's room, so neither starts closer by geometry
      for(const t of [1,2]){ const h=holds[t]||mainOf(t)||front; at[t]=toward(front,h,Math.min(lim*.6,front.r+FRONT_GAP[t-1]));
        if(holds[t]){ const f=toward(front,h,Math.min(lim-Math.min(40,lim/4),front.r+FRONT_FOB)); placeFront(t,f,dist(f,h)>100?"forward":h.n||"forward"); } }
      detail=`Both sides hold the flags up to ${front.n}, with a FOB and HAB behind their line`; }
    W.set("obj",{front:true});
    for(const t of [1,2]) formUp(t,spots[t]?.length?spots[t]:[at[t]]); // kept player soldiers come along from the last map
    W.log({kind:"system",actor:"GM",result:"narration",text:`The front line is ${front.n}`,detail,notes:""}); // no counts: they'd tell each side the other's strength, hidden units included
    return OK(); }});
  def("gm.scene",{label:"New scene",run:()=>{
    W.set("game",{scene:(S.game.scene||1)+1});
    for(const x of units()) if(x.used&&(x.used.versatile||x.used.ammobag)){ const used={...x.used}; delete used.versatile; delete used.ammobag; W.patch(x,{used}); }
    W.log({kind:"system",actor:"GM",result:"narration",text:`Scene ${S.game.scene} begins`,detail:"Once-per-scene abilities are ready again",notes:""}); return OK(); }});
  def("gm.turn",{label:"Set turn",ps:{round:"i?",phase:"i?"},run:(u,p)=>{
    const round=p.round??S.turn.round, phase=p.phase??S.turn.phase; if(round<1||phase<0||phase>5) return NO("Round 1+ and phase 0–5.");
    W.set("turn",{round,phase,phaseStart:Date.now()});
    W.log({kind:"system",actor:"GM",result:"narration",text:`GM sets round ${round}, ${phaseTeamAt(phase,round)?teamTag(phaseTeamAt(phase,round))+" ":""}${PHASES[phase][0]}`,detail:"",notes:""}); return OK(); }});
  def("gm.clearDead",{label:"Clear the dead",run:()=>{
    const gone=units().filter(x=>(x.kind==="npc"&&x.status==="dead")||(x.kind==="vehicle"&&x.status==="dead"));
    for(const x of gone){ freeSeat(x); W.del(x); } for(const n of [1,2]) if(gone.some(x=>x.pool&&x.team===n)) syncPool(n);
    if(gone.length) W.log({kind:"system",actor:"GM",result:"narration",text:`GM clears ${gone.length} dead NPC${gone.length>1?"s":""} and wrecks`,detail:"",notes:""});
    return OK(gone.length?"":"Nothing to clear."); }});
  def("gm.clearLog",{label:"Clear log",run:()=>{ S.log.length=0; HOOK.log(null); return OK(); }});
  // `id` is the group the GM saw on top: anything that lands in between (a player, the AI, the timer) makes the undo refuse instead of reverting the wrong thing.
  def("gm.undo",{label:"Undo",ps:{id:"s40?"},run:(u,p)=>{
    const top=W.stack[W.stack.length-1]; if(!top) return NO("Nothing to undo.");
    if(p.id&&top.id!==p.id) return NO(`Something else happened first (${top.label}). Nothing was undone; check the log and try again.`);
    const rp=roundPhase(), l=W.undo(); refreshSmokes(); syncLayer(); let notes="";
    if(roundPhase()!==rp){ W.set("turn",{phaseStart:Date.now(),hold:roundPhase()}); notes="The AI and the turn timer wait on this phase until it's advanced or resumed"; } // or they'd advance it again at once
    W.log({kind:"system",actor:"GM",result:"narration",text:`GM undid: ${l}`,detail:"",notes}); return OK(); }});
  def("gm.resume",{label:"Resume",run:()=>S.turn.hold?(W.set("turn",{hold:null,phaseStart:Date.now()}),OK()):NO("Nothing is paused.")});
  def("gm.event",{label:"Random event",run:()=>{
    const ev=S.game.events?.length?S.game.events:EVENTS; const r=die(ev.length);
    W.log({kind:"roll",actor:"GM",result:"crit",text:`Random event: ${ev[r-1]}`,detail:`d${ev.length} [${r}]`,notes:""}); return OK(ev[r-1]); }});
  def("gm.toMain",{label:"Everyone to main",run:()=>{
    let n=0; for(const x of units().filter(o=>(isSoldier(o)||o.kind==="vehicle")&&o.team&&alive(o)&&(o.map===S.game.map||o.kind==="pc"&&!vehOf(o))&&!o.in)){
      const m=baseOf(x.team); if(!m) continue; const q=jit(m,Math.min(40,m.r*.6)); W.patch(x,{x:q.x,y:q.y,map:S.game.map,mv:null}); n++;
      if(x.kind==="vehicle") for(const a of units().filter(o=>o.in===x.id)) W.patch(a,{x:q.x,y:q.y}); }
    if(!n) return NO("No soldiers or vehicles to send back.");
    W.log({kind:"system",actor:"GM",result:"narration",text:"Everyone returns to their main base",detail:`${n} units`,notes:""}); return OK(); }});
  def("gm.roster",{label:"Roster",ps:{uid:"s80",team:"team0"},run:(u,p)=>{
    if(!p.team){ W.set("roster",{[p.uid]:null}); for(const x of units().filter(x=>x.kind==="pc"&&x.owner===p.uid)) W.patch(x,{owner:null}); return OK(); } // the soldier stays with its side, free for it to command
    const pc=units().find(x=>x.kind==="pc"&&x.owner===p.uid);
    if(pc&&pc.team!==p.team){ freeSeat(pc); W.patch(pc,{team:p.team,faction:fac(S.teams[p.team].f),in:null,seat:null}); } // the soldier goes with the player
    W.set("roster",{[p.uid]:{team:p.team,pc:pc?.id||null,ts:Date.now()}}); return OK(); }});
  def("gm.narrate",{label:"Narrate",ps:{text:"s1500"},run:(u,p)=>{ W.log({kind:"system",actor:"Narrator",result:"narration",text:p.text,detail:"",notes:""}); return OK(); }});
  def("gm.purgeV2",{label:"Purge v2 data",run:()=>{
    if(typeof HOST==="undefined"||!HOST.purgeV2) return NO("Only the host's screen can purge v2 data.");
    Promise.resolve().then(()=>HOST.purgeV2()).catch(()=>{});
    W.log({kind:"system",actor:"GM",result:"narration",text:"GM purges the v2 table data",detail:"",notes:""}); return OK(); }});

  /* ---------- validation pipeline (§5.3) ---------- */
  const norm=ctx=>({uid:null,admin:false,ai:false,host:false,team:0,...(ctx||{})});
  function why(T,u,ctx,p){
    if(S.game.over&&!T.admin&&!OVER_OK.includes(T.type)) return "The game is over.";
    if(T.admin&&!ctx.admin) return "Only the GM can do that.";
    if(T.actor&&T.actor!=="opt"&&!u) return "Pick a unit first.";
    if(u&&T.actor){
      if(!kindOk(T.actor,u)) return KIND_MSG[T.actor]||"That unit can't do that.";
      if(!canCommand(ctx,u)) return `You don't command ${label(u)}.`;
      if(!T.anyMap&&u.map!==S.game.map) return `${label(u)} isn't on this map.`;
      const ph=phaseWhy(T.phase,u); if(ph) return ph;
      if(costOf(T,p,u)==="action"){ if(u.acted===roundPhase()) return "That unit already acted this phase.";
        const op=u.kind==="vehicle"&&operator(u); if(op&&op.acted===roundPhase()) return `${label(op)} already acted this phase.`; }
      if(T.role&&!T.role.includes(u.role)) return `Only a ${T.role.map(r=>ROLES[r].name).join(" or ")} can do that.`;
      if(T.vt&&u.vtype!==T.vt) return `Only a ${VEH[T.vt].n} can do that.`;
    }
    return T.pre?T.pre(u,ctx,p)||null:null;
  }
  function phaseWhy(ph,u){
    if(ph==="any"||S.game.freeMove) return null;
    if(ph==="move") return phaseKind()==="move"&&phaseTeam()===u.team?null:`${label(u)} can only do that during ${teamTag(u.team)} Movement.`;
    if(ph==="act") return canActNow(u)?null:`${label(u)} can only do that during ${teamTag(u.team)} Action.`;
    if(ph==="own") return phaseTeam()===u.team?null:`Wait for a ${teamTag(u.team)} phase.`;
    return null;
  }
  const SETUP=new Set(["gm.team","gm.clearLog","gm.clearBoard","gm.spawn","gm.roster","gm.front"]); // board setup never ends a battle
  function endCheck(T){
    const w=winner();
    if(w&&!S.game.over&&!SETUP.has(T.type)){ W.set("game",{over:{...w,round:S.turn.round}});
      W.log({kind:"system",actor:"Game over",result:"crit",text:w.team?`${teamTag(w.team)} wins!`:"The battle ends in a draw.",detail:w.why,notes:`Round ${S.turn.round}`}); }
    else if(!w&&S.game.over&&T.admin){ W.set("game",{over:null}); W.log({kind:"system",actor:"GM",result:"narration",text:"The battle continues",detail:"",notes:""}); }
  }
  const newLogs=top=>{ const out=[]; for(const e of S.log){ if(top&&e.id===top) break; out.push(e); } return out; };
  // A hidden (secret) unit's own lines are GM-only, fog or not: they'd give away where it is.
  function stamp(top,ctx,oid,p,u){ const tt=S.units.get(p.target||p.vehicle)?.team, hid=u?.secret;
    for(const e of newLogs(top)){ e.by=ctx.uid??null; e.oid=oid; if(tt!=null&&e.tt==null) e.tt=tt; if(hid&&(e.team==null||e.team===u.team)) e.secret=true; } }
  function dropLogs(top){ const n=newLogs(top).length; if(n&&(!top||S.log[n]?.id===top)){ S.log.splice(0,n); HOOK.log(null); } }
  function apply(order,ctx){
    ctx=norm(ctx); const o=order&&typeof order==="object"?order:{}; const oid=typeof o.oid==="string"&&o.oid?o.oid.slice(0,40):rid();
    const T=TYPES[o.type]; if(!T) return {ok:false,msg:"Unknown order.",oid};
    let u=null; if(T.actor&&o.actor!=null&&o.actor!==""){ u=S.units.get(String(o.actor))||null; if(!u||(u.secret&&!ctx.admin&&u.team!==ctx.team)) return {ok:false,msg:"That unit isn't there any more.",oid}; }
    const pr=parse(T.ps,o.params,ctx); if(pr.err) return {ok:false,msg:pr.err,oid}; const p=pr.p;
    const w=why(T,u,ctx,p); if(w) return {ok:false,msg:w,oid};
    const top=S.log[0]?.id, nested=!!W.group, grouped=T.type!=="gm.undo"&&!nested;
    if(grouped) W.begin(T.label); const cost=costOf(T,p,u); // before run: toggles price themselves from the state they change
    let r; try{ r=T.run(u,p,ctx)||OK(); }catch(e){ r=NO(`That order failed: ${e&&e.message||e}`); }
    if(!r.ok){ if(grouped){ const g=W.end(); if(g&&g.ops.length) W.undo(); } dropLogs(top); return {ok:false,msg:r.msg||"Refused.",oid}; }
    if(u&&S.units.has(u.id)&&cost==="action"){ W.patch(u,{acted:roundPhase()}); const op=u.kind==="vehicle"&&operator(u); if(op) W.patch(op,{acted:roundPhase()}); } // the crewman who fires or drives it has used his action
    if(T.type!=="gm.undo"&&!r.noEnd) endCheck(T);
    stamp(top,ctx,oid,p,u); if(grouped) W.end();
    const out={ok:true,msg:r.msg||"",oid}; if(r.extra) out.extra=r.extra; if(r.id) out.id=r.id; return out;
  }
  const held=()=>!!S.turn.hold&&S.turn.hold===roundPhase();
  function can(type,u,ctx,params){ const T=TYPES[type]; if(!T) return "Unknown order."; return why(T,T.actor?u||null:null,norm(ctx),params||{}); }

  /* ---------- the Cleanup step (§8.2) ---------- */
  function cleanup(){
    const lines=[], priv=[], R=S.turn.round, own=(u,text)=>priv.push({team:u.team,secret:!!u.secret,text}), here=x=>x.map===S.game.map, sol=()=>units().filter(x=>isSoldier(x)&&here(x)), fresh=new Set();
    for(const u of sol()) if(u.status==="active"&&u.bleeding){ const hp=(u.hp||0)-1;
      if(hp<=0){ const b=u.bleedLeft??3; W.patch(u,{hp:0,status:"downed",bleed:b,bleedLeft:b,stabilized:false,bleeding:false,cover:"none",setup:false,overwatch:false}); fresh.add(u.id); benchCrew(u); own(u,`${label(u)} bleeds out and goes down`); }
      else W.patch(u,{hp}); }
    for(const u of sol()) if(u.status==="downed"&&!u.stabilized&&!fresh.has(u.id)){ const b=(u.bleed??u.bleedLeft??3)-1;
      if(b<=0){ freeSeat(u); killSoldier(u,"bled out"); own(u,`${label(u)} bled out`); } else W.patch(u,{bleed:b,bleedLeft:b}); }
    for(const v of units().filter(x=>x.kind==="vehicle"&&here(x)&&x.status!=="dead"&&vstate(x)==="CRITICAL")){
      const crew=units().filter(s=>isSoldier(s)&&s.in===v.id&&s.status!=="dead"); if(!crew.length) continue;
      own(v,`${label(v)} is burning: ${crew.map(s=>`${label(s)} ${applyDamage(null,s,"1d4",{w:{cls:"explosive"}})}`).join("; ")}`); }
    for(const s of units().filter(x=>isSoldier(x)&&x.in&&x.status==="dead")) W.patch(s,{in:null,seat:null});
    for(const v of units().filter(x=>x.kind==="vehicle")){ const ok=id=>{ const s=S.units.get(id); return !!s&&s.in===v.id; };
      const seats={...(v.seats||{})}; let ch=false; for(const k in seats) if(seats[k]&&!ok(seats[k])){ seats[k]=null; ch=true; }
      const pax=(v.pax||[]).filter(ok); if(ch||pax.length!==(v.pax||[]).length) W.patch(v,{seats,pax}); }
    const dec=S.game.suppDecay??2;
    for(const u of units().filter(here)){ const q={}; if(u.supp>0) q.supp=Math.max(0,u.supp-dec); if(u.auraUsed?.length) q.auraUsed=[]; if(Object.keys(q).length) W.patch(u,q); }
    const smokes=units().filter(x=>x.kind==="marker"&&x.mtype==="smoke"&&(x.until??0)<=R+1); smokes.forEach(x=>W.del(x));
    if(smokes.length){ refreshSmokes(); lines.push(`${smokes.length} smoke cloud${smokes.length>1?"s":""} clear${smokes.length>1?"":"s"}`); }
    for(const n of [1,2]){ const T=S.teams[n], rc=T?.recon||[]; const keep=rc.filter(r=>r.until>=R+1); if(keep.length!==rc.length) W.set("teams",{[n]:{...T,recon:keep}}); }
    for(const r of units().filter(x=>x.kind==="marker"&&x.mtype==="rally"&&here(x))){
      const e=units().find(o=>isSoldier(o)&&o.team&&o.team!==r.team&&!o.secret&&alive(o)&&onMap(o)&&dist(o,r)<=RALLY_OVERRUN); // like habBlocked: a GM-hidden squad doesn't give itself away
      if(e){ W.del(r); own(r,`${label(r)} is overrun`); } }
    for(const h of units().filter(x=>x.kind==="marker"&&x.mtype==="hab"&&here(x)&&habBlocked(x))) own(h,`${label(h)} is contested: no spawns there`);
    returnWrecks((n,text)=>own({team:n},text)); // a side's pool is its own business under fog
    if(S.game.npcRespawn){ const back={};
      for(const u of units().filter(x=>x.kind==="npc"&&x.status==="dead"&&here(x)&&x.team&&S.teams[x.team]?.ctl!=="players"&&R>=(x.deadRound??0)+2)){
        if(res(u.team,"tickets")<=0) continue; freeSeat(u); const pts=spawnPoints(u.team,u.sq), mt=x=>S.units.get(x.id)?.mtype;
        const pt=pts.find(x=>mt(x)==="rally")||pts.find(x=>mt(x)==="hab")||pts[0];
        if(respawn(u,pt?.id).ok){ const k=u.team+(u.secret?"s":""); back[k]=(back[k]||0)+1; } }
      for(const k in back) own({team:parseInt(k),secret:k.endsWith("s")},`${back[k]} soldier${back[k]>1?"s":""} respawn`); }
    objectiveStep(lines);
    return Object.assign([...lines,...priv.map(x=>x.text)],{pub:lines,priv}); // every line, plus the public and the per-team ones apart
  }

  /* ---------- UI helpers ---------- */
  const enemyOf=u=>t=>!!t.team&&t.team!==u.team&&t.status!=="dead"&&(isSoldier(t)||t.kind==="vehicle"||t.kind==="cache")&&(!t.in||!!VEH[vehOf(t)?.vtype]?.open);
  const mateOf=(u,f=()=>true)=>t=>isSoldier(t)&&t.team===u.team&&t.status!=="dead"&&f(t);
  const UIX={
    move:{show:u=>!u.in,range:u=>moveBudgetLeft(u)},
    undoMove:{show:u=>!!(u.mv&&u.mv.r===S.turn.round&&u.mv.p===S.turn.phase&&u.mv.from)},
    cover:{show:u=>!u.in,entries:u=>["none","light","hard"].filter(l=>l!==(u.cover||"none")).map(l=>({label:l==="none"?"Leave cover":`Take ${l} cover`,params:{level:l}}))},
    embark:{show:u=>!u.in,entries:u=>{ const vs=units().filter(v=>v.kind==="vehicle"&&v.team===u.team&&v.status!=="dead"&&v.map===u.map&&dist(u,v)<=ZONE);
      return vs.length?vs.map(v=>({label:`Board ${label(v)}`,params:{vehicle:v.id}})):[{label:"Board vehicle",params:{},why:`No friendly vehicle within ${ZONE} m.`}]; }},
    seat:{show:u=>!!u.in}, disembark:{show:u=>!!u.in,tgt:u=>VEH[vehOf(u)?.vtype]?.air?"point":"none"},
    bail:{show:v=>units().some(x=>x.in===v.id)},
    drag:{show:u=>!u.in,filter:u=>mateOf(u,t=>t.status==="downed"&&!t.in),range:()=>ZONE},
    attack:{filter:u=>enemyOf(u),entries:u=>{
      if(isSoldier(u)) return Object.keys(ROLES[u.role]?.items||{}).filter(k=>SOLDIER_W.includes(k)).map(k=>{ const n=u.ammo?.[k]??0;
        return {label:`Fire ${WEAPONS[k].n} (${n})`,params:{weapon:k},why:!(n>0)?"Out of ammo.":k==="hat"&&u.needReload?"Reload the HAT launcher first.":null,range:WEAPONS[k].rng*ZONE*2}; });
      const V=VEH[u.vtype]; const out=V.w.map((w,i)=>{ const n=u.vammo?.[i]??0;
        return {label:`${w.n} (${n})`,params:{weapon:i},why:!(n>0)?"Out of ammo.":w.once&&u.mainShot===S.turn.round?"The main gun fires once per round.":V.oneWeapon&&u.weaponRound?.r===S.turn.round&&u.weaponRound.i!==i?"One weapon system per round.":null,range:w.rng*ZONE*2}; });
      if(V.dual&&V.w.length>1) out.push({label:`${V.w[0].n} + ${V.w[1].n} (two targets)`,params:{weapon:0,weapon2:1},pick2:true,why:!(u.vammo?.[0]>0&&u.vammo?.[1]>0)?"Out of ammo.":null,range:V.w[0].rng*ZONE*2});
      return out; }},
    suppress:{range:()=>WEAPONS.autorifle.rng*ZONE},
    throw:{entries:u=>THROWN.filter(k=>k in (ROLES[u.role]?.items||{})).map(k=>({label:`${k==="glsmoke"?"Launch":"Throw"} ${WEAPONS[k].n} (${u.ammo?.[k]??0})`,params:{item:k},why:u.ammo?.[k]>0?null:"None left.",range:WEAPONS[k].rng*ZONE}))},
    setup:{entries:u=>[{label:u.setup?"Pack up bipod":"Deploy bipod",params:{on:!u.setup}}]},
    overwatch:{entries:u=>[{label:u.overwatch?"Cancel overwatch":"Overwatch",params:{on:!u.overwatch}}]},
    callout:{filter:u=>enemyOf(u)},
    vsmoke:{show:v=>!!VEH[v.vtype].smoke}, command:{show:v=>VEH[v.vtype].crew>=3||!!v.autoCrew},
    bandage:{filter:u=>mateOf(u),range:()=>ZONE}, revive:{filter:u=>mateOf(u,t=>t.status==="downed"),range:()=>ZONE}, medkit:{filter:u=>mateOf(u,t=>t.status==="active"),range:()=>ZONE},
    giveup:{show:u=>u.status==="downed"},
    respawn:{show:u=>u.status==="dead",entries:u=>{ const pts=spawnPoints(u.team,u.sq); return pts.length?pts.map(x=>({label:`Respawn: ${x.n}`,params:{point:x.id}})):[{label:"Respawn",params:{},why:"Your team has no spawn point."}]; }},
    resupply:{show:u=>isSoldier(u)?u.role==="rifle":u.vtype==="truck",tgt:u=>isSoldier(u)?"unit":"none",filter:u=>mateOf(u,t=>t.status==="active"),range:()=>ZONE},
    rearm:{}, loadSupply:{},
    repair:{filter:u=>t=>t.kind==="vehicle"&&t.team===u.team&&t.status!=="dead",range:()=>ZONE},
    build:{show:u=>!u.in,entries:u=>Object.entries(BUILD).filter(([k])=>u.role==="eng"||k==="crate").map(([k,B])=>({label:`Build ${B.n.split(" (")[0]} (${B.cost} supply)`,params:{kind:k},range:20}))},
    fortify:{filter:u=>mateOf(u,t=>t.status==="active"&&!t.in),range:()=>ZONE},
    mine:{range:()=>ZONE},
    c4:{filter:u=>t=>t.id!==u.id&&t.status!=="dead"&&(t.kind==="vehicle"||t.kind==="cache"||(t.kind==="marker"&&["fob","hab","crate","sandbags","rally"].includes(t.mtype))),range:()=>ZONE},
    aura:{}, rally:{range:()=>RALLY_RANGE},
    support:{entries:u=>assetsOf(u.team).map((a,i)=>{ const c=assetCost(a,u.team); return {label:`${a} (${c} CP)`,params:{asset:i},why:res(u.team,"cp")<c?"Not enough Command Points.":null}; })},
    check:{}, editpc:{}, reroll:{},
  };
  function actionsFor(u,ctx){
    if(!u) return []; ctx=norm(ctx); const out=[];
    for(const type in UIX){ const T=TYPES[type], X=UIX[type];
      if(!kindOk(T.actor,u)||(T.role&&!T.role.includes(u.role))||(T.vt&&u.vtype!==T.vt)) continue;
      if(isSoldier(u)&&u.status!=="active"&&!T.anyStatus) continue;
      if(u.kind==="vehicle"&&u.status==="dead") continue;
      if(X.show&&!X.show(u)) continue;
      const es=X.entries?X.entries(u,ctx):[{label:T.label,params:{}}];
      for(const e of es){ const params=e.params||{};
        const a={type,label:e.label||T.label,target:X.tgt?X.tgt(u):T.tgt,free:costOf(T,params,u)!=="action",why:can(type,u,ctx,params)||e.why||null,params};
        if(X.filter) a.filter=X.filter(u); const rg=e.range??X.range?.(u); if(rg!=null) a.range=rg; if(e.pick2) a.pick2=true;
        out.push(a); } }
    return out;
  }

  return {
    TYPES, apply, can, actionsFor, cleanup,
    ctx:(uid,admin)=>({uid:uid??null,admin:!!admin,ai:false,host:!!(S.isHost&&uid!=null&&uid===S.me?.id),team:S.roster?.[uid]?.team||0}),
    advance:ctx=>apply({type:"phase",params:{from:roundPhase()}},ctx),
    canAdvance:ctx=>!advWhy(norm(ctx)),
    timerLeft(now=Date.now()){ const s=+S.game.turnSeconds||0; if(!s||!S.turn.phaseStart||S.game.over||held()) return null; return Math.max(0,Math.ceil(s-(now-S.turn.phaseStart)/1000)); },
    assets:assetsOf, assetCost, RALLY_OVERRUN, held,
  };
})();
