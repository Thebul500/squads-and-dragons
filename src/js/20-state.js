/* ============================== ENGINE STATE ==============================
 * S holds the game. On the host it is authoritative; on other screens it is the projection the host published.
 * Every change goes through W so it can be persisted (W.sink), redrawn (HOOK) and undone (W.undo).
 */
const S = {
  units:new Map(), game:clone(DEFAULTS.game), turn:clone(DEFAULTS.turn), teams:clone(DEFAULTS.teams), obj:clone(DEFAULTS.obj), roster:{},
  ledger:[], log:[], layer:null, me:{id:null,isDM:false}, isHost:false, local:false, layerIndex:null, unitsData:null,
};
const HOOK = {unit(){}, gone(){}, doc(){}, log(){}};
const W = {
  sink:null, group:null, stack:[], replaying:false,
  begin(label){ this.group={id:Date.now().toString(36)+"."+(this.n=(this.n||0)+1),label,ops:[],ts:Date.now()}; },
  end(){ const g=this.group; this.group=null; if(g&&g.ops.length){ this.stack.push(g); if(this.stack.length>20) this.stack.shift(); } return g; },
  rec(op){ if(this.group&&!this.replaying) this.group.ops.push(op); },
  patch(u,patch){
    if(!u||!patch) return u; const before={}; let changed=false;
    for(const k in patch){ const nv=patch[k]; if(JSON.stringify(u[k]??null)===JSON.stringify(nv??null)) continue; before[k]=u[k]===undefined?null:clone(u[k]); u[k]=nv===undefined?null:clone(nv); changed=true; }
    if(!changed) return u; const applied={}; for(const k in before) applied[k]=u[k];
    this.rec({t:"patch",id:u.id,before}); this.sink?.unit(u.id,u,applied); HOOK.unit(u); return u;
  },
  add(u){ S.units.set(u.id,u); this.rec({t:"add",id:u.id}); this.sink?.unit(u.id,u,null); HOOK.unit(u); return u; },
  del(u){ if(!u||!S.units.has(u.id)) return; S.units.delete(u.id); this.rec({t:"del",u:clone(u)}); this.sink?.unit(u.id,null,null); HOOK.gone(u); },
  set(key,patch){ const tgt=S[key]; const before={}; for(const k in patch){ before[k]=tgt[k]===undefined?null:clone(tgt[k]); tgt[k]=clone(patch[k]); }
    this.rec({t:"set",key,before}); this.sink?.doc(key,tgt,patch); HOOK.doc(key); },
  ledger(team,res,delta,why){ if(!team||!delta) return null; const e={id:rid(),team:+team,res,delta,why:why||"",epoch:S.teams[team]?.epoch||1,ts:Date.now(),round:S.turn.round};
    S.ledger.push(e); this.rec({t:"ledger",id:e.id}); this.sink?.ledger(e,true); HOOK.doc("ledger"); return e; },
  log(entry){ const e={id:rid(),ts:Date.now(),round:S.turn.round,...entry}; S.log.unshift(e); if(S.log.length>300) S.log.length=300; this.sink?.log(e); HOOK.log(e); return e; },
  undo(){
    const g=this.stack.pop(); if(!g) return null; this.replaying=true;
    try{ for(const op of g.ops.slice().reverse()){
      if(op.t==="patch"){ const u=S.units.get(op.id); if(u) this.patch(u,op.before); }
      else if(op.t==="add"){ const u=S.units.get(op.id); if(u) this.del(u); }
      else if(op.t==="del"){ this.add(op.u); }
      else if(op.t==="set"){ this.set(op.key,op.before); }
      else if(op.t==="ledger"){ const i=S.ledger.findIndex(e=>e.id===op.id); if(i>=0){ const [e]=S.ledger.splice(i,1); this.sink?.ledger(e,false); HOOK.doc("ledger"); } }
    } } finally { this.replaying=false; }
    return g.label;
  },
};
/* ---------- team resources (ledger: start value + every change, race-free) ---------- */
function res(team,k){ const T=S.teams[team]; if(!T) return 0; const ep=T.epoch||1;
  return (T.start?.[k]??0)+S.ledger.reduce((a,e)=>a+(+e.team===+team&&e.res===k&&(e.epoch||1)===ep?e.delta:0),0); }
