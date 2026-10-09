/* ============================== AI: plays a team through the same orders as players ==============================
 * Sees only what its team has spotted (45-vision) plus a short memory of last-seen positions, and reads enemy units
 * only through the redacted fields a player's projection carries. Never writes state: every choice is an order.
 * Deterministic for a seeded RNG (units are taken in insertion order; RNG only rotates candidate rings).
 */
const AI = (()=>{
  const COHESION = 55;          // add: squad members end their moves within this of their SL (m)
  const FORM_R = 26;            // add: formation ring around the SL (m), wide enough that one 25 m strike can't take the whole squad
  const SPREAD = 12, SPREAD_W = 1.5;   // add: score penalty per friendly soldier within SPREAD m of a point
  const MEM_ROUNDS = 2;         // add: last-seen positions are kept this many rounds
  const FLANK_DEG = 90;         // add: flank bearing offset from the main friendly contact (flankedBy needs 90°, contract floor 60°)
  const FLANK_START = 350;      // add: attack squads swing to the flank inside this distance of the goal (m)
  const FLANK_STAND = 110;      // add: flank waypoint distance from the goal (m)
  const FLANK_ON = 35;          // add: within this many degrees of the flank bearing, assault straight in
  const CANDS = 8;              // add: candidate points scored per move
  const EXPO_ATK = 2.5, EXPO_DEF = 5, EXPO_VEH = 8;   // add: score per known enemy with line of sight to a point
  const ASSAULT_R = 250, EXPO_ASSAULT = 1;              // add: attack squads this close to their goal commit to it and weigh exposure less
  const STALL_ROUNDS = 2;       // add: an attack squad that hasn't gained 20 m on its goal in this many rounds goes in regardless of exposure
  const SHOOT_BONUS = 3;        // add: score bonus for a point with a shot on a known enemy
  const THREAT_INF = 250, THREAT_VEH = 400;            // add: reach of a known enemy soldier / vehicle (m)
  const CLUSTER = 15;           // add: AR suppression and frag cluster radius (m), as the sheet's zone + adjacent
  const STRIKE_CLUSTER = 20, STRIKE_N = 3, STRIKE_SAFE = 45;   // add: support strike cluster radius (the strike radius), size, friendly safety (m)
  const RALLY_MIN = 150, RALLY_MAX = 450;               // add: SL drops the rally when the goal is this far ahead (m)
  const VEH_STAND = .5;         // add: armed vehicles hold at this fraction of their longest weapon range from the goal
  const DROP_DIST = 150;        // add: transports unload this far short of the goal (m)
  const UNLOAD_AT = 250;        // add: passengers get out within this of their squad's goal (m)
  const MINE_OUT = 30;          // add: mines go this far past the flag radius toward the enemy main (m)
  const FOB_SPACE = 600;        // add: no new FOB when a friendly one is this close to the engineer (m)
  const RESPAWN_TICKETS = 2;    // add: AI soldiers respawn only while tickets stay above this
  const SEARCH_HIT = 30;        // add: a Destruction search point counts as swept within this (m)
  const HUNT_R = 150;           // add: defenders seen within this of a cache zone's centre (or inside it) draw the search there (m)
  const DEF_SHARE = 1/3;        // add: share of squads on defense when there is both something to take and something to hold
  const DEFAULT_CA = ["Artillery barrage","Recon drone"];

  const api = {mem:{}};
  let seq = 0, ranRp = "";
  const RED = ["id","kind","team","map","x","y","in","role","tier","vtype","mtype","status","cover","name","sq","ft","heading","r","until","faction"];

  /* ---------- geometry ---------- */
  const off = (p,b,d) => ({x:p.x+Math.sin(b*Math.PI/180)*d, y:p.y-Math.cos(b*Math.PI/180)*d});
  const toward = (a,b,d) => { const L=dist(a,b); if(L<1e-6) return {x:a.x,y:a.y}; const k=Math.min(1,Math.max(0,d)/L); return {x:a.x+(b.x-a.x)*k,y:a.y+(b.y-a.y)*k}; };
  const inMap = p => { const m=curMapMeta(S.game.map); return {x:clamp(p.x,1,m.w-1),y:clamp(p.y,1,m.h-1)}; };
  const rnd = p => ({x:Math.round(p.x),y:Math.round(p.y)});
  const ctr = a => ({x:a.reduce((s,p)=>s+p.x,0)/a.length,y:a.reduce((s,p)=>s+p.y,0)/a.length});
  const nearest = (p,a) => { let b=null,bd=Infinity; for(const o of a){ const d=dist(p,o); if(d<bd){bd=d;b=o;} } return b; };
  const hitP = (need,adv,dis) => { const p=clamp((21-need)/20,.05,.95); const n=(adv?1:0)-(dis?1:0); return n>0?1-(1-p)**2:n<0?p*p:p; };
  const ord = (type,actor,params={}) => ({type,actor:actor?actor.id:null,params});

  /* ---------- who the AI commands ---------- */
  function controlled(u,team){
    if(!u||u.team!==team||u.owner||u.map!==S.game.map) return false;
    if(isSoldier(u)) return !(u.in&&u.seat&&u.seat!=="pax");   // crew act through their vehicle
    if(u.kind!=="vehicle"||u.status==="dead") return false;
    return !Object.values(u.seats||{}).some(id=>S.units.get(id)?.owner);
  }
  const canDrive = v => !!(crewIn(v,"driver")||v.autoCrew);
  const canGun = v => !!(crewIn(v,"gunner")||v.autoCrew);

  /* ---------- memory and knowledge ---------- */
  function tm(team){
    const M=api.mem[team]||(api.mem[team]={lastSeen:{},roles:{},goals:{},visited:{},prog:{},key:null,round:0});
    const key=`${S.game.map}|${S.obj?.type||""}|${S.obj?.layer||""}|${S.obj?.lane||""}`;
    if(M.key!==key||S.turn.round<M.round){ M.lastSeen={}; M.roles={}; M.goals={}; M.visited={}; M.prog={}; M.key=key; }
    M.round=S.turn.round; return M;
  }
  // With fog off a player sees every non-secret enemy on the map, so the AI does too; with fog on, only what its team spots.
  function seenBy(team){ if(S.game.fog) return spottedBy(team);
    return new Set(visibleUnits(team).filter(e=>e.team&&e.team!==team&&e.map===S.game.map&&!e.in&&(e.status!=="dead"||e.kind==="vehicle")).map(e=>e.id)); }
  function red(e,team){ const o={}; for(const k of RED) if(e[k]!==undefined) o[k]=e[k]; o.round=S.turn.round; if((e.calledBy||{})[team]===S.turn.round) o.called=true; return o; }
  /** Refresh last-seen memory from what the team spots now; forget positions a friendly can see are empty. */
  function observe(team){
    const M=tm(team); const seen=seenBy(team);
    for(const id of seen){ const e=S.units.get(id); if(e&&!e.secret) M.lastSeen[id]=red(e,team); }
    const vs=viewersOf(team);
    for(const id of Object.keys(M.lastSeen)){ if(seen.has(id)) continue; const m=M.lastSeen[id];
      if(S.turn.round-m.round>MEM_ROUNDS||m.map!==S.game.map||vs.some(v=>dist(v,m)<=spotRange(v,m)*.8&&lineOfSight(v,m).clear)) delete M.lastSeen[id]; }
    return seen;
  }
  function known(team){
    const M=tm(team); const out=[], ids=new Set();
    for(const id of seenBy(team)){ const e=S.units.get(id); if(!e||e.secret) continue; out.push({...red(e,team),fresh:true}); ids.add(id); }
    for(const id in M.lastSeen){ const m=M.lastSeen[id]; if(ids.has(id)||S.turn.round-m.round>MEM_ROUNDS||m.map!==S.game.map) continue; out.push({...m,fresh:false}); }
    return out;
  }

  /* ---------- the picture: knowledge, goals, squads ---------- */
  function scan(team){
    const en=other(team); const K=known(team);
    const foes=K.filter(e=>(isSoldier(e)||e.kind==="vehicle")&&e.status!=="dead");
    const C={team,en,K,foes,
      threats:foes.filter(e=>e.status!=="downed"),
      fresh:foes.filter(e=>e.fresh),
      caches:K.filter(e=>e.kind==="cache"&&e.status!=="dead"),
      mines:K.filter(e=>e.kind==="marker"&&e.mtype==="mine"),
      fobsE:K.filter(e=>e.kind==="marker"&&e.mtype==="fob"),
      own:[...S.units.values()].filter(u=>u.team===team&&u.map===S.game.map),
      home:mainOf(team), away:mainOf(en)};
    C.goals=goalsFor(C); return C;
  }
  function ourSide(g,C){ if(C.home) return bearing(g,C.home); const s=C.own.filter(o=>isSoldier(o)&&alive(o)); return s.length?bearing(g,ctr(s.map(posOf))):180; }
  function enemySide(g,C){ const t=nearest(g,C.threats); if(t&&dist(t,g)<=600) return bearing(g,t); if(C.away) return bearing(g,C.away); return (ourSide(g,C)+180)%360; }
  function goalsFor(C){
    const O=S.obj, team=C.team, out=[];
    if(objOn()&&O.chain){ const act=activeFlags();
      for(const k of Object.keys(act)){ const i=+k, z=O.chain[i]; if(!z) continue;
        const kind=act[k].includes(team)?"attack":O.own[i]===team?"defend":null; if(kind) out.push({key:"f"+i,x:z.x,y:z.y,r:z.r,n:z.n,kind}); } }
    else if(objOn()&&O.hexes){ O.hexes.forEach((h,i)=>{
      if(hexCapturable(i,team)) out.push({key:"h"+i,x:h.x,y:h.y,r:h.r,n:h.n,kind:"attack"});
      else if(h.own===team&&hexCapturable(i,C.en)) out.push({key:"h"+i,x:h.x,y:h.y,r:h.r,n:h.n,kind:"defend"}); }); }
    else if(objOn()&&O.type==="Destruction"&&O.phases){
      if(team===O.defender){ for(const c of C.own) if(c.kind==="cache"&&c.status!=="dead"&&c.phase===O.phase) out.push({key:"c"+c.id,x:c.x,y:c.y,r:40,n:label(c),kind:"defend"}); }
      else if(C.caches.length){ for(const c of C.caches) out.push({key:"c"+c.id,x:c.x,y:c.y,r:25,n:label(c),kind:"attack",cache:c.id}); }
      else { const polys=[], seen=new Set(), ph=O.phases[O.phase]||[], dead=[...S.units.values()].filter(x=>x.kind==="cache"&&x.phase===O.phase&&x.status==="dead"&&x.map===S.game.map);
        const done=k=>ph.every(c=>JSON.stringify(c.poly)!==k||dead.some(d=>dist(d,c)<=2)); // every cache there is destroyed: nothing left to find
        ph.forEach(c=>{ const k=JSON.stringify(c.poly); if(!seen.has(k)){ seen.add(k); if(!done(k)) polys.push({poly:c.poly,i:seen.size-1}); } });
        polys.forEach(({poly,i})=>{ const pts=poly.map(([x,y])=>({x,y})); const m=ctr(pts);
          const near=C.foes.filter(e=>isSoldier(e)&&(pointInPoly(e,poly)||dist(e,m)<=HUNT_R)); // the defenders guard their caches: search where they are
          if(near.length) out.push({key:`p${O.phase}-${i}-e`,...ctr(near),r:SEARCH_HIT,kind:"attack",search:true,hot:true});
          out.push({key:`p${O.phase}-${i}`,...m,r:SEARCH_HIT,kind:"attack",search:true});
          pts.forEach((v,j)=>out.push({key:`p${O.phase}-${i}-${j}`,...toward(v,m,dist(v,m)*.35),r:SEARCH_HIT,kind:"attack",search:true})); }); }
    }
    if(!objOn()) for(const m of S.units.values()) if(m.kind==="marker"&&m.mtype==="obj"&&m.map===S.game.map&&!m.secret&&(!m.team||m.team===team)) out.push({key:"o"+m.id,x:m.x,y:m.y,r:m.r||40,n:label(m),kind:"attack"});
    if(!out.length&&C.threats.length){ const p=C.own.filter(o=>isSoldier(o)&&alive(o)); const a=p.length?ctr(p.map(posOf)):C.threats[0];
      const t=nearest(a,C.threats); const near=C.threats.filter(e=>dist(e,t)<=80); out.push({key:"e",...ctr(near),r:40,kind:"attack"}); }
    if(!out.length&&!objOn()){ const b=baseOf(C.en); if(b) out.push({key:"b",x:b.x,y:b.y,r:Math.max(40,b.r||0),kind:"attack"}); } // nothing in sight: go and find them where they deployed
    return out;
  }
  function squads(team){
    const m=new Map();
    for(const u of S.units.values()){ if(!controlled(u,team)||!isSoldier(u)||u.status==="dead") continue; const k=u.sq||0; if(!m.has(k)) m.set(k,[]); m.get(k).push(u); }
    return [...m.entries()].sort((a,b)=>String(a[0]).localeCompare(String(b[0]),undefined,{numeric:true})).map(([sq,units])=>{
      const act=units.filter(alive); return {sq,units,lead:act.find(x=>x.role==="sl")||act.find(x=>!x.in)||act[0]||null}; });
  }
  const anchorOf = s => s?.lead?posOf(S.units.get(s.lead.id)||s.lead):null;
  /** Attack/defend split and a goal per squad. Sticky: a squad keeps its goal while it is still valid. */
  function assign(team,C){
    const M=tm(team); const sqs=squads(team); const roles={}, goals={}, by={};
    for(const s of sqs) by[s.sq]=s;
    // sweep: mark reached search points, recycle when every point is swept
    for(const s of sqs){ const a=anchorOf(s); if(!a) continue; for(const g of C.goals) if(g.search&&!g.hot&&dist(a,g)<=SEARCH_HIT) M.visited[g.key]=1; }
    let atk=C.goals.filter(g=>g.kind==="attack"&&!(g.search&&M.visited[g.key])); const def=C.goals.filter(g=>g.kind==="defend");
    if(!atk.length&&C.goals.some(g=>g.search)){ M.visited={}; atk=C.goals.filter(g=>g.kind==="attack"); }
    const live=sqs.filter(s=>s.lead);
    const threatened=g=>C.threats.some(e=>dist(e,g)<=g.r+200);
    let nDef=0; if(!atk.length) nDef=live.length; else if(def.length) nDef=live.length>=2?Math.max(1,Math.round(live.length*DEF_SHARE)):(def.some(threatened)?1:0);
    const dmin=s=>{ const a=anchorOf(s); return def.length?Math.min(...def.map(g=>dist(a,g))):Infinity; };
    const ranked=[...live].sort((a,b)=>(M.roles[b.sq]==="defend")-(M.roles[a.sq]==="defend")||dmin(a)-dmin(b));
    const defs=new Set(ranked.slice(0,nDef).map(s=>s.sq));
    const defOrder=[...def].sort((a,b)=>threatened(b)-threatened(a)||(C.away?dist(a,C.away)-dist(b,C.away):0));
    const taken={};
    for(const s of live){ const a=anchorOf(s); const isDef=defs.has(s.sq); const pool=isDef?defOrder:atk; if(!pool.length){ roles[s.sq]="hold"; continue; }
      roles[s.sq]=isDef?"defend":"attack";
      const hot=isDef?[]:pool.filter(x=>x.hot); let g=pool.find(x=>x.key===M.goals[s.sq]); if(g&&hot.length&&!g.hot) g=null;
      if(!g){ const base=hot.length?hot:pool, free=base.filter(x=>!taken[x.key]); const from=free.length?free:base;
        g=isDef?from[0]:from.reduce((b,x)=>dist(a,x)<dist(a,b)?x:b,from[0]); }
      taken[g.key]=(taken[g.key]||0)+1; goals[s.sq]=g; }
    M.roles=roles; M.goals=Object.fromEntries(Object.entries(goals).map(([k,g])=>[k,g.key]));
    return {roles,goals,by,rp:roundPhase()};
  }

  /* ---------- scoring points ---------- */
  function atReach(e){ // [range vs vehicles, isAT]
    if(isSoldier(e)) return e.role==="lat"||e.role==="hat"?[WEAPONS[e.role].rng*ZONE,true]:[THREAT_INF,false];
    const V=VEH[e.vtype]; if(!V) return [THREAT_VEH,false]; let r=0;
    for(const w of V.w) if(w.ap||avgDice(w.dmg)>=13) r=Math.max(r,w.rng*ZONE);
    return r?[r,true]:[THREAT_VEH,false];
  }
  function exposure(u,c,C){
    const veh=u.kind==="vehicle"; const eye=veh?eyeHeight(u):1.7; let n=0, shot=0;
    const myR=veh?Math.max(0,...VEH[u.vtype].w.map(w=>w.rng*ZONE)):(WEAPONS[ROLES[u.role]?.primary]?.rng||0)*ZONE;
    for(const e of C.threats){ const d=dist(e,c);
      let reach, wt=1;
      if(veh){ const [r,at]=atReach(e); reach=r; if(!at){ wt=.25; reach=Math.min(r,THREAT_INF); } }
      else reach=e.kind==="vehicle"?THREAT_VEH:THREAT_INF;
      const inMine=d<=myR&&e.fresh;
      if(d>reach&&!inMine) continue;
      if(!lineOfSight(e,c,{eyeB:eye}).clear) continue;
      if(d<=reach) n+=wt; if(inMine) shot=1; }
    return {n,shot};
  }
  /** Least exposure: score the step point, the current spot and a ring of candidates; lower is better. */
  function pickPoint(u,D,C,{anchor=null,leash=COHESION,expo=EXPO_ATK}={}){
    const p=posOf(u); const B=moveBudgetLeft(u); if(B<=1) return null;
    const veh=u.kind==="vehicle"; const T=toward(p,D,Math.min(B*.98,dist(p,D)));
    const ring=Math.max(6,Math.min(25,B*.35)); const rot=RNG()*360;
    const raw=[{...p,stay:true},T]; for(let i=0;i<CANDS;i++) raw.push(off(T,rot+i*360/CANDS,ring));
    const mk=c=>{ let q=inMap(c); if(dist(p,q)>B*.98) q=toward(p,q,B*.98); return c.stay?{...p,stay:true}:q; };
    const ok=(c,lead)=>(!lead||dist(c,lead)<=leash)&&(!veh||C.mines.every(m=>dist(m,c)>ZONE*1.5))&&!(C.away&&dist(c,C.away)<C.away.r+30);
    let cands=raw.map(mk).filter(c=>ok(c,anchor)); if(!cands.length) cands=raw.map(mk).filter(c=>ok(c,null)); if(!cands.length) return null;
    const crowd=c=>(C.own.some(o=>o.id!==u.id&&!o.in&&o.kind==="vehicle"&&o.status!=="dead"&&dist(o,c)<4)?1:0)+(veh?0:SPREAD_W*C.own.filter(o=>o.id!==u.id&&isSoldier(o)&&!o.in&&alive(o)&&dist(posOf(o),c)<SPREAD).length);
    const eT=elevation(T.x,T.y); let best=null, bs=Infinity;
    for(const c of cands){ const x=exposure(u,c,C);
      const s=expo*x.n-(x.shot&&!veh?SHOOT_BONUS:0)+dist(c,D)/10-(elevation(c.x,c.y)-eT)*.1+crowd(c)+(c.stay&&u.setup?-2:0);
      if(s<bs-1e-9){ bs=s; best=c; } }
    if(!best||best.stay||dist(best,p)<2) return null;
    return rnd(best);
  }

  /* ---------- movement ---------- */
  function leadDest(u,C,A,g,role){
    const p=posOf(u); if(!g) return p;
    if(role==="defend") return off(g,enemySide(g,C),g.r*.35);
    if(g.search||g.cache) return g;
    if(dist(p,g)>FLANK_START||!C.threats.some(e=>dist(e,g)<=g.r+150)) return g;
    const mates=new Set((A.by[u.sq||0]?.units||[]).map(x=>x.id));
    const contact=C.own.filter(o=>!mates.has(o.id)&&!o.in&&dist(o,g)<=FLANK_START&&((isSoldier(o)&&alive(o))||(o.kind==="vehicle"&&o.status!=="dead")));
    if(!contact.length) return g;
    const b0=bearing(g,ctr(contact)), bp=bearing(g,p);
    const fb=[(b0+FLANK_DEG)%360,(b0+360-FLANK_DEG)%360].sort((a,b)=>angDiff(a,bp)-angDiff(b,bp))[0];
    return angDiff(bp,fb)<=FLANK_ON?g:off(g,fb,Math.max(g.r,FLANK_STAND));
  }
  function minePoint(g,C){ if(!g||!C.away) return null; const mp=inMap(off(g,bearing(g,C.away),g.r+MINE_OUT));
    return C.own.some(o=>o.kind==="marker"&&o.mtype==="mine"&&dist(o,mp)<=25)?null:mp; }
  function soldierMove(u,C,A){
    if(!alive(u)||u.in||moveBudgetLeft(u)<=1) return null;
    const p=posOf(u), sq=u.sq||0, s=A.by[sq], g=A.goals[sq]||null, role=A.roles[sq]||"hold";
    const expo=role==="defend"||role==="hold"?EXPO_DEF:EXPO_ATK;
    if(u.role==="medic"){ const d=nearest(p,C.own.filter(o=>isSoldier(o)&&o.id!==u.id&&o.status==="downed"&&!o.in&&dist(o,p)<=moveBudgetLeft(u)+ZONE));
      if(d){ const to=rnd(toward(p,d,Math.max(0,dist(p,d)-4))); return dist(to,p)>=2?to:null; } }
    const lead=sq&&s?.lead?S.units.get(s.lead.id):null; const isLead=!lead||lead.id===u.id;
    if(u.role==="mg"&&u.setup&&C.threats.some(e=>dist(e,p)<=WEAPONS.gpmg.rng*ZONE)&&(isLead||dist(p,posOf(lead))<=COHESION*1.5)) return null;
    if(isLead){ let e=expo; if(role==="attack"&&g){ const M=tm(u.team), d=dist(p,g), pr=M.prog[sq]; if(!pr||pr.g!==g.key||d<pr.d-20) M.prog[sq]={g:g.key,d,r:S.turn.round};
      e=S.turn.round-M.prog[sq].r>=STALL_ROUNDS?0:d<=ASSAULT_R?EXPO_ASSAULT:expo; }
      return pickPoint(u,leadDest(u,C,A,g,role),C,{expo:e}); }
    const a=posOf(lead);
    if(u.role==="eng"&&role==="defend"&&(u.ammo?.atmine||0)>0){ const mp=minePoint(g,C); if(mp&&dist(a,mp)<=80) return pickPoint(u,mp,C,{anchor:a,leash:90,expo}); }
    const mates=s.units.filter(x=>alive(x)&&x.id!==lead.id); const i=Math.max(0,mates.findIndex(x=>x.id===u.id)), n=Math.max(1,mates.length);
    const inZone=g&&dist(a,g)<=g.r; const r=inZone?Math.min(FORM_R,g.r*.6):FORM_R;
    const base=g?bearing(a,g):0; const D=off(a,base+(i+.5)*360/n,r);
    return pickPoint(u,D,C,{anchor:a,expo});
  }
  function goalFor(v,C,A){
    const pax=(v.pax||[]).map(id=>S.units.get(id)).filter(o=>o&&!o.owner&&alive(o));
    if(pax.length){ const g=A.goals[pax[0].sq||0]; if(g) return {g,pax}; }
    let best=null, bd=Infinity;
    for(const sq in A.goals){ const a=anchorOf(A.by[sq]); const g=A.goals[sq]; if(!a||!g) continue; const d=dist(v,a); if(d<bd){bd=d;best=g;} }
    if(!best&&C.goals.length) best=nearest(v,C.goals);
    return {g:best,pax};
  }
  function vehicleMove(v,C,A){
    if(!canDrive(v)||moveBudgetLeft(v)<=1||v.vtype==="spa") return null;
    if(v.vtype==="truck") return truckMove(v,C,A);
    const {g,pax}=goalFor(v,C,A); const V=VEH[v.vtype];
    if(!g){ const t=nearest(v,C.threats); if(!t) return null; const R=Math.max(0,...V.w.map(w=>w.rng*ZONE));
      return dist(v,t)>R*VEH_STAND?pickPoint(v,off(t,bearing(t,v),Math.max(80,R*VEH_STAND)),C,{expo:EXPO_VEH}):pickPoint(v,v,C,{expo:EXPO_VEH}); }
    if(pax.length){ const d=V.air?g.r+40:Math.max(DROP_DIST,g.r+80); const D=off(g,ourSide(g,C),d); return dist(v,D)<20?null:pickPoint(v,D,C,{expo:EXPO_VEH}); }
    if(!V.w.length) return pickPoint(v,off(g,ourSide(g,C),DROP_DIST),C,{expo:EXPO_VEH});
    const R=Math.max(...V.w.map(w=>w.rng*ZONE)); const stand=clamp(R*VEH_STAND,80,250);
    return pickPoint(v,off(g,bearing(g,v),stand),C,{expo:EXPO_VEH});
  }
  function fobSiteOk(pt,C){
    const ex=curMapMeta(S.game.map).excl;
    if(C.own.some(o=>o.kind==="marker"&&o.mtype==="fob"&&dist(o,pt)<ex)||C.fobsE.some(o=>dist(o,pt)<ex)) return false;
    if(C.home&&dist(C.home,pt)<C.home.r+5) return false; if(C.away&&dist(C.away,pt)<C.away.r+305) return false;
    return true;
  }
  const engineers = (C) => C.own.filter(o=>controlled(o,C.team)&&o.role==="eng"&&alive(o)&&!o.in);
  function fobEngineer(v,C){ return nearest(v,engineers(C).filter(e=>fobSiteOk(e,C)&&!C.own.some(o=>o.kind==="marker"&&o.mtype==="fob"&&dist(o,e)<FOB_SPACE))); }
  function truckMove(v,C,A){
    const cargo=v.cargo||0;
    if(C.home&&cargo<BUILD.fob.cost&&res(C.team,"supply")>0) return dist(v,C.home)<=C.home.r?null:pickPoint(v,C.home,C,{expo:EXPO_VEH});
    if(cargo>=BUILD.fob.cost){ const e=fobEngineer(v,C); if(e){ const D=toward(e,v,10); return dist(v,D)<5?null:pickPoint(v,D,C,{expo:EXPO_VEH}); } }
    if(cargo>0){ const a=nearest(v,Object.values(A.by).map(anchorOf).filter(Boolean)); if(a){ const D=toward(a,v,15); return dist(v,D)<8?null:pickPoint(v,D,C,{expo:EXPO_VEH}); } }
    return null;
  }

  /* ---------- free orders ---------- */
  function preMove(u,C,A){
    const out=[];
    if(u.kind==="vehicle"){
      const occ=[...S.units.values()].filter(o=>o.in===u.id);
      if(vstate(u)==="CRITICAL"&&occ.length&&!occ.some(o=>o.owner)) out.push(ord("bail",u));
      else if(u.vtype==="truck"&&C.home&&dist(u,C.home)<=C.home.r+20&&(u.cargo||0)<VEH.truck.cargo&&res(C.team,"supply")>0) out.push(ord("loadSupply",u));
      return out; }
    if(isSoldier(u)&&alive(u)&&u.in&&u.seat==="pax"){ const v=vehOf(u); const g=A.goals[u.sq||0];
      if(v&&(!g||dist(v,g)<=UNLOAD_AT||vstate(v)!=="OPERATIONAL"||!canDrive(v))){ const to=rnd(inMap(toward(v,g||v,10))); out.push(ord("disembark",u,to)); } }
    return out;
  }
  function postMove(u,C,A){
    const out=[]; if(!isSoldier(u)||!alive(u)||u.in) return out; const p=posOf(u);
    const sb=C.own.some(o=>o.kind==="marker"&&o.mtype==="sandbags"&&dist(o,p)<=8);
    const want=sb||u.cover==="hard"?"hard":"light"; if(u.cover!==want) out.push(ord("cover",u,{level:want}));
    const sq=u.sq||0, g=A.goals[sq];
    if(u.role==="sl"&&!u.used?.rally&&sq&&g){ const d=dist(p,g);
      if(d>=RALLY_MIN&&d<=RALLY_MAX){ const rp=rnd(inMap(off(p,bearing(g,p),15))); if(!C.threats.some(e=>dist(e,rp)<=100)) out.push(ord("rally",u,rp)); } }
    return out;
  }
  function preAct(u,C,A){
    const out=[];
    if(isSoldier(u)){ if(u.role==="sl"&&alive(u)&&u.auraRound!==S.turn.round){ const p=posOf(u);
      if(C.own.filter(o=>isSoldier(o)&&o.id!==u.id&&alive(o)&&o.sq===u.sq&&dist(posOf(o),p)<=EARSHOT).length>=2) out.push(ord("aura",u)); }
      return out; }
    if(u.kind!=="vehicle"||u.status==="dead") return out;
    const occ=[...S.units.values()].filter(o=>o.in===u.id);
    if(vstate(u)==="CRITICAL"&&occ.length&&!occ.some(o=>o.owner)){ out.push(ord("bail",u)); return out; }
    if((u.smoke||0)>0&&vstate(u)!=="OPERATIONAL"&&C.threats.some(e=>atReach(e)[1]&&dist(e,u)<=atReach(e)[0]&&lineOfSight(e,u).clear)) out.push(ord("vsmoke",u));
    const R=Math.max(0,...VEH[u.vtype].w.map(w=>w.rng*ZONE));
    if((crewIn(u,"commander")||u.autoCrew)&&u.callRound!==S.turn.round&&canGun(u)&&R&&C.fresh.some(e=>dist(e,u)<=2*R)) out.push(ord("command",u));
    return out;
  }

  /* ---------- actions ---------- */
  function shotEV(u,w,t,C,flank){
    const veh=u.kind==="vehicle"; const from=posOf(u); const d=dist(from,t); const R=w.rng*ZONE; if(d>2*R) return 0;
    if(t.kind==="cache"&&!(w.cls==="explosive"||w.ignoreArmor)) return 0;
    let adv=false, dis=d>R;
    const sh=veh?shooterFor(u):null;
    if(!w.indirect&&!lineOfSight(from,t,{eyeA:veh?sh.eye:eyeHeight(u),ignoreSmoke:veh&&VEH[u.vtype].thermal}).clear) dis=true;
    const called=w.key==="dmr"&&d>5*ZONE;
    const def=t.kind==="vehicle"?VEH[t.vtype].def:t.kind==="cache"?8:10+INF_ARMOR+(called?0:coverBonus(t));
    if(isSoldier(t)&&t.cover==="hard"&&!called&&!w.indirect) dis=true;
    if(w.key==="dmr"&&d<=3*ZONE) dis=true;
    if(u.setup&&u.role==="mg") adv=true; if(t.called) adv=true; if(veh&&u.callRound===S.turn.round) adv=true;
    if(flank) adv=true;
    if(u.vtype==="mbt"&&isSoldier(t)&&!t.called) dis=true;
    const shooter=veh?(sh.gunner||null):u; if(shooter&&isSuppressed(shooter)) dis=true;
    const bonus=veh?sh.bonus:statBonus(u,"MRK",w.launcher?"launcher":"attack");
    const p=hitP(def-bonus,adv,dis);
    let dmg=avgDice(w.dmg); if(t.kind==="vehicle") dmg=Math.max(0,dmg-(w.ignoreArmor?0:Math.max(0,VEH[t.vtype].armor-(w.ap||0))));
    const val=t.kind==="vehicle"?1+(VEH[t.vtype].tickets||1)*.5:t.kind==="cache"?2.5:t.status==="downed"?.25:1;
    let n=1;
    if(w.area){ if(C.own.some(o=>o.id!==u.id&&(isSoldier(o)&&o.status!=="dead"&&!o.in||o.kind==="vehicle"&&o.status!=="dead")&&dist(o,t)<=w.area+5)) return 0;
      n+=C.fresh.filter(e=>e.id!==t.id&&isSoldier(e)&&e.status==="active"&&dist(e,t)<=w.area).length; }
    return p*dmg*val*n*(u.role==="mg"&&u.setup?2:1);
  }
  function targets(C,team){ const O=S.obj; const ts=C.fresh.slice();
    if(objOn()&&O.type==="Destruction"&&O.attacker===team) for(const c of C.caches) if(c.fresh) ts.push(c);
    return ts; }
  function bestShot(u,C,{exclude=null,not=null}={}){
    const ts=targets(C,C.team).filter(t=>t.id!==not); if(!ts.length) return null;
    const flank=new Map(); const fl=t=>{ if(!flank.has(t.id)) flank.set(t.id,flankedBy(u,t)); return flank.get(t.id); };
    let best=null;
    if(u.kind==="vehicle"){ const V=VEH[u.vtype];
      V.w.forEach((w0,i)=>{ if(exclude!=null&&i===exclude) return; if(!((u.vammo||{})[i]>0)) return;
        if(w0.once&&u.mainShot===S.turn.round) return; if(V.oneWeapon&&u.weaponRound&&u.weaponRound.r===S.turn.round&&u.weaponRound.i!==i) return;
        const w={...w0,key:i}; for(const t of ts){ const s=shotEV(u,w,t,C,fl(t)); if(s>0&&(!best||s>best.s)) best={s,w:i,t}; } });
      return best; }
    for(const k of Object.keys(u.ammo||{})){ const W0=WEAPONS[k]; if(!W0?.dmg||W0.thrown||k==="atmine"||k==="c4"||!(u.ammo[k]>0)) continue;
      if(k==="hat"&&u.needReload) continue; const w={...W0,key:k};
      for(const t of ts){ if((k==="lat"||k==="hat")&&t.kind!=="vehicle"&&t.kind!=="cache") continue;
        let s=shotEV(u,w,t,C,fl(t)); if((k==="lat"||k==="hat")&&t.kind==="vehicle") s*=1.5; if(s>0&&(!best||s>best.s)) best={s,w:k,t}; } }
    return best;
  }
  function cluster(pts,R){ let best=null; for(const e of pts){ const m=pts.filter(o=>dist(o,e)<=R); if(m.length>(best?.n||0)) best={n:m.length,at:ctr(m),m}; } return best; }
  const needsAmmo = o => { const it=ROLES[o.role]?.items||{}; return Object.keys(it).some(k=>k!=="bandage"&&(o.ammo?.[k]??0)<Math.ceil(it[k]/2)); };
  const outOfPrimary = o => !((o.ammo?.[ROLES[o.role]?.primary]??0)>0);
  function assets(team){ const ca=unitData(team)?.ca; return ca&&ca.length?ca:DEFAULT_CA; }
  function soldierActs(u,C,A){
    const opts=[]; if(!alive(u)) return opts; const p=posOf(u); const v=vehOf(u);
    const add=(s,o)=>{ if(s>0) opts.push({s,o}); };
    const mates=C.own.filter(o=>isSoldier(o)&&!o.in&&o.status!=="dead"&&dist(posOf(o),p)<=ZONE);
    // medical
    for(const t of mates){ if(t.id===u.id) continue;
      if(t.status==="downed"){
        if(u.role==="medic") add(100,ord("revive",u,{target:t.id}));
        else if(!t.stabilized&&(u.ammo?.bandage||0)>0&&!C.own.some(m=>m.role==="medic"&&m.id!==u.id&&alive(m)&&!m.in&&m.acted!==roundPhase()&&dist(m,t)<=ZONE)) add(80,ord("bandage",u,{target:t.id}));
      } else if(t.status==="active"){
        if(t.bleeding&&(u.ammo?.bandage||0)>0) add(30+(t.hp<=3?40:0),ord("bandage",u,{target:t.id}));
        else if(u.role==="medic"&&(u.ammo?.medkit||0)>0&&t.hp<=t.maxHp/2&&t.medkitScene!==S.game.scene) add(35,ord("medkit",u,{target:t.id})); } }
    if(u.bleeding&&(u.ammo?.bandage||0)>0) add(30+(u.hp<=3?45:0),ord("bandage",u,{target:u.id}));
    if(u.role==="medic"&&(u.ammo?.medkit||0)>0&&!u.bleeding&&u.hp<=u.maxHp/2&&u.medkitScene!==S.game.scene) add(30,ord("medkit",u,{target:u.id}));
    if(v&&(VEH[v.vtype].armored||VEH[v.vtype].air)) return opts.sort((a,b)=>b.s-a.s);   // closed vehicle: nothing else to do from inside
    // weapon handling
    const vehs=C.threats.filter(e=>e.kind==="vehicle");
    if(u.role==="hat"&&u.needReload) add(vehs.some(e=>dist(e,p)<=500)?50:30,ord("reload",u));
    if(isSuppressed(u)&&u.cover!=="none"&&(u.supp||0)>0) add(40,ord("recover",u));
    if(u.role==="mg"&&!u.setup&&C.threats.some(e=>dist(e,p)<=WEAPONS.gpmg.rng*ZONE)) add(50,ord("setup",u,{on:true}));
    const inf=C.fresh.filter(e=>isSoldier(e)&&e.status==="active");
    // SL: fire support and recon
    if(u.role==="sl"&&res(C.team,"cp")>0){ const list=assets(C.team);
      const cl=cluster(inf,STRIKE_CLUSTER); const si=list.findIndex(n=>!/recon|uav|drone/i.test(n)&&ORD.assetCost(n,C.team)<=res(C.team,"cp"));
      if(cl&&cl.n>=STRIKE_N&&si>=0&&!C.own.some(o=>(isSoldier(o)&&o.status!=="dead"&&!o.in||o.kind==="vehicle"&&o.status!=="dead")&&dist(posOf(o),cl.at)<=STRIKE_SAFE))
        add(85+cl.n*5,ord("support",u,{asset:si,...rnd(cl.at)}));
      const ri=list.findIndex(n=>/recon|uav|drone/i.test(n)); const g=A.goals[u.sq||0];
      const hunt=objOn()&&S.obj.type==="Destruction"&&S.obj.attacker===C.team&&!C.caches.length; // no cache found yet: the drone looks for one
      if(ri>=0&&g&&(!C.fresh.length||hunt)&&res(C.team,"cp")>=(hunt?1:2)&&A.roles[u.sq||0]==="attack"&&dist(p,g)<=400&&!(S.teams[C.team]?.recon||[]).some(r=>r.until>=S.turn.round)) add(hunt?60:20,ord("support",u,{asset:ri,...rnd(g)})); }
    // AR suppressive fire on clusters
    if(u.role==="ar"&&(u.ammo?.autorifle||0)>0){ const cl=cluster(inf.filter(e=>dist(e,p)<=WEAPONS.autorifle.rng*ZONE+CLUSTER),CLUSTER);
      if(cl&&cl.n>=2){ const at=dist(p,cl.at)<=WEAPONS.autorifle.rng*ZONE?cl.at:toward(p,cl.at,WEAPONS.autorifle.rng*ZONE-1); add(15*cl.n,ord("suppress",u,rnd(at))); } }
    // frags on clusters
    if((u.ammo?.frag||0)>0){ const R=WEAPONS.frag.rng*ZONE; const cl=cluster(inf.filter(e=>dist(e,p)<=R),CLUSTER);
      if(cl&&cl.n>=2&&dist(p,cl.at)<=R&&!C.own.some(o=>isSoldier(o)&&o.status!=="dead"&&!o.in&&dist(posOf(o),cl.at)<=CLUSTER+ZONE)) add(10*avgDice(WEAPONS.frag.dmg)*cl.n*.45,ord("throw",u,{...rnd(cl.at),item:"frag"})); }
    // engineers
    if(u.role==="eng"){
      if((u.ammo?.c4||0)>0) for(const t of [...C.fresh.filter(e=>e.kind==="vehicle"),...C.caches.filter(c=>c.fresh)]) if(dist(p,t)<=ZONE) add(90,ord("c4",u,{target:t.id}));
      const truck=nearest(p,C.own.filter(o=>o.kind==="vehicle"&&o.vtype==="truck"&&o.status!=="dead"&&(o.cargo||0)>=BUILD.fob.cost&&dist(o,p)<=40));
      if(truck){ const mid=rnd({x:(p.x+truck.x)/2,y:(p.y+truck.y)/2}); if(fobSiteOk(mid,C)&&!C.own.some(o=>o.kind==="marker"&&o.mtype==="fob"&&dist(o,p)<FOB_SPACE)) add(70,ord("build",u,{kind:"fob",...mid})); }
      const fob=nearest(p,C.own.filter(o=>o.kind==="marker"&&o.mtype==="fob"&&dist(o,p)<=BUILD.fob.r-5&&(o.supply||0)>=BUILD.hab.cost));
      if(fob&&!C.own.some(o=>o.kind==="marker"&&o.mtype==="hab"&&dist(o,fob)<=BUILD.fob.r)&&dist(p,fob)<=BUILD.fob.r-5) add(55,ord("build",u,{kind:"hab",...rnd(p)}));
      const sq=u.sq||0, g=A.goals[sq];
      if(g&&A.roles[sq]==="defend"){
        const sp=rnd(toward(p,off(g,enemySide(g,C),g.r*.3),18));
        if(dist(sp,g)<=g.r&&supplySources(C.team,sp).length&&!C.own.some(o=>o.kind==="marker"&&o.mtype==="sandbags"&&dist(o,sp)<=25)) add(25,ord("build",u,{kind:"sandbags",...sp}));
        const mp=(u.ammo?.atmine||0)>0?minePoint(g,C):null; if(mp&&dist(p,mp)<=ZONE+5) add(35,ord("mine",u,rnd(dist(p,mp)<=ZONE-1?mp:toward(p,mp,ZONE-1)))); } }
    // logistics
    if(u.role==="rifle"&&(u.ammo?.ammobag||0)>0) for(const t of mates) if(t.id!==u.id&&t.status==="active"&&(outOfPrimary(t)||needsAmmo(t))) add(outOfPrimary(t)?45:25,ord("resupply",u,{target:t.id}));
    if(needsAmmo(u)&&C.own.some(o=>(o.kind==="marker"&&o.mtype==="crate"&&dist(o,p)<=ZONE)||(o.kind==="vehicle"&&o.vtype==="truck"&&o.status!=="dead"&&(o.cargo||0)>0&&dist(o,p)<=20))) add(outOfPrimary(u)?55:20,ord("rearm",u));
    // shooting
    const b=bestShot(u,C); if(b) add(b.s*10,ord("attack",u,{target:b.t.id,weapon:b.w}));
    // spotter call-out for friendly armor
    if(!b||b.s<2){ const mbts=C.own.filter(o=>o.kind==="vehicle"&&o.vtype==="mbt"&&o.status!=="dead");
      if(mbts.length) for(const t of inf) if(!t.called&&dist(t,p)<=spotRange(u,t)&&lineOfSight(p,t).clear&&mbts.some(m=>dist(m,t)<=400)){ add(22,ord("callout",u,{target:t.id})); break; } }
    if(!u.overwatch){ const w=weaponOf(u); if(w&&w.ammoLeft>0) add(C.threats.some(e=>dist(e,p)<=w.rng*ZONE*2)||A.roles[u.sq||0]==="defend"?6:3,ord("overwatch",u,{on:true})); }
    return opts.sort((a,b)=>b.s-a.s);
  }
  function vehicleActs(v,C){
    const opts=[]; if(v.status==="dead") return opts; const add=(s,o)=>{ if(s>0) opts.push({s,o}); };
    if(v.vtype==="truck"){ const n=C.own.filter(o=>isSoldier(o)&&o.status==="active"&&!o.in&&dist(o,v)<=20&&needsAmmo(o)).length; if(n) add(15*n+(n>=2?10:0),ord("resupply",v)); }
    if(canGun(v)&&VEH[v.vtype].w.length){
      const b=bestShot(v,C);
      if(b){ const params={target:b.t.id,weapon:b.w};
        if(VEH[v.vtype].dual){ const b2=bestShot(v,C,{exclude:b.w,not:b.t.id}); if(b2) Object.assign(params,{target2:b2.t.id,weapon2:b2.w}); }
        add(b.s*10,ord("attack",v,params)); }
      if(!v.overwatch&&!b) add(C.threats.some(e=>dist(e,v)<=Math.max(...VEH[v.vtype].w.map(w=>w.rng*ZONE))*2)?6:3,ord("overwatch",v,{on:true})); }
    return opts.sort((a,b)=>b.s-a.s);
  }

  /* ---------- respawn ---------- */
  function respawnOrder(u,C,A){
    const t=res(C.team,"tickets"), last=!C.own.some(o=>isSoldier(o)&&o.status!=="dead"); // a wiped-out side spends its last tickets, or the battle could never end
    if(u.status!=="dead"||!isSoldier(u)||S.turn.round<(u.deadRound??0)+2||t<=0||(t<=RESPAWN_TICKETS&&!last)) return null;
    const pts=spawnPoints(C.team,u.sq); if(!pts.length) return null;
    const safe=pt=>!C.threats.some(e=>dist(e,pt)<=60); const g=A.goals[u.sq||0];
    const fwd=pts.filter(pt=>/^(rally|hab)$/.test(S.units.get(pt.id)?.mtype)&&safe(pt)).sort((a,b)=>g?dist(a,g)-dist(b,g):(S.units.get(b.id).mtype==="rally")-(S.units.get(a.id).mtype==="rally")); // the rally or HAB nearest the squad's goal
    const pt=fwd[0]||pts.find(x=>x.id==="main")||pts[0];
    return ord("respawn",u,{point:pt.id});
  }

  /* ---------- planning ---------- */
  function processing(team,C,A,kind){
    const ids=[]; const push=u=>{ if(u&&!ids.includes(u.id)) ids.push(u.id); };
    const vehs=[...S.units.values()].filter(u=>u.kind==="vehicle"&&controlled(u,team));
    const sqs=Object.values(A.by);
    if(kind==="move"){ for(const u of S.units.values()) if(isSoldier(u)&&u.status==="dead"&&controlled(u,team)) push(u);
      vehs.filter(v=>v.vtype!=="truck").forEach(push);
      for(const s of sqs){ push(s.lead); s.units.forEach(push); }
      vehs.filter(v=>v.vtype==="truck").forEach(push); }
    else { for(const s of sqs){ push(s.lead); s.units.filter(x=>x.role==="medic").forEach(push); s.units.forEach(push); } vehs.forEach(push); }
    return ids;
  }
  function plan(u,C,A,kind){
    if(kind==="move"){
      if(isSoldier(u)&&u.status==="dead"){ const o=respawnOrder(u,C,A); return {pre:o?[o]:[],main:[],post:[]}; }
      const pre=preMove(u,C,A); const to=u.kind==="vehicle"?vehicleMove(u,C,A):soldierMove(u,C,A);
      return {pre,main:to?[ord("move",u,to)]:[],post:postMove(u,C,A)}; }
    if(kind==="act"){ const pre=preAct(u,C,A); const opts=u.kind==="vehicle"?vehicleActs(u,C):soldierActs(u,C,A);
      return {pre,main:opts.slice(0,4).map(x=>x.o),post:[]}; }
    return {pre:[],main:[],post:[]};
  }
  function curAssign(team,C){ const M=tm(team); if(M.plan&&M.plan.rp===roundPhase()&&M.plan.ver===M.key) return M.plan; return null; }

  api.known=known;
  api.reset=()=>{ for(const k of Object.keys(api.mem)) delete api.mem[k]; seq=0; ranRp=""; };
  api.planUnit=(u,team)=>{
    team=team||u?.team; if(!u||!controlled(u,team)) return [];
    const kind=phaseKind(); if(kind!=="move"&&kind!=="act") return [];
    const C=scan(team); const A=curAssign(team,C)||assign(team,C); const p=plan(u,C,A,kind);
    if(kind==="move"&&p.main.length){ const at=p.main[0].params; const ghost={...u,x:at.x,y:at.y,cover:"none"};
      const post=isSoldier(u)?postMove(ghost,C,A).map(o=>({...o,actor:u.id})):[]; return [...p.pre,...p.main,...post]; }
    return [...p.pre,...p.main.slice(0,1),...p.post];
  };
  api.run=(team,apply=(o)=>ORD.apply(o,{uid:null,ai:true,team}))=>{
    const st={issued:0,ok:0,failed:0}; if(S.game.over) return st;
    const kind=phaseKind(); if(kind!=="move"&&kind!=="act") return st;
    const go=o=>{ o.oid=o.oid||`ai${team}-${roundPhase()}-${++seq}`; st.issued++; let r;
      try{ r=apply(o); }catch(e){ r={ok:false,msg:String(e&&e.message||e)}; }
      if(r&&r.ok){ st.ok++; return true; } st.failed++; return false; };
    observe(team); let C=scan(team); const A=assign(team,C); const M=tm(team); M.plan={...A,ver:M.key};
    for(const id of processing(team,C,A,kind)){
      if(S.game.over) break;
      let u=S.units.get(id); if(!controlled(u,team)) continue;
      let p=plan(u,C,A,kind); let did=false;
      for(const o of p.pre) did=go(o)||did;
      if(did){ observe(team); C=scan(team); u=S.units.get(id); if(!controlled(u,team)) continue; const q=plan(u,C,A,kind); p={...q,pre:[]}; }
      let moved=false; for(const o of p.main){ if(go(o)){ moved=true; break; } }
      if(moved||did){ observe(team); C=scan(team); u=S.units.get(id); }
      if(kind==="move"&&controlled(u,team)) for(const o of postMove(u,C,A)) go(o);
    }
    return st;
  };
  api.step=(ctx={uid:null,host:true,admin:true,ai:true})=>{
    if(S.game.over) return false;
    const pt=phaseTeam(), k=phaseKind();
    if(pt){ if(S.teams[pt]?.ctl!=="ai") return false;
      // a player's soldier on the AI's side gets the phase: the AI plays its NPCs once and the player (or the GM, or the timer) advances
      const human=[...S.units.values()].some(u=>u.kind==="pc"&&u.owner&&u.team===pt&&u.status==="active"&&u.map===S.game.map);
      if(human&&ranRp===roundPhase()) return false;
      if(k==="move"||k==="act") api.run(pt); if(human){ ranRp=roundPhase(); return false; } }
    else if(!(S.teams[1]?.ctl==="ai"&&S.teams[2]?.ctl==="ai")) return false;
    if(S.game.over) return false;
    const r=ORD.apply({type:"phase",actor:null,params:{from:roundPhase()},oid:`ai-phase-${roundPhase()}-${++seq}`},ctx);
    return !!(r&&r.ok);
  };
  return api;
})();
