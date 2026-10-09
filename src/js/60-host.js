/* ============================== HOST AND NETWORK ==============================
 * One admin screen holds the `locks/host` lease and referees the game. Players write orders to `orders/<uid>`,
 * admins to `dm/gm/orders/<uid>`; the host applies them with ORD.apply and publishes the truth (`dm/*`, admins only),
 * a public view (`pub/view`) and one fog-filtered projection per player (`vis/<uid>`, with order feedback).
 * Without window.claude (or without db) the same code runs a solo table saved to localStorage.
 */
const PATHS = {
  lock:"locks/host",
  state:"dm/state", units:"dm/units", units2:"dm/units2", log:"dm/log", // dm/units and dm/units2 alternate; dm/state names the one that matches it
  gmOrders:"dm/gm/orders",
  orders:"orders",
  pub:"pub/view",
  vis:"vis",
  v2:{game:"game/state",tokens:"tokens",hidden:"dm/vault/hidden",players:"players",rolls:"rolls"},
};
const DB_RULES = [
  {path:"",              read:"view",     write:"admin"},
  {path:"dm",            read:"admin",    write:"admin"},
  {path:"vis",           read:"admin",    write:"admin"},
  {path:"vis/{self}",    read:"view",     write:"admin"},
  {path:"orders",        read:"admin",    write:"admin"},
  {path:"orders/{self}", read:"interact", write:"interact"},
];
const CAPABILITIES = {db:{rules:DB_RULES}, user:{scopes:["profile"]}, room:{topics:{ping:"interact"}}, sample:{}};

