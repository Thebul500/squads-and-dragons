/* ============================== DATA LOADING & BOOT ==============================
 * The only file with load-time side effects: it ends with BOOT.start().
 * DATA fetches the published data files next to the page (data/, terrain/); BOOT wires HOOK to the map and panels.
 */
const DATA = {
  core:null, maps:{}, busy:{}, want:null, bad:{}, RETRY:5000,
  async json(url){ const r=await fetch(url); if(!r.ok) throw new Error(url+" "+r.status); return r.json(); },
  // Terrain ships as base64 text (artifacts don't serve raw binary); decoded back to the uint16 grid's bytes.
  async b64(url){ const r=await fetch(url); if(!r.ok) throw new Error(url+" "+r.status); const s=atob((await r.text()).trim()), u=new Uint8Array(s.length); for(let i=0;i<s.length;i++) u[i]=s.charCodeAt(i); return u.buffer; },
  loadCore(){
    return this.core||(this.core=(async()=>{
      const [ix,un]=await Promise.allSettled([this.json("data/layers/index.json"),this.json("data/units.json")]);
      S.layerIndex=ix.status==="fulfilled"?ix.value:(S.layerIndex||{});
      S.unitsData=un.status==="fulfilled"?un.value:(S.unitsData||{});
      const bad=[ix,un].filter(r=>r.status==="rejected");
      if(bad.length){ this.core=null; BOOT.say("Couldn't load "+(bad.length>1?"layer and faction data":ix.status==="rejected"?"the layer list":"faction data")+". Reload to retry.","fail"); bad.forEach(r=>console.error(r.reason)); }
      return !bad.length;
    })());
  },
  // Fetches once per map (cached); a failed fetch leaves no layers / flat terrain and is retried on the next call.
  fetchMap(id){
    return this.maps[id]||(this.maps[id]=(async()=>{
      const [ly,tr]=await Promise.allSettled([this.json(`data/layers/${id}.json`),this.b64(`terrain/${id}.txt`)]);
      const out={layers:ly.status==="fulfilled"&&Array.isArray(ly.value)?ly.value:null,buf:tr.status==="fulfilled"?tr.value:null};
      if(!out.layers||!out.buf){ delete this.maps[id]; console.warn("map data",id,ly.reason||"",tr.reason||""); }
      if(!out.layers&&S.layerIndex?.[id]?.length) BOOT.say(`Couldn't load the layers for ${curMapMeta(id).name}. Retrying…`,"fail");
      if(!out.buf) BOOT.say(`Couldn't load the terrain for ${curMapMeta(id).name}: line of sight is flat until it loads. Retrying…`,"fail");
      return out;
    })());
  },
  ensureMap(id){
    id=id||DEFAULTS.game.map; this.want=id;
    return this.busy[id]||(this.busy[id]=(async()=>{
      try{
        const {layers,buf}=await this.fetchMap(id);
        if(layers||!LAYERS[id]) LAYERS[id]=layers||[];
        this.bad[id]=layers&&buf?0:Date.now(); // stale() asks for another try a little later
        if(this.want!==id) return false; // a newer map was asked for while this one loaded
        if(TERRAIN.mapId!==id||(buf&&!TERRAIN.h)) setTerrain(id,buf);
        syncLayer(); refreshSmokes();
        BOOT.guard(()=>{ MAP.setMap(id); MAP.sync(); });
        BOOT.guard(()=>UI.dirty("map"));
        return true;
      } finally { delete this.busy[id]; }
    })());
  },
  // The map needs (re)loading: a different map, or the last fetch for it failed a while ago.
  stale(id){ return id!==TERRAIN.mapId||(!!this.bad[id]&&!this.busy[id]&&Date.now()-this.bad[id]>this.RETRY); },
};

const BOOT = {
  started:false, mapOk:false, waiting:false, last:{},
  say(msg,kind){ msg=String(msg||"").slice(0,240); if(!msg) return; const now=Date.now();
    if(this.last[msg]>now-4000) return; this.last[msg]=now;
    try{ UI.toast(msg,kind); }catch(e){ console.error(msg); } },
  guard(f){ try{ return f(); }catch(e){ console.error(e); this.say("Display error: "+(e?.message||e),"fail"); } },
  mapGuard(f){ if(this.mapOk) this.guard(f); },
  wire(){
    HOOK.unit=u=>{ this.mapGuard(()=>MAP.unit(u)); this.guard(()=>UI.dirty()); };
    HOOK.gone=u=>{ this.mapGuard(()=>MAP.gone(u)); this.guard(()=>UI.dirty()); };
    HOOK.doc=k=>{
      if((k==="game"||k==="view")&&S.game?.map&&DATA.stale(S.game.map)) DATA.ensureMap(S.game.map).catch(e=>this.fail(e));
      if(k==="view"&&NET.status.lastView) this.waiting=false;
      if(k==="obj"||k==="view"||k==="game"){ syncLayer(); this.mapGuard(()=>MAP.objectives()); }
      if(k==="view") this.mapGuard(()=>MAP.sync());
      this.guard(()=>UI.dirty(k));
    };
    HOOK.log=e=>this.guard(()=>UI.dirty("log"));
  },
  fail(e){ const m=e?.reason??e; console.error(m); if(/ResizeObserver loop/.test(String(m?.message||m))) return;
    this.say("Something went wrong: "+(m?.message||m||"unknown error"),"fail"); },
  async start(){
    if(this.started) return; this.started=true;
    if(typeof document!=="undefined"&&document.readyState==="loading") await new Promise(r=>document.addEventListener("DOMContentLoaded",r,{once:true}));
    window.addEventListener("error",e=>this.fail(e.error||e.message));
    window.addEventListener("unhandledrejection",e=>this.fail(e.reason));
    window.addEventListener("pagehide",()=>HOST.unload());
    if(typeof BUILD_INFO!=="undefined") console.info(`Squads & Dragons ${BUILD_INFO.commit}${BUILD_INFO.dirty?"+":""} (${BUILD_INFO.date})`);
    this.wire();
    this.guard(()=>UI.init());
    if(typeof L==="undefined") this.say("The map library didn't load. Check your connection and reload.","fail");
    else { this.mapOk=true; try{ MAP.init("map"); }catch(e){ this.mapOk=false; this.fail(e); } }
    this.guard(()=>UI.render());
    let online=false;
    const [,net]=await Promise.allSettled([DATA.loadCore(),NET.connect()]);
    if(net.status==="fulfilled") online=!!net.value?.online; else this.fail(net.reason);
    if(!online){
      await DATA.ensureMap(DEFAULTS.game.map).catch(e=>this.fail(e));
      try{ NET.startLocal(); UI.pendingPC=true; UI.playerView=true; }catch(e){ this.fail(e); }
    } else if(!S.me?.isDM&&!NET.status.lastView){
      this.waiting=true;
      setTimeout(()=>{ if(this.waiting&&!NET.status.lastView){ this.say("Waiting for the GM to open the table."); HOOK.doc("net"); } },5000);
    }
    await DATA.ensureMap(S.game.map).catch(e=>this.fail(e));
    this.mapGuard(()=>MAP.sync());
    this.guard(()=>UI.render());
  },
};

BOOT.start();