const teamTag = n => n?`Team ${n} (${fac(S.teams[n]?.f)})`:"Neutral";
const other = n => n===1?2:1;
/* ---------- units ---------- */
const isSoldier = u => !!u&&(u.kind==="pc"||u.kind==="npc");
const alive = u => !!u&&(!u.status||u.status==="active");
const aboard = u => !!u?.in;
const vehOf = u => u?.in?S.units.get(u.in):null;
const onMap = u => !!u&&u.map===S.game.map&&!u.in;
const posOf = u => { const v=vehOf(u); return v?{x:v.x,y:v.y}:{x:u.x,y:u.y}; };
function label(u){ if(!u) return "Unit"; return u.name||(u.kind==="npc"?ROLES[u.role]?.name||TIERS[u.tier]?.name:u.kind==="vehicle"?VEH[u.vtype]?.n:u.kind==="cache"?"Weapons cache":MARKERS[u.mtype]?.[0])||"Unit"; }
function abbr(u){ if(isSoldier(u)) return ROLES[u.role]?.abbr||"?"; if(u.kind==="vehicle") return ({truck:"TRK",light:"LUV",tech:"TEC",apc:"APC",ifv:"IFV",mbt:"MBT",heli:"HEL",aheli:"AH",td:"ATG",spa:"ART"})[u.vtype]||"VEH"; if(u.kind==="cache") return "CCH"; return MARKERS[u.mtype]?.[1]||"•"; }
function statScore(u,k){ if(u.kind==="pc") return u.stats?.[k]??10; return REC[u.role||"rifle"]?.[k]??10; }
function roleBonus(u,k,scope){ const rb=ROLES[u.role]?.rb; return rb&&rb.stat===k&&(rb.scope==="all"||rb.scope===scope)?1:0; }
function statBonus(u,k,scope){
  if(isSoldier(u)) return mod(statScore(u,k))+roleBonus(u,k,scope)+(u.kind==="npc"?(TIERS[u.tier]?.lvl||0):0);
  if(u.kind==="vehicle") return 2; return 0;
}
const gritMod = u => u.kind==="vehicle"?2:statBonus(u,"GRT","suppression");
const isSuppressed = u => (u.supp||0)>Math.max(0,gritMod(u)); // no points, no suppression, whatever the Grit modifier
function maxHpFor(u){ if(u.kind==="pc") return clamp(u.stats?.GRT||12,8,14); if(u.kind==="npc") return TIERS[u.tier]?.hp||6; return u.maxHp; }
function coverBonus(u){ return u.cover==="hard"?4:u.cover==="light"?2:0; }
function defense(u,{ignoreCover}={}){
  if(u.kind==="vehicle") return VEH[u.vtype].def;
  if(u.kind==="cache") return 8;
  if(!isSoldier(u)) return 10;
  const v=vehOf(u); if(v){ if(VEH[v.vtype].armored) return 10+mod(statScore(u,"MOB"))+INF_ARMOR+4; }
  return 10+mod(statScore(u,"MOB"))+INF_ARMOR+(ignoreCover?0:coverBonus(u));
}
function vstate(u){ if(u.kind!=="vehicle"||!u.maxHp) return "OPERATIONAL"; if(u.status==="dead") return "DESTROYED"; const f=u.hp/u.maxHp; return f<=.25?"CRITICAL":f<=.5?"DAMAGED":"OPERATIONAL"; }
function moveLimit(u){ if(u.kind==="vehicle"){ const v=VEH[u.vtype]; const st=vstate(u); return v.spd*ZONE*(st==="DAMAGED"||st==="CRITICAL"?.5:1); } return MOVE_ZONES*ZONE; }
// add: initiative alternates, Team 1 first in odd rounds and Team 2 in even ones (a fixed order won ~14 points more for Team 1 in simulate.js)
const phaseTeamAt = (ph,r=S.turn.round) => { const t=PHASES[ph]?.[2]||0; return t&&r%2===0?3-t:t; };
const phaseTeam = () => phaseTeamAt(S.turn.phase);
const phaseKind = () => PHASES[S.turn.phase]?.[3]||"";
const roundPhase = () => `${S.turn.round}:${S.turn.phase}`;
function teamSoldiers(n){ return [...S.units.values()].filter(u=>isSoldier(u)&&u.team===n&&u.status!=="dead"); }
function unitData(n){ return S.unitsData?.[S.teams[n]?.u]||null; }
function hasChar(n,c){ return (unitData(n)?.c||[]).includes(c); }
function mainOf(team){ const L=S.layer; if(!L||S.obj.layer!==L.id) return null; return Object.values(L.mains||{}).find(m=>m.team===team)||null; }
function newLoadout(role){ const it=clone(ROLES[role]?.items||{}); return it; }