const NET = {
  status:{online:false, connecting:true, isHost:false, hostId:null, readOnly:false, lastView:0, error:null},
  db:null, user:null, room:null, sample:null, tabId:rid(),
  peers:[], feedback:[],
  TIMEOUT:10000, Q_MAX:20,
  _q:[], _seq:0, _ack:0, _inflight:false, _again:false, _wait:new Map(), _fbSeen:new Set(), _seen:{}, _pub:null, _vis:null, _own:null, _t0:Date.now(), _uwid:-1,
  _unsub:[], _viewT:null, _pingAt:0, _pres:null, _presT:null, _presAt:0,

  async connect(){
    const cl=typeof window!=="undefined"?window.claude:null;
    const use=n=>{ try{ return cl&&typeof cl.use==="function"?Promise.resolve(cl.use(n)).catch(()=>null):Promise.resolve(null); }catch(e){ return Promise.resolve(null); } };
    const [db,user,room,sample]=await Promise.all(["db","user","room","sample"].map(use));
    this.db=db; this.user=user; this.room=room; this.sample=sample; this.status.connecting=false;
    this._wireRoom();
    if(!db){ this.status.online=false; HOOK.doc("net"); return {online:false}; }
    let id=null, isDM=false;
    if(user){ try{ id=await user.id(); }catch(e){} try{ isDM=!!(await user.canEdit()); }catch(e){} }
    S.me={id:id||null,isDM}; S.local=false; S.isHost=false;
    Object.assign(this.status,{online:true,readOnly:!id,error:null});
    this._subscribe();
    if(isDM&&id) HOST.elect();
    HOOK.doc("net"); return {online:true};
  },

  startLocal(){
    S.local=true; S.isHost=true; S.me={id:"local",isDM:true};
    Object.assign(this.status,{online:false,connecting:false,isHost:true,hostId:"local",readOnly:false,error:null});
    W.sink=HOST.sink; W.stack=[]; W.group=null; HOST.hs="local";
    if(!HOST.loadLocal()) HOST.seedDemo();
    syncLayer(); refreshSmokes(); this.status.lastView=Date.now();
    HOST._startTicking(); this._ensure(); HOOK.doc("view"); HOOK.doc("net");
  },

  /* ---------- orders ---------- */
  submit(order){
    const o={oid:String(order?.oid||rid()),type:String(order?.type||""),actor:order?.actor??null,
      params:order?.params&&typeof order.params==="object"&&!Array.isArray(order.params)?order.params:{},ts:Date.now()};
    this._seq=Math.max(this._seq+1,Date.now(),(+this._own?.seq||0)+1,this._ack+1); o.seq=this._seq; o.tab=this.tabId; // past every seq any screen of this uid has sent, whatever its clock
    if(S.isHost||S.local){ if(!HOST._leaseOk()) return Promise.resolve({ok:false,msg:"This screen is renewing its hold on the table. Try again in a moment.",oid:o.oid});
      const r=HOST.applyOrder(o,HOST.ctx()); HOST.flush(); HOST.tick(); return Promise.resolve(r); }
    const no=msg=>Promise.resolve({ok:false,msg,oid:o.oid});
    if(!this.db||!S.me.id) return no("Sign in to play at this table.");
    if(this.status.readOnly) return no("You can watch this table but not play. Ask the owner for Contributor access.");
    if(this._q.length>=this.Q_MAX) return no("Too many orders are waiting for the host. Give it a moment.");
    let clean; try{ clean=JSON.parse(JSON.stringify(o)); }catch(e){ return no("That order couldn't be sent."); }
    this._q.push(clean);
    return new Promise(res=>{
      const t=setTimeout(()=>this._settle(o.oid,{ok:false,msg:"The host hasn't confirmed that order yet. It may still go through: check the board before you send it again.",oid:o.oid,timeout:true,unknown:true},true),this.TIMEOUT);
      this._wait.set(o.oid,{res,t,seq:o.seq}); this._push();
    });
  },
  _ordersPath(){ return (S.me.isDM?PATHS.gmOrders:PATHS.orders)+"/"+S.me.id; },
  _settle(oid,r,drop){ const w=this._wait.get(oid); if(!w) return; clearTimeout(w.t); this._wait.delete(oid);
    if(drop){ const n=this._q.length; this._q=this._q.filter(o=>o.oid!==oid); if(n!==this._q.length) this._push(); } // withdrawn so a host that hasn't read it can't apply it late; one that already has, reports it in the feedback list
    w.res(r); },
  _failAll(msg){ this._q=[]; for(const oid of [...this._wait.keys()]) this._settle(oid,{ok:false,msg,oid}); },
  async _push(){
    if(this._inflight){ this._again=true; return; } this._inflight=true;
    try{ for(let tries=0;;){
      this._again=false; const q=[...this._others(),...this._q.filter(o=>o.seq>this._ack)].sort((a,b)=>a.seq-b.seq).slice(-this.Q_MAX);
      try{ await this.db.doc(this._ordersPath()).set({v:3,seq:Math.max(this._seq,...q.map(o=>+o.seq)),q,ts:Date.now()}); if(!this._again) break; tries=0; }
      catch(e){ const c=e?.code; console.warn(e);
        if(c==="invalid_argument"&&!S.me.isDM){ this.status.readOnly=true; HOOK.doc("net"); this._failAll("You can watch this table but not play. Ask the owner for Contributor access."); break; }
        if(c==="quota_exceeded"){ this._failAll("The table's storage is full. The GM can clear the log to make room."); break; }
        if(c==="revoked"||c==="invalid_argument"||++tries>3){ this._failAll("Your order didn't reach the table. Try again."); break; }
        await sleep(c==="resource_exhausted"?2000*tries:300+Math.random()*700); }
    } } finally{ this._inflight=false; }
  },
  // Another screen signed in as the same uid shares orders/<uid>: keep its pending orders in every write instead of overwriting them.
  _others(){ const q=Array.isArray(this._own?.q)?this._own.q:[];
    return q.filter(o=>o&&o.tab&&o.tab!==this.tabId&&+o.seq>this._ack&&+o.ts>=this._t0&&!this._q.some(x=>x.oid===o.oid)); },
  async _resetOrders(){ // drop orders a previous visit left unacknowledged
    try{ const s=await this.db.doc(this._ordersPath()).get(); const d=s.exists?s.data():null;
      if(d){ this._seq=Math.max(this._seq,+d.seq||0); if(Array.isArray(d.q)&&d.q.length&&!this._q.length) this._push(); } }catch(e){}
  },

  /* ---------- subscriptions ---------- */
  _sub(make,next){
    let un=null, dead=false;
    const go=()=>{ if(dead) return; try{ un=make().onSnapshot(s=>{ try{ next(s); }catch(e){ console.warn(e); } },e=>{ console.warn(e); if(dead) return;
      if(e?.code==="revoked"){ this.status.error="revoked"; this.status.readOnly=true; HOOK.doc("net"); }
      else if(e?.code!=="invalid_argument") setTimeout(go,3000+Math.random()*2000); }); }catch(e){ console.warn(e); } };
    go(); return ()=>{ dead=true; try{ un&&un(); }catch(e){} };
  },
  _subscribe(){
    const db=this.db, me=S.me.id; this._unsub.forEach(f=>f()); this._unsub=[];
    const add=(mk,fn)=>this._unsub.push(this._sub(mk,fn));
    if(S.me.isDM){
      for(const p of [PATHS.state,PATHS.units,PATHS.units2,PATHS.log]) add(()=>db.doc(p),s=>this._onDm(p,s));
      add(()=>db.doc(PATHS.lock),s=>{ if(S.isHost) return; const h=s.exists?s.data()?.uid||null:null; if(h!==this.status.hostId){ this.status.hostId=h; HOOK.doc("net"); } });
    } else add(()=>db.doc(PATHS.pub),s=>this._onPub(s));
    if(me){ add(()=>db.doc(PATHS.vis+"/"+me),s=>this._onVis(s)); add(()=>db.doc(this._ordersPath()),s=>{ this._own=s.exists?s.data():null; }); this._resetOrders(); }
  },
  _fresh(path,d){ if(!d) return false; const l=this._seen[path], hs=String(d.hs||""), rev=+d.rev||0;
    if(l&&l.hs===hs&&rev<=l.rev) return false; this._seen[path]={hs,rev}; return true; },
  _onDm(path,snap){ if(S.isHost||!snap.exists) return; const d=snap.data(); if(!this._fresh(path,d)) return;
    if(path.startsWith(PATHS.units)){ const w=+d.wid||0; if(w<this._uwid) return; this._uwid=w; path=PATHS.units; } // the newer of the two unit slots
    HOST.applyDoc(path,clone(d)); this._viewChanged(); },
  _onPub(snap){ if(!snap.exists) return; const d=snap.data(); if(!this._fresh(PATHS.pub,d)) return; this._pub=d;
    if((d.host||null)!==this.status.hostId){ this.status.hostId=d.host||null; HOOK.doc("net"); } this._viewChanged(); },
  _onVis(snap){ if(!snap.exists) return; const d=snap.data(); if(!this._fresh(PATHS.vis,d)) return; this._vis=d; this._takeFb(d); if(!S.me.isDM) this._viewChanged(); },
  _takeFb(d){
    const ack=+(S.me.isDM?d.ack?.g:d.ack?.p)||0; if(ack>this._ack){ this._ack=ack; this._q=this._q.filter(o=>o.seq>ack); }
    let fresh=false;
    for(const f of (d.fb||[]).slice().reverse()){ if(!f||this._fbSeen.has(f.oid)) continue; this._fbSeen.add(f.oid); fresh=true;
      this.feedback.unshift(f); this._settle(f.oid,{ok:!!f.ok,msg:String(f.msg||""),oid:f.oid}); }
    const done=new Map((Array.isArray(d.done)?d.done:[]).map(x=>[x?.[0],x?.[1]]));
    for(const [oid,w] of [...this._wait]) if(w.seq<=this._ack){ const k=done.get(oid); // feedback scrolled out: `done` says whether it landed
      this._settle(oid,k==null?{ok:false,msg:"That order never reached the host: another screen signed in as you sent orders at the same moment. Try again.",oid}:{ok:!!k,msg:k?"":"The host refused that order.",oid}); }
    if(this.feedback.length>20) this.feedback.length=20; if(this._fbSeen.size>500) this._fbSeen=new Set(this.feedback.map(f=>f.oid));
    if(fresh) HOOK.doc("fb");
  },
  _viewChanged(){ if(this._viewT) return; this._viewT=setTimeout(()=>{ this._viewT=null; if(S.isHost) return;
    if(S.me.isDM){ syncLayer(); refreshSmokes(); this.status.lastView=Date.now(); this._ensure(); HOOK.doc("view"); } else this._applyView(); },30); },
  _applyView(){
    const P=this._pub, V=this._vis; if(!P) return;
    S.game={...clone(DEFAULTS.game),...clone(P.game||{})}; S.turn={...clone(DEFAULTS.turn),...clone(P.turn||{})};
    S.teams=clone(P.teams||DEFAULTS.teams); S.obj=clone(P.obj||{type:"free"}); S.roster=clone(P.roster||{});
    const mine=V&&Array.isArray(V.units)&&typeof V.team==="number"&&String(V.hs||"")===String(P.hs||""); // a vis doc from an earlier host session may never be rewritten: use pub
    S.units=new Map(clone((mine?V.units:P.units)||[]).filter(u=>u&&u.id).map(u=>[u.id,u]));
    S.log=clone((mine?V.log:P.log)||[]); S.ledger=[]; if(mine&&V.own&&S.teams[V.team]) Object.assign(S.teams[V.team],clone(V.own));
    syncLayer(); refreshSmokes(); this.status.lastView=Date.now(); this._ensure(); HOOK.doc("view");
  },
  _ensure(){ if(typeof DATA!=="undefined"&&DATA.ensureMap&&S.game?.map&&(DATA.stale?DATA.stale(S.game.map):S.game.map!==TERRAIN.mapId)) Promise.resolve(DATA.ensureMap(S.game.map)).catch(e=>console.warn(e)); },

  /* ---------- room ---------- */
  _wireRoom(){ const r=this.room; if(!r) return;
    try{ r.on("ping",m=>{ if(m?.sameTab) return; const v=m?.data||{}; if(this.hidePeer(v)) return; if(v.map===S.game.map&&Number.isFinite(+v.x)&&Number.isFinite(+v.y)&&typeof MAP!=="undefined") MAP.showPing({x:+v.x,y:+v.y}); },e=>console.warn(e)); }catch(e){ console.warn(e); }
    try{ r.onPeers(ch=>{ this.peers=ch?.peers||[]; try{ if(typeof MAP!=="undefined") MAP.cursors(this.peers); }catch(e){ console.warn(e); } try{ if(typeof UI!=="undefined") UI.peers(this.peers); }catch(e){ console.warn(e); } },e=>console.warn(e)); }catch(e){ console.warn(e); }
  },
  // The room reaches every screen, so under fog no one sends a cursor or a ping: the raw data would place the sender's squad (or the GM's hidden units) for anyone reading it.
  ping(p){ if(!this.room||!p) return; if(S.game.fog) return false; const now=Date.now(); if(now-this._pingAt<60) return; this._pingAt=now;
    this.room.emit("ping",{x:Math.round(+p.x),y:Math.round(+p.y),map:p.map||S.game.map,...this._who()}).catch(()=>{}); },
  _who(){ return {team:this.myTeam(),gm:!!S.me.isDM}; },
  // Under fog a cursor or ping gives away where its sender is looking: show only your own side's, and never the GM's (older screens may still send them).
  hidePeer(v){ return !!S.game.fog&&!S.me.isDM&&(!!v?.gm||+v?.team!==this.myTeam()); },
  presence(patch){ if(!this.room||!patch) return; this._pres={...(this._pres||{}),...patch,...this._who(),...(S.game.fog?{cur:null}:{})}; if(this._presT) return;
    const go=()=>{ this._presT=null; const p=this._pres; this._pres=null; this._presAt=Date.now(); if(p) this.room.presence(p).catch(()=>{}); };
    const wait=60-(Date.now()-this._presAt); if(wait<=0) go(); else this._presT=setTimeout(go,wait); },
  async narrate(prompt){
    if(!this.sample) throw {code:"not_granted",message:"The narrator isn't available on this screen."};
    const r=await this.sample(String(prompt),{modelTier:"quick",cache:false}); return String(r?.text||"").trim();
  },

  /* ---------- queries ---------- */
  myTeam(){ const id=S.me.id; const t=+S.roster?.[id]?.team; if(t===1||t===2) return t;
    for(const u of S.units.values()) if(u.kind==="pc"&&u.owner===id&&(u.team===1||u.team===2)) return u.team; return 0; },
  units(){ const pv=typeof UI!=="undefined"&&UI.playerView;
    if((S.isHost||S.me.isDM)&&pv) return visibleUnits(this.myTeam()); return [...S.units.values()]; },
};

const HOST = {
  AI_DELAY:600,        // ms an AI phase waits so people can see the previous one
  AUTO_DELAY:900,      // ms an empty Orders or Cleanup phase shows before it advances on its own
  ORDER_TTL:120000,    // add: orders older than this are refused (a closed tab's leftovers)
  APPLY_BY:8000,       // add: an order the sender has (nearly) given up on is refused, not applied (NET.TIMEOUT is 10 s)
  LEASE:30000, LEASE_SLACK:5000, // host lease ttl; the host stops refereeing this long before it would lapse
  RATE:[30,10000],     // orders per uid per window
  SIZE_CAP:200000,     // bytes before pruning (docs hold 256 KiB)
  LOCAL_KEY:"sd3:solo",
  KEEP:["id","kind","team","map","x","y","in","role","tier","vtype","mtype","status","cover","name","sq","ft","heading","r","until","faction"],
  cursors:{}, fb:{}, done:{}, rate:{}, seenUids:new Set(), adminUids:new Set(), migrated:null, hs:"",
  _electT:null, _tickT:null, _laterT:null, _schedT:null, _unsub:[], _starting:false, _granted:0, _electing:false, _pend:{}, _slot:0, _slotJ:null, _wid:0,
  _dirty:{}, _last:{}, _rc:0, _gap:400, _lastW:0, _flushP:null, _again:false, _pc:null,
  _rp:"", _rpAt:0, _timerRp:"", _aiErrAt:0, _ticking:false, _wreckSeen:{}, _obs:{}, _skew:{}, _snaps:{}, _renew:null,

  ctx(){ return {uid:S.me.id,admin:true,host:true,ai:false,team:NET.myTeam()}; },
  hostCtx(){ return {uid:null,admin:true,host:true,ai:false,team:0}; },

  /* ---------- lease ---------- */
  // A background tab's timers can sleep for a minute, so the lease may lapse between renewals: while it might have, this screen
  // applies no orders, runs no clock and writes nothing (another admin may be hosting), and catches up when it renews.
  _leaseOk(){ return S.local||!this._electT||Date.now()<this._granted+this.LEASE-this.LEASE_SLACK; },
  elect(){
    if(this._electT||S.local||!NET.db||!S.me.id||!S.me.isDM) return;
    const run=async()=>{ if(this._electing) return; this._electing=true; const t0=Date.now();
      try{ const r=await NET.db.doc(PATHS.lock).acquire({holder:S.me.id+"#"+NET.tabId,ttlMs:this.LEASE,data:{uid:S.me.id}});
        if(r?.acquired){ this._granted=t0; if(!S.isHost&&!this._starting) await this.start(); else if(S.isHost) this._resume(); }
        else if(S.isHost) this.stop();
      }catch(e){ console.warn(e); if(S.isHost&&!this._leaseOk()) this.stop(); }
      finally{ this._electing=false; }
    };
    this._renew=run; this._electT=setInterval(run,10000); run();
    if(typeof document!=="undefined") document.addEventListener("visibilitychange",()=>{ if(document.visibilityState==="visible") run(); });
  },
  // Orders snapshots still arrive in a hidden tab whose timers are throttled to once a minute: they renew the lease too.
  _renewSoon(){ if(this._renew&&!S.local&&Date.now()-this._granted>this.LEASE/3) this._renew(); },
  _resume(){ const p=this._pend; this._pend={}; for(const k in p) this.onOrders(p[k],k==="g"); if(Object.values(this._dirty).some(Boolean)) this.schedule(); this.tick(); },
  async start(){
    if(S.isHost||this._starting||!NET.db) return; this._starting=true;
    try{
      const db=NET.db; const get=p=>db.doc(p).get().then(s=>s.exists?clone(s.data()):null);
      const [st,u0,u1,lg,pub]=await Promise.all([PATHS.state,PATHS.units,PATHS.units2,PATHS.log,PATHS.pub].map(get)); // a failed read aborts; the next lease renewal retries
      this.hs=S.me.id+"#"+NET.tabId+"#"+Date.now().toString(36);
      this._rc=Math.max(0,...[st,u0,u1,lg,pub].map(d=>+d?.rev||0)); this._last={}; this._pc=null; this._pend={};
      this.fb={}; this.done={}; this.rate={}; this.seenUids=new Set(); this.adminUids=new Set(); this._wreckSeen={}; this._obs={}; this._skew={}; this._snaps={};
      this._slot=st?(st.uslot===1?1:0):1; this._slotJ=null; this._wid=Math.max(0,...[st,u0,u1].map(d=>+d?.wid||0)); // a fresh table writes dm/units first
      if(st){ this.applyDoc(PATHS.state,st); this.applyDoc(PATHS.units,(this._slot?u1:u0)||{units:{}}); this.applyDoc(PATHS.log,lg||{entries:[]}); }
      else { await this.migrateV2(); if(S.obj?.type!=="RAAS"){ S.game.map=DEFAULTS.game.map; this._seed=true; } } // a new live table (or an old v2 board with no flags) opens on a RAAS game
      await this._terrain(); // line of sight, fog and the bases need this map's terrain and layers before any order or projection
      S.isHost=true; S.local=false; W.sink=this.sink; W.stack=[]; W.group=null;
      Object.assign(NET.status,{isHost:true,hostId:S.me.id,lastView:Date.now()});
      this._unsub.forEach(f=>f());
      this._unsub=[NET._sub(()=>db.collection(PATHS.orders),s=>this.onOrders(s,false)),NET._sub(()=>db.collection(PATHS.gmOrders),s=>this.onOrders(s,true))];
      if(this._seed){ this._seed=false; this.seedDemo(true); }
      this._startTicking(); this.markAll();
      NET._ensure(); HOOK.doc("view"); HOOK.doc("net"); this.flush();
    }catch(e){ console.warn("host start failed",e); }
    finally{ this._starting=false; }
  },
  async _terrain(){ if(typeof DATA==="undefined"||!DATA.ensureMap) return;
    for(let i=0;i<4&&!(TERRAIN.mapId===S.game.map&&TERRAIN.h);i++){ if(i) await sleep(1000*i); await Promise.resolve(DATA.ensureMap(S.game.map)).catch(e=>console.warn(e)); } },
  mapReady(){ return typeof DATA==="undefined"||TERRAIN.mapId===S.game.map&&!!LAYERS[S.game.map]; }, // fetched (or failed for good): a solo resume starts ticking before its map loads
  terrainReady(){ return typeof DATA==="undefined"||TERRAIN.mapId===S.game.map&&!!TERRAIN.h; }, // a failed fetch sets the map with no heights: flat LOS would see through hills
  stop(){
    if(!S.isHost||S.local) return;
    S.isHost=false; W.sink=null; W.stack=[]; this._unsub.forEach(f=>f()); this._unsub=[]; this._pend={};
    clearInterval(this._tickT); this._tickT=null; clearTimeout(this._schedT); this._schedT=null; clearTimeout(this._laterT); this._laterT=null;
    Object.assign(NET.status,{isHost:false,hostId:null}); NET._seen={}; HOOK.doc("net");
  },
  _startTicking(){ clearInterval(this._tickT); this._tickT=setInterval(()=>this.tick(),1000); this._rp=roundPhase(); this._rpAt=Date.now(); },

  /* ---------- loading ---------- */
  applyDoc(path,d){
    if(!d) return;
    if(path===PATHS.state){
      S.game={...clone(DEFAULTS.game),...(d.game||{})}; S.turn={...clone(DEFAULTS.turn),...(d.turn||{})};
      S.teams={1:{...clone(DEFAULTS.teams[1]),...(d.teams?.[1]||{})},2:{...clone(DEFAULTS.teams[2]),...(d.teams?.[2]||{})}};
      S.obj=d.obj||{type:"free"}; S.roster=d.roster||{}; S.ledger=Array.isArray(d.ledger)?d.ledger:[]; S.undoTop=d.undo||null;
      this.cursors=d.cursors||{}; this.migrated=d.migrated||null; syncLayer();
    } else if(path===PATHS.units){ S.units=new Map(Object.entries(d.units||{}).map(([id,u])=>[id,{...u,id}])); refreshSmokes(); }
    else if(path===PATHS.log) S.log=(Array.isArray(d.entries)?d.entries:[]).slice(0,300);
  },
  initDefaults(){
    S.game=clone(DEFAULTS.game); S.turn={...clone(DEFAULTS.turn),phaseStart:Date.now()}; S.teams=clone(DEFAULTS.teams); S.obj=clone(DEFAULTS.obj);
    S.roster={}; S.ledger=[]; S.units=new Map(); S.log=[]; S.layer=null; this.cursors={}; this.migrated=null; syncLayer(); refreshSmokes();
  },

  /* ---------- persistence ---------- */
  sink:{ unit(){ HOST.mark("units"); }, doc(){ HOST.mark("state"); }, ledger(){ HOST.mark("state"); }, log(){ HOST.mark("log"); } },
  mark(k){ this._dirty[k]=true; this._dirty.view=true; this.schedule(); },
  markAll(){ for(const k of ["units","log","state","view"]) this._dirty[k]=true; this.schedule(); },
  schedule(){ if(this._schedT||!S.isHost) return; const wait=Math.max(30,this._lastW+this._gap-Date.now());
    this._schedT=setTimeout(()=>{ this._schedT=null; this.flush(); },wait); },
  flush(){
    if(!S.isHost) return Promise.resolve();
    if(S.local){ clearTimeout(this._schedT); this._schedT=null; this._dirty={}; this.saveLocal(); return Promise.resolve(); }
    if(!this._leaseOk()) return Promise.resolve(); // _resume flushes once the lease is renewed
    if(this._flushP){ this._again=true; return this._flushP; }
    const hidden=typeof document!=="undefined"&&document.visibilityState==="hidden";
    if(!hidden&&Date.now()-this._lastW<this._gap){ this.schedule(); return Promise.resolve(); }
    clearTimeout(this._schedT); this._schedT=null;
    this._flushP=(async()=>{ try{ this._lastW=Date.now(); await this._write(); }catch(e){ console.warn(e); }
      finally{ this._flushP=null; if(this._again||Object.values(this._dirty).some(Boolean)){ this._again=false; this.schedule(); } } })();
    return this._flushP;
  },
  // dm/units and dm/state are separate documents, so they commit as a pair: the units go to the spare slot, then dm/state (cursors,
  // ledger, roster) names that slot. If either write fails, dm/state still names the old slot, which matches it, and a new host
  // starts from that consistent pair (re-applying the orders since) instead of from new units with old cursors.
  async _write(){
    const d=this._dirty; this._dirty={}; const out=[]; this._pc={}; let uj=null, slot=this._slot;
    try{ // everything is serialized here, before an await lets another order change S
      if(d.units||d.state){ const j=JSON.stringify(this._unitsDoc()); if(j!==this._slotJ){ uj=j; slot=1-this._slot; this._wid++; } }
      if(uj!=null) out.push([slot?PATHS.units2:PATHS.units,JSON.stringify({...JSON.parse(uj),wid:this._wid})]);
      if(d.log) out.push([PATHS.log,JSON.stringify({v:3,entries:S.log.slice(0,300)})]);
      if(d.units||d.state) out.push([PATHS.state,JSON.stringify({...this.stateDoc(),wid:this._wid,uslot:slot})]);
      if(d.view){ out.push([PATHS.pub,JSON.stringify(this.projectPublic())]);
        if(!S.game.fog||this.terrainReady()) for(const uid of this._visUids()) out.push([PATHS.vis+"/"+uid,JSON.stringify(this.project(S.roster[uid]?.team||0,uid))]);
        else this._dirty.view=true; } // fog without this map's terrain would see through hills: wait for it
    } finally{ this._pc=null; }
    const dm=out.filter(([p])=>p.startsWith("dm/")), rest=out.filter(([p])=>!p.startsWith("dm/"));
    let ok=true;
    for(const [p,b] of dm){ if(p===PATHS.state&&!ok) continue; const r=await this._put(p,b); if(p!==PATHS.log&&!r) ok=false; }
    if(ok){ this._slot=slot; if(uj!=null) this._slotJ=uj; } else { this._dirty.units=this._dirty.state=this._dirty.view=true; this.schedule(); return; } // no acks or results for orders that aren't saved yet
    for(let i=0;i<rest.length;i+=4) await Promise.all(rest.slice(i,i+4).map(([p,b])=>this._put(p,b)));
  },
  async _put(path,body){
    if(!S.isHost||!NET.db) return false; const j=typeof body==="string"?body:JSON.stringify(body); if(this._last[path]===j) return true;
    const key=path.startsWith(PATHS.units)?"units":path===PATHS.log?"log":path===PATHS.state?"state":"view";
    if(!this._leaseOk()){ this._dirty[key]=true; return false; } // written once the lease is renewed
    const doc=JSON.parse(j); doc.rev=++this._rc; doc.hs=this.hs; doc.ts=Date.now();
    try{ await NET.db.doc(path).set(doc); this._last[path]=j; this._gap=Math.max(400,this._gap-1000);
      if(NET.status.error&&NET.status.error!=="revoked"){ NET.status.error=null; HOOK.doc("net"); } return true; }
    catch(e){ const c=e?.code; console.warn(path,e);
      this._dirty[key]=true;
      if(c==="quota_exceeded"){ NET.status.error="The table's storage is full. Clear the log or the dead to make room."; HOOK.doc("net"); this._gap=5000; }
      else if(c==="invalid_argument"){ NET.status.error="The table couldn't save ("+path+"). It may be too large."; HOOK.doc("net"); this._gap=5000; }
      else if(c==="revoked"){ NET.status.error="revoked"; HOOK.doc("net"); this.stop(); return; }
      else this._gap=c==="resource_exhausted"?5000:Math.min(5000,this._gap*2);
      this.schedule(); return false; }
  },
  stateDoc(){ const top=W.stack[W.stack.length-1];
    return {v:3,game:S.game,turn:S.turn,teams:S.teams,obj:S.obj,roster:S.roster,ledger:S.ledger,cursors:this.cursors,undo:top?{id:top.id,label:top.label}:null,
    migrated:this.migrated,build:typeof BUILD_INFO!=="undefined"?BUILD_INFO:null}; },
  _unitsDoc(){ let doc={v:3,units:Object.fromEntries(S.units)}; if(JSON.stringify(doc).length>this.SIZE_CAP&&this.prune()) doc={v:3,units:Object.fromEntries(S.units)}; return doc; },
  prune(){ const r=S.turn.round;
    const gone=[...S.units.values()].filter(u=>(u.kind==="npc"&&u.status==="dead"&&!S.game.npcRespawn&&(u.deadRound??r)<r-5)
      ||(u.kind==="vehicle"&&u.status==="dead"&&(this._wreckSeen[u.id]??r)<r-3));
    gone.forEach(u=>W.del(u)); for(const n of [1,2]) if(gone.some(u=>u.pool&&u.team===n)) syncPool(n); return gone.length; },
  _visUids(){ for(const k in S.roster) if(S.roster[k]) this.seenUids.add(k); const s=new Set(this.seenUids); s.delete("local"); return [...s]; }, // once rostered, a uid keeps getting its (team 0 once removed) view
  fold(){
    if(S.ledger.length<=800) return;
    const keep=new Set(); for(const g of W.stack) for(const op of g.ops) if(op.t==="ledger") keep.add(op.id);
    const old=[], rest=[]; for(const e of S.ledger){ if(old.length<400&&!keep.has(e.id)) old.push(e); else rest.push(e); }
    const sums=new Map();
    for(const e of old){ // older epochs fold into their own sums: an undone new battle brings its epoch back
      const k=e.team+"|"+e.res+"|"+(e.epoch||1); const s=sums.get(k)||{id:"fold-"+rid(),team:+e.team,res:e.res,delta:0,why:"earlier rounds",epoch:e.epoch||1,ts:e.ts,round:e.round};
      s.delta+=e.delta; s.ts=Math.max(s.ts||0,e.ts||0); s.round=Math.max(s.round||0,e.round||0); sums.set(k,s); }
    S.ledger=[...[...sums.values()].filter(s=>s.delta),...rest]; this.mark("state");
  },

  /* ---------- projections (§7) ---------- */
  redact(u){ const o={}; for(const k of this.KEEP) if(u[k]!==undefined) o[k]=u[k]; return o; },
  _teamView(team){
    if(this._pc?.[team]) return this._pc[team];
    const units=visibleUnits(team).map(u=>u.team&&u.team!==team?this.redact(u):team&&u.spotted?{...u,spotted:{}}:u); // an own mine or cache doesn't say when the enemy found it
    const fog=S.game.fog, hid=e=>fog||e.priv; // priv: one side's line even without fog (an AT mine going down)
    const log=S.log.filter(e=>!e.secret&&(!hid(e)||!e.team||(team&&(e.team===team||e.tt===team)))).slice(0,60).map(e=>hid(e)&&e.team&&e.team!==team?this._asTarget(e):e);
    const v={units,log}; if(this._pc) this._pc[team]=v; return v;
  },
  // The side on the receiving end learns what hit it and the outcome, not the range, bearing or rolls that would place a hidden shooter.
  _asTarget(e){ return {...e,detail:String(e.detail||"").split(" → ").slice(1).join(" → ").replace(/\s*\([^)]*\)/g,"").replace(/\s*−\d+ armor/g,""),notes:""}; },
  _teams(){ const o={}; for(const n of [1,2]){ const T=S.teams[n]; o[n]={...T,start:{tickets:res(n,"tickets"),supply:res(n,"supply"),cp:res(n,"cp")},base:T.start}; if(S.game.fog) for(const k of this.OWN) delete o[n][k]; } return o; },
  OWN:["recon","used","wrecks"], // under fog each side's recon circles and vehicle pool go only to its own vis doc
  _own(team){ const T=S.game.fog&&S.teams[team]; if(!T) return null; const o={}; for(const k of this.OWN) if(T[k]!==undefined) o[k]=T[k]; return o; },
  _obj(){ const O=S.obj; if(O?.type==="Destruction"&&S.game.fog&&Array.isArray(O.phases)) return {...O,phases:O.phases.map(ph=>ph.map(c=>({poly:c.poly})))}; return O; }, // cache spots stay secret under fog
  _cap(doc){ if(JSON.stringify(doc).length>this.SIZE_CAP) doc.log=doc.log.slice(0,20); return doc; },
  projectPublic(){ const v=this._teamView(0);
    return this._cap({v:3,host:S.local?null:S.me.id,build:typeof BUILD_INFO!=="undefined"?BUILD_INFO:null,game:S.game,turn:S.turn,teams:this._teams(),obj:this._obj(),roster:S.roster,units:v.units,log:v.log}); },
  project(team,uid){ const v=this.adminUids.has(uid)?{units:[],log:[]}:this._teamView(+team||0); // admins read dm/* instead
    const own=this.adminUids.has(uid)?null:this._own(+team||0);
    return this._cap({v:3,team:+team||0,units:v.units,log:v.log,...(own?{own}:{}),fb:this.fb[uid]||[],done:this.done[uid]||[],ack:{p:+this.cursors["p:"+uid]||0,g:+this.cursors["g:"+uid]||0}}); },

  /* ---------- orders ---------- */
  // Order age is measured on the host's clock: each orders doc carries its writer's clock (ts), and a rewrite seen live gives that
  // writer's offset (skew), so a player whose clock is minutes off isn't refused. Docs in a subscription's first snapshot may be old: no offset.
  _observe(snap,admin){ const now=Date.now(), a=admin?"g":"p", init=!this._snaps[a]; this._snaps[a]=true;
    for(const d of snap?.docs||[]){ const k=a+":"+d.id, bt=+d.data()?.ts||0, o=this._obs[k];
      if(!o||o.ts!==bt){ this._obs[k]={ts:bt,at:now}; if(bt&&(o||!init)) this._skew[k]=now-bt; } } },
  _age(key,raw,now){ const sk=this._skew[key], ts=+raw.ts||0;
    if(sk!=null&&ts) return now-(ts+sk);
    return Math.max(now-(this._obs[key]?.at??now),ts&&ts<now-this.ORDER_TTL?Infinity:0); },
  onOrders(snap,admin){
    if(!S.isHost) return; this._observe(snap,admin); this._renewSoon();
    if(!this._leaseOk()){ this._pend[admin?"g":"p"]=snap; return; } let n=0; const now=Date.now();
    for(const d of snap?.docs||[]){
      const uid=d.id, body=d.data(); if(!body||!Array.isArray(body.q)) continue;
      const key=(admin?"g:":"p:")+uid; let cur=+this.cursors[key]||0;
      const items=body.q.filter(o=>o&&typeof o==="object"&&Number.isFinite(+o.seq)&&+o.seq>cur).sort((a,b)=>a.seq-b.seq).slice(0,NET.Q_MAX);
      if(!items.length) continue; this.seenUids.add(uid); if(admin) this.adminUids.add(uid);
      for(const raw of items){
        cur=+raw.seq; n++; const oid=String(raw.oid||"").slice(0,40)||rid();
        if(this._age(key,raw,now)>this.APPLY_BY){ this.feedback(uid,{oid,ok:false,msg:"That order expired before the host saw it."}); continue; }
        if(!this.allow(uid,now)){ this.feedback(uid,{oid,ok:false,msg:"Slow down: too many orders at once."}); continue; }
        const o={oid,seq:cur,type:String(raw.type||"").slice(0,40),actor:typeof raw.actor==="string"?raw.actor.slice(0,40):null,
          params:raw.params&&typeof raw.params==="object"&&!Array.isArray(raw.params)?clone(raw.params):{},ts:+raw.ts||now};
        const r=this.applyOrder(o,{uid,admin:!!admin,ai:false,host:false,team:+S.roster[uid]?.team||0});
        this.feedback(uid,{oid,ok:r.ok,msg:r.msg});
      }
      this.cursors[key]=cur; this.mark("state");
    }
    if(n){ this.tick(); if(typeof document!=="undefined"&&document.visibilityState==="hidden") this.flush(); } // a hidden tab's write timer may sleep
  },
  allow(uid,now=Date.now()){ const [max,win]=this.RATE; const a=(this.rate[uid]||[]).filter(t=>t>now-win); if(a.length>=max){ this.rate[uid]=a; return false; } a.push(now); this.rate[uid]=a; return true; },
  feedback(uid,f){ if(!uid) return; this.fb[uid]=[{oid:f.oid,ok:!!f.ok,msg:String(f.msg||"").slice(0,300),ts:Date.now()},...(this.fb[uid]||[])].slice(0,10);
    this.done[uid]=[[f.oid,f.ok?1:0],...(this.done[uid]||[])].slice(0,60); this.seenUids.add(uid); this.mark("view"); },
  _rollback(){ if(!W.group) return; const g=W.end(); if(g&&g.ops.length){ W.undo(); refreshSmokes(); } },
  applyOrder(o,ctx){
    let r;
    if(typeof ORD==="undefined") return {ok:false,msg:"The rules engine didn't load.",oid:o.oid};
    try{ r=ORD.apply(o,ctx)||{ok:false,msg:""}; }
    catch(e){ console.warn(e); this._rollback(); r={ok:false,msg:"That order hit an error and was rolled back."}; }
    this.markAll(); return {ok:!!r.ok,msg:String(r.msg||""),oid:o.oid};
  },

  /* ---------- clock: AI turns, turn timer, ledger fold ---------- */
  // Orders and Cleanup leave a human nothing to do against the AI or a GM, so they advance on their own (game.autoPhase, a GM dial).
  // Not in PvP (squad leaders talk in Orders), not AI vs AI (AI.step plays them) and not while the new-game wizard is setting up.
  autoPhase(){ const c=n=>S.teams[n]?.ctl;
    if(S.game.autoPhase===false||S.game.over||S.game.freeMove||phaseTeam()||ORD.held()) return false;
    if(c(1)===c(2)&&c(1)!=="gm") return false; return !(typeof UI!=="undefined"&&UI.busy); },
  aiTurn(){ if(ORD.held()) return false; const t=phaseTeam(); return t?S.teams[t]?.ctl==="ai":S.teams[1]?.ctl==="ai"&&S.teams[2]?.ctl==="ai"; },
  _later(ms){ if(this._laterT) return; this._laterT=setTimeout(()=>{ this._laterT=null; this.tick(); },Math.max(20,ms)); },
  tick(){
    if(!S.isHost||this._ticking||!this._leaseOk()) return; this._ticking=true; const now=Date.now();
    try{
      const rp=roundPhase(); if(rp!==this._rp){ this._rp=rp; this._rpAt=now; }
      for(const u of S.units.values()) if(u.kind==="vehicle"&&u.status==="dead"&&this._wreckSeen[u.id]==null) this._wreckSeen[u.id]=u.deadRound??S.turn.round;
      const ready=this.mapReady(); // no AI, Cleanup or timer on another map's hills and bases
      if(ready&&!S.game.over&&typeof ORD!=="undefined"&&+S.game.turnSeconds>0){
        if(!S.turn.phaseStart) W.set("turn",{phaseStart:now});
        const left=ORD.timerLeft(now);
        const tk=rp+"@"+S.turn.phaseStart; // a phase replayed (Undo + Resume, Set turn) starts a new clock and times out again
        if(left!=null&&left<=0&&this._timerRp!==tk){ this._timerRp=tk;
          const r=this.applyOrder({oid:rid(),seq:0,type:"phase",actor:null,params:{from:rp},ts:now},this.hostCtx());
          if(r.ok) W.log({kind:"system",actor:"Timer",team:null,result:"narration",text:"Time's up: the phase advances",detail:"",notes:`${S.game.turnSeconds} s per phase`}); }
      }
      if(ready&&typeof ORD!=="undefined"&&this.autoPhase()){ const wait=this._rpAt+this.AUTO_DELAY-now;
        if(wait>0) this._later(wait+20);
        else if(this.applyOrder({oid:rid(),seq:0,type:"phase",actor:null,params:{from:rp},ts:now},this.hostCtx()).ok){ this._rp=roundPhase(); this._rpAt=Date.now(); this._later(Math.min(this.AI_DELAY,this.AUTO_DELAY)+20); } }
      if(ready&&!S.game.over&&typeof AI!=="undefined"&&this.aiTurn()&&now-this._aiErrAt>5000){
        const rp0=roundPhase(), wait=this._rpAt+this.AI_DELAY-now;
        if(wait>0) this._later(wait+20);
        else { let adv=false;
          try{ adv=!!AI.step({uid:null,host:true,admin:true,ai:true}); }catch(e){ console.warn(e); this._rollback(); }
          if(!adv&&roundPhase()===rp0) this._aiErrAt=now; // stuck: back off instead of replaying the phase every second
          this.markAll(); const rp2=roundPhase(); if(rp2!==this._rp){ this._rp=rp2; this._rpAt=Date.now(); this._later(this.AI_DELAY+20); } }
      }
      this.fold(); NET._ensure();
    }catch(e){ console.warn(e); }
    finally{ this._ticking=false; }
  },

  /* ---------- v2 migration (§11) ---------- */
  async migrateV2(){
    const db=NET.db; const gs=db?await db.doc(PATHS.v2.game).get():null;
    if(!gs||!gs.exists){ this.initDefaults(); return false; }
    const all=async q=>(await q.get()).docs.map(x=>({...clone(x.data()),id:x.id})); // a failed read aborts the start (the next lease renewal retries): an empty board would be saved over the v2 game
    const [toks,hid,pls,rls]=await Promise.all([all(db.collection(PATHS.v2.tokens)),all(db.collection(PATHS.v2.hidden)),all(db.collection(PATHS.v2.players)),
      all(db.collection(PATHS.v2.rolls).orderBy("ts","desc").limit(60)).catch(e=>{ console.warn(e); return []; })]); // old rolls are only log history
    this.fromV2(clone(gs.data()),toks,hid,pls,rls); return true;
  },
  fromV2(d,toks=[],hid=[],pls=[],rls=[]){
    const num=(v,f)=>v==null||v===""||!Number.isFinite(+v)?f:+v;
    const teamN=t=>t===1||t==="1"||t==="blue"?1:t===2||t==="2"||t==="red"?2:0;
    const g=clone(DEFAULTS.game);
    g.map=MAPS.some(m=>m.id===d.map)?d.map:g.map; g.mode=MODES[d.mode]?d.mode:g.mode;
    g.suppDecay=num(d.suppDecay,g.suppDecay); g.flagTickets=num(d.flagTickets,g.flagTickets); g.freeMove=!!d.freeMove;
    if(typeof d.briefing==="string") g.briefing=d.briefing.slice(0,2000);
    if(Array.isArray(d.events)&&d.events.length) g.events=d.events.map(e=>String(e).slice(0,80));
    g.mission=d.mission==="RAAS"?"Advance and Secure":MISSIONS.some(m=>m[0]===d.mission)?d.mission:"Skirmish";
    g.type=d.raas?"RAAS":"free";
    const ph=Math.floor(num(d.phase,0));
    S.game=g; S.turn={round:Math.max(1,Math.floor(num(d.round,1))),phase:ph>5||ph<0?0:ph,phaseStart:Date.now()};
    S.teams={};
    for(const n of [1,2]){ let t=d.teams?.[n]; if(!t&&n===1&&!d.teams&&d.tickets!=null) t={tickets:d.tickets,supply:d.supply,cp:d.command}; t=t||{};
      const base=DEFAULTS.teams[n];
      S.teams[n]={...team0(),f:fac(t.f||base.f),u:typeof t.u==="string"&&t.u?t.u:base.u,ctl:["players","gm","ai"].includes(t.ctl)?t.ctl:base.ctl,
        used:t.used&&typeof t.used==="object"?clone(t.used):{},start:{tickets:num(t.tickets,250),supply:num(t.supply,10),cp:num(t.cp,2)},epoch:1,wrecks:[]}; }
    const R=d.raas;
    if(R&&Array.isArray(R.chain)&&R.chain.length){ const n=R.chain.length;
      const own=Array.isArray(R.own)&&R.own.length===n?R.own:R.chain.map((_,i)=>i===0?1:i===n-1?2:0);
      S.obj={type:"RAAS",layer:R.layer||null,layerName:R.layerName||"",map:R.map||g.map,lane:R.lane||"",chain:R.chain,own,
        v:Array.isArray(R.v)&&R.v.length===n?R.v:own.map(o=>o===1?100:o===2?-100:0),attacker:0,done:null};
    } else S.obj={type:"free"};
    S.ledger=[];
    const VMAP={truck:"truck",light:"light",boat:"tech",td:"td",apc:"apc",ifv:"ifv",tank:"mbt",heli:"heli",aheli:"aheli",spa:"spa"};
    const units=new Map();
    const conv=(t,secret)=>{
      if(!t||!t.id) return; const team=teamN(t.team), map=MAPS.some(m=>m.id===t.map)?t.map:g.map;
      const x=Math.round(num(t.x,0)), y=Math.round(num(t.y,0)); let u=null;
      if(t.kind==="pc"||t.kind==="npc"){
        let role=t.role==="at"?"lat":t.role; if(!ROLES[role]) role="rifle";
        const base={id:t.id,kind:t.kind,team,map,x,y,role,sq:num(t.sq,1),ft:t.ft||"A",faction:fac(t.faction||S.teams[team||1].f)};
        if(t.name) base.name=String(t.name).slice(0,32);
        if(t.kind==="pc"){ base.owner=t.owner||null; base.stats=t.stats&&typeof t.stats==="object"?clone(t.stats):clone(REC[role]||REC.rifle); }
        else base.tier=TIERS[t.tier]?t.tier:"rnf";
        u=freshSoldier(base);
        const status=["active","downed","dead"].includes(t.status)?t.status:"active", oldMax=num(t.maxHp,0)||u.maxHp;
        u.status=status; u.hp=status==="dead"?0:clamp(Math.round(num(t.hp,oldMax)/oldMax*u.maxHp),status==="active"?1:0,u.maxHp);
        for(const k of ["supp","cover","bleed","bleedLeft","bleeding","stabilized","setup","overwatch","used","deadRound"]) if(t[k]!=null) u[k]=clone(t[k]);
        if(!["none","light","hard"].includes(u.cover)) u.cover="none"; u.supp=num(u.supp,0); if(!u.used||typeof u.used!=="object") u.used={};
      } else if(t.kind==="vehicle"){
        const vt=VMAP[t.vtype]||(VEH[t.vtype]?t.vtype:"apc");
        const pl=t.name&&team?unitData(team)?.v?.find(e=>e[0]===t.name):null; // v2 deployed pool vehicles under their pool name: keep the slot tagged so recounts hold it
        u=makeVehicle(team||1,vt,{x,y},{id:t.id,map,...(pl?{pool:pl[0],tvalue:pl[3],respawnMin:pl[5]}:{})}); u.team=team;
        if(t.name) u.name=String(t.name).slice(0,32); if(num(t.tickets,null)!=null) u.tvalue=+t.tickets;
        const oldMax=num(t.maxHp,0)||u.maxHp, dead=t.status==="dead"||num(t.hp,1)<=0;
        u.status=dead?"dead":"active"; u.hp=dead?0:clamp(Math.round(num(t.hp,oldMax)/oldMax*u.maxHp),1,u.maxHp);
      } else if(t.kind==="marker"){
        const mt=MARKERS[t.mtype]?t.mtype:"obj"; u={id:t.id,kind:"marker",mtype:mt,team,map,x,y};
        if(t.name) u.name=String(t.name).slice(0,32); if(t.sq!=null) u.sq=num(t.sq,1);
        if(mt==="fob") u.supply=0; if(mt==="mine") u.spotted={}; if(mt==="smoke"){ u.r=num(t.r,15); u.until=num(t.until,S.turn.round+1); }
      }
      if(!u) return; if(secret) u.secret=true; units.set(u.id,u);
    };
    toks.forEach(t=>conv(t,false)); hid.forEach(t=>conv(t,true));
    S.units=units;
    S.roster={};
    for(const p of pls){ const team=teamN(p.team); if(!team||!p.id) continue; const pc=[...units.values()].find(u=>u.kind==="pc"&&u.owner===p.id);
      S.roster[p.id]={team,pc:pc?.id||null,ts:num(p.ts,Date.now())}; }
    S.log=rls.filter(r=>r&&r.id).map(r=>({id:r.id,ts:num(r.ts,Date.now()),round:null,kind:["check","attack","system","roll"].includes(r.kind)?r.kind:"system",
      actor:String(r.actor||""),team:null,result:String(r.result||""),text:String(r.text||""),detail:String(r.detail||""),notes:String(r.notes||""),by:r.by||null}))
      .sort((a,b)=>b.ts-a.ts).slice(0,300);
    this.cursors={}; this.migrated={from:"v2",ts:Date.now()};
    syncLayer(); refreshSmokes();
    W.log({kind:"system",actor:"Table",team:null,result:"narration",text:"This table was moved to v3 from its v2 save",
      detail:`${units.size} units, ${Object.keys(S.roster).length} players`,notes:"The GM can remove the old v2 data from the GM tab"});
  },
  async purgeV2(){
    const db=NET.db; if(!db||S.local||!S.isHost) return 0; let n=0;
    for(const c of [PATHS.v2.tokens,PATHS.v2.hidden,PATHS.v2.players,PATHS.v2.rolls])
      for(let pass=0;pass<50;pass++){ const s=await db.collection(c).limit(200).get().catch(()=>null); if(!s||s.empty) break;
        let del=0; for(const d of s.docs){ try{ await db.collection(c).doc(d.id).delete(); n++; del++; }catch(e){ console.warn(e); } } if(!del) break; }
    for(const p of [PATHS.v2.game,"locks/ai"]) await db.doc(p).delete().catch(()=>{});
    if(S.isHost) W.log({kind:"system",actor:"GM",team:null,result:"narration",text:"Removed the old v2 table data",detail:`${n} records`,notes:""});
    return n;
  },

  /* ---------- solo (§10) ---------- */
  seedDemo(live=false){
    S.units=new Map(); S.log=[]; S.ledger=[]; S.game=clone(DEFAULTS.game); S.turn={...clone(DEFAULTS.turn),phaseStart:Date.now()};
    S.teams=clone(DEFAULTS.teams); S.obj=clone(DEFAULTS.obj); S.roster={}; S.layer=null; refreshSmokes();
    W.stack=[]; W.group=null; this.cursors={}; this.fb={}; this.migrated=null; this._wreckSeen={};
    if(typeof AI!=="undefined"&&AI.reset) AI.reset();
    const me=S.me.id||"local", ctx=this.ctx();
    const gm=(type,params)=>this.applyOrder({oid:rid(),seq:0,type,actor:null,params,ts:Date.now()},ctx).ok;
    if(!gm("gm.game",{patch:{mode:"ai"}})) W.set("game",{mode:"ai"});
    gm("gm.layer",{layer:"Gorodok_RAAS_v1",factions:true});
    if(S.teams[1].ctl!=="players") W.set("teams",{1:{...S.teams[1],ctl:"players"}});
    if(S.teams[2].ctl!=="ai") W.set("teams",{2:{...S.teams[2],ctl:"ai"}});
    const meta=curMapMeta(S.game.map);
    let pc=null; const a=spawnSquad(1,"vet",mainOf(1)||{x:meta.w*.3,y:meta.h*.65});
    if(a.ok){ const sl=[...S.units.values()].find(u=>u.team===1&&u.sq===a.sq&&u.role==="sl");
      if(sl){ const stats=clone(REC.sl), hp=maxHpFor({kind:"pc",stats}); W.patch(sl,{kind:"pc",owner:me,stats,tier:null,name:"Sgt. Hale",hp,maxHp:hp}); pc=sl.id; } }
    W.set("roster",{[me]:{team:1,pc,ts:Date.now()}});
    spawnSquad(2,"vet",mainOf(2)||{x:meta.w*.65,y:meta.h*.35});
    const front=gm("gm.front",{})&&S.obj.chain?S.obj.chain[S.obj.own.indexOf(0)]:null; // skip the long walk from the mains
    gm("gm.tickets",{scale:"table"});
    if(!gm("gm.game",{patch:{fog:true}})) W.set("game",{fog:true});
    W.set("game",{briefing:`${live?"RAAS against the AI. Both sides push down the lane: take the next flag while you hold your own, and drain the enemy's tickets.":"Solo game against the AI."}${front?` The front line is ${front.n}: take it, then push down the lane. Your FOB and HAB sit on the flag behind you.`:""} ${live?"Players join from the lobby. GM tab, New game… picks another map or layer, more squads, or players on both teams.":"Share the artifact with your squad to play live."}`,mission:objOn()?"Advance and Secure":S.game.mission});
    if(!S.turn.phaseStart) W.set("turn",{phaseStart:Date.now()});
    W.log({kind:"system",actor:"Narrator",team:null,result:"narration",text:live?"RAAS game ready: your squad against an AI squad":"Solo game ready: your squad against an AI squad",
      detail:objOn()?`${S.obj.layerName||S.obj.layer}${S.obj.lane?", lane "+S.obj.lane:""}`:"Free play",notes:"Advance the turn from the turn box"});
    W.stack=[]; this.markAll(); this.flush();
  },
  saveLocal(){
    try{ localStorage.setItem(this.LOCAL_KEY,JSON.stringify({v:3,ts:Date.now(),state:this.stateDoc(),units:[...S.units.values()],log:S.log.slice(0,150)})); }
    catch(e){ console.warn("solo save failed",e); }
  },
  loadLocal(){
    try{ const raw=localStorage.getItem(this.LOCAL_KEY); if(!raw) return false; const d=JSON.parse(raw); if(!d||d.v!==3||!d.state) return false;
      this.applyDoc(PATHS.state,d.state); S.units=new Map((d.units||[]).filter(u=>u&&u.id).map(u=>[u.id,u])); refreshSmokes();
      S.log=(Array.isArray(d.log)?d.log:[]).slice(0,300); W.stack=[]; return true; }
    catch(e){ console.warn("solo load failed",e); return false; }
  },
  clearLocal(){ try{ localStorage.removeItem(this.LOCAL_KEY); }catch(e){} },
  // Leaving the page writes only what is still waiting: a solo table saves on every change, so writing it again at unload
  // would put back a save the player just cleared.
  unload(){ if(!S.isHost||S.local&&!this._schedT) return; try{ this.flush(); }catch(e){} },
};
