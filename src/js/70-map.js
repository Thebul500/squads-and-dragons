/* ============================== MAP (Leaflet, CRS.Simple: 1 unit = 1 m, y down) ==============================
 * Reads S, NET.units() and pure engine queries. Never writes state: moves, picks and pings leave through callbacks.
 */
const MAP = (()=>{
  const COL = {blue:"#5b9be0",red:"#df5b4c",neutral:"#cfc7a4",acc:"#e2a83e",ok:"#6cc08b",bad:"#ef6a5b",smoke:"#b9bec4"};
  const EYE = 1.7, KP_ZOOM = -.5, LBL_ZOOM = -2.25, MINOR_ZOOM = -1;
  const MAP_CSS = `
.tok .pax{position:absolute;bottom:-8px;right:-8px;font-family:var(--f-mono);font-size:9.5px;font-weight:600;background:#0b0f14;color:var(--ink);border:1px solid var(--line);border-radius:7px;padding:0 4px;line-height:13px}
.tok .hd{position:absolute;left:50%;top:50%;width:0;height:0;pointer-events:none}
.tok .hd::after{content:"";position:absolute;left:-1.5px;bottom:0;width:3px;height:24px;background:#0b0f14;border-radius:2px;box-shadow:0 0 0 1px #fff6}
.tok.vehicle span{position:relative;z-index:1}
.tok.vs-damaged{border-color:var(--warn);box-shadow:0 0 0 2px var(--warn),0 2px 6px #000a}
.tok.vs-critical{border-color:var(--bad);box-shadow:0 0 0 2px var(--bad),0 2px 6px #000a;animation:pulse 1s infinite}
.tok.cache{background:repeating-linear-gradient(45deg,#7d6236 0 4px,#5e4824 4px 8px);color:#fff}
.tok.smk{background:#b9bec4;opacity:.8;width:20px;height:20px}
.tok.tgt{outline:2px dashed var(--accent);outline-offset:3px}
.tok-w.big .tok{scale:1.3}
.m-lbl{font-family:var(--f-mono);font-size:11.5px;background:var(--panel);color:var(--ink);border:1px solid var(--line);border-radius:4px;padding:3px 7px;white-space:nowrap;box-shadow:0 2px 8px #0008;pointer-events:none;line-height:1.4;font-variant-numeric:tabular-nums}
.m-lbl .ok{color:var(--ok)} .m-lbl .bad{color:var(--bad)} .m-lbl .warn{color:var(--warn)} .m-lbl .dim{color:var(--dim)}
.m-ghost{width:18px;height:18px;border-radius:50%;border:2px dashed var(--accent);background:#e2a83e40;box-sizing:border-box}
.m-confirm{position:absolute;top:56px;left:50%;transform:translateX(-50%);z-index:650;display:flex;flex-wrap:wrap;justify-content:center;align-items:center;gap:8px;background:var(--panel);border:1px solid var(--accent);border-radius:6px;padding:6px 8px 6px 12px;box-shadow:0 4px 18px #0008;max-width:calc(100% - 24px)}
.m-confirm span{font-family:var(--f-mono);font-size:12px;font-variant-numeric:tabular-nums}
.m-kp{font-family:var(--f-mono);font-size:10px;font-weight:600;color:#ffffffa0;text-shadow:0 0 2px #000,0 0 2px #000;pointer-events:none;white-space:nowrap}
.m-hex{font-family:var(--f-display);font-weight:700;font-size:11px;color:#fff;text-shadow:0 0 3px #000,0 0 2px #000;white-space:nowrap;pointer-events:none;text-align:center;line-height:1.05}
.m-hex small{display:block;font-family:var(--f-mono);font-size:9.5px;font-weight:600}
.leaflet-container.m-cross{cursor:crosshair}
@media (pointer:coarse){.m-confirm .btn{min-height:40px;min-width:76px}}
@media (max-width:900px),(pointer:coarse){.m-confirm{top:auto;bottom:calc(10px + var(--over,0px));width:calc(100% - 20px)}}
@media (prefers-reduced-motion:reduce){.tok.vs-critical{animation:none}}`;
  let lm=null, curId=null, overlay=null, sel=null, picking=null, prev=null, ruler=null, los=null, kpKey="";
  let gridL, lblL, kpL, objL, auxL, dcL, ringL, ghostL, toolL, pickL, curL, fxL, confirmEl=null, readoutEl=null;
  const marks=new Map(), aux=new Map(), dirty=new Set(), off=new Map();
  let full=false, objDirty=false, raf=0, watchKey="", hover=null, hoverRaf=0;
  const wasIn=new Map();
  const COARSE = () => typeof matchMedia==="function"&&matchMedia("(pointer:coarse)").matches;
  const ll = (x,y) => L.latLng(-y,x);
  const xy = latlng => ({x:latlng.lng,y:-latlng.lat});
  const meta = () => curMapMeta(S.game.map);
  const rnd = p => ({x:Math.round(p.x),y:Math.round(p.y)});
  const inMap = p => { const m=meta(); return p.x>=0&&p.y>=0&&p.x<=m.w&&p.y<=m.h; };
  const clampMap = p => { const m=meta(); return {x:clamp(p.x,0,m.w),y:clamp(p.y,0,m.h)}; };
  const myTeam = () => { try{ return (typeof NET!=="undefined"&&NET.myTeam&&NET.myTeam())||1; }catch(e){ return 1; } };
  const tcls = t => !t?"neutral":t===myTeam()?"blue":"red";
  const tcol = t => COL[tcls(t)];
  const playerView = () => typeof UI!=="undefined"&&!!UI.playerView;
  const source = () => { try{ if(typeof NET!=="undefined"&&NET.units) return NET.units()||[]; }catch(e){ console.warn(e); } return [...S.units.values()]; };
  const drawable = u => !!u&&u.map===S.game.map&&!u.in&&Number.isFinite(+u.x)&&Number.isFinite(+u.y);
  const canMove = u => { try{ return !!u&&typeof M.canMove==="function"&&!!M.canMove(u); }catch(e){ return false; } };
  const hasTerrain = () => !!TERRAIN.h&&TERRAIN.mapId===S.game.map;
  const elev = p => hasTerrain()?Math.round(elevation(p.x,p.y)):null;
  const toast = (m,k) => { if(typeof UI!=="undefined"&&UI.toast) UI.toast(m,k); else console.warn(m); };
  const icon = (html,anchor=[0,0]) => L.divIcon({className:"",iconSize:null,iconAnchor:anchor,html});
  const label1 = (p,html,layer,anchor=[-14,-14]) => L.marker(ll(p.x,p.y),{interactive:false,keyboard:false,icon:icon(`<div class="m-lbl">${html}</div>`,anchor)}).addTo(layer);
  function schedule(){ if(!raf) raf=requestAnimationFrame(frame); }
  function prompt(t){ try{ M.onPrompt&&M.onPrompt(t); }catch(e){ console.warn(e); } }

  /* ---------- weapons for ruler bands and rings ---------- */
  function weaponsOf(u){
    if(!u) return [];
    if(isSoldier(u)) return Object.keys(ROLES[u.role]?.items||{}).filter(k=>WEAPONS[k]?.dmg&&WEAPONS[k].rng>1).map(k=>({n:WEAPONS[k].n,r:WEAPONS[k].rng*ZONE}));
    if(u.kind==="vehicle") return (VEH[u.vtype]?.w||[]).map(w=>({n:w.n,r:w.rng*ZONE}));
    return [];
  }
  function bands(u,d){ return weaponsOf(u).map(w=>`${esc(w.n)}: ${d<=w.r?'<span class="ok">in range</span>':d<=w.r*2?'<span class="warn">disadvantage</span>':'<span class="bad">out of range</span>'}`).join("<br>"); }
  const fmtElev = (a,b) => { const ea=elev(a), eb=elev(b); if(ea==null) return ""; const dz=eb-ea; return ` · ${dz>=0?"↑":"↓"}${Math.abs(dz)} m`; };

  /* ---------- tokens ---------- */
  function paxCount(v){ let n=0; for(const x of S.units.values()) if(x.in===v.id) n++; return n; }
  function tokHtml(u){
    const veh=u.kind==="vehicle", mk=u.kind==="marker"||u.kind==="cache", vs=veh?vstate(u):"";
    const tgt=picking&&picking.kind==="unit"&&(!picking.filter||safeFilter(u));
    const cls=["tok",mk?"marker":veh?"vehicle":"",u.kind==="npc"?"npc":"",u.kind==="cache"?"cache":"",u.mtype==="smoke"?"smk":"",tcls(u.team),sel===u.id?"sel":"",u.secret?"hidden":"",
      u.status==="downed"?"downed":"",u.status==="dead"?"dead":"",vs==="DAMAGED"?"vs-damaged":vs==="CRITICAL"?"vs-critical":"",tgt?"tgt":""].filter(Boolean).join(" ");
    const hp=typeof u.hp==="number"&&u.maxHp?clamp(u.hp/u.maxHp*100,0,100):null;
    const flags=[u.supp?`S${u.supp}`:"",u.bleeding?"B":"",u.setup?"⊥":"",u.overwatch?"OW":"",u.needReload?"R":"",u.cover==="hard"?"H":u.cover==="light"?"L":"",
      u.mtype==="fob"&&u.supply!=null?`${u.supply}SP`:"",veh&&u.cargo?`C${u.cargo}`:"",u.mtype==="smoke"&&u.until?`R${u.until}`:""].filter(Boolean).join(" ");
    const ft=isSoldier(u)&&u.sq?`${u.sq}${u.ft&&u.ft!=="SL"?u.ft:""}`:u.mtype==="rally"&&u.sq?String(u.sq):"";
    const pax=veh?paxCount(u):0, hd=veh&&Number.isFinite(+u.heading)&&u.status!=="dead"?`<i class="hd" style="transform:rotate(${+u.heading}deg)"></i>`:"";
    const name=label(u)+(veh&&vs!=="OPERATIONAL"?` · ${vs}`:"");
    return `<div class="${cls}" title="${esc(name)}">${hd}<span>${esc(abbr(u))}</span>${ft?`<div class="ft">${esc(ft)}</div>`:""}`
      +(hp!==null?`<div class="hpb"><i style="width:${hp}%;background:${hp>50?"var(--ok)":hp>25?"var(--warn)":"var(--bad)"}"></i></div>`:"")
      +(flags?`<div class="st">${esc(flags)}</div>`:"")+(pax?`<div class="pax">${pax}</div>`:"")+`<div class="lbl">${esc(name)}</div></div>`;
  }
  function size(u){ return u.kind==="vehicle"?[42,28]:u.kind==="marker"||u.kind==="cache"?(u.mtype==="smoke"?[20,20]:[24,24]):[32,32]; }
  function auxFor(u){
    if(u.kind!=="marker") return null;
    if(u.mtype==="fob") return {k:`fob${u.team}${tcls(u.team)}`,r:BUILD.fob.r,o:{color:tcol(u.team),weight:1,dashArray:"4 6",fillOpacity:.04,interactive:false}};
    if(u.mtype==="smoke") return {k:"smk",r:u.r||15,o:{color:COL.smoke,weight:1,fillColor:COL.smoke,fillOpacity:.45,interactive:false}};
    return null;
  }
  function drawAux(u){
    const a=auxFor(u), cur=aux.get(u.id);
    if(!a){ if(cur){ cur.remove(); aux.delete(u.id); } return; }
    if(cur&&cur._k===a.k){ cur.setLatLng(ll(u.x,u.y)); cur.setRadius(a.r); return; }
    if(cur) cur.remove(); const c=L.circle(ll(u.x,u.y),{radius:a.r,...a.o}).addTo(auxL); c._k=a.k; aux.set(u.id,c);
  }
  function dropMark(id){ off.delete(id); const mk=marks.get(id); if(mk){ mk.remove(); marks.delete(id); } const a=aux.get(id); if(a){ a.remove(); aux.delete(id); } }
  function render(u){
    if(!drawable(u)){ dropMark(u.id); return; }
    drawAux(u);
    const drag=!COARSE()&&M.tool==="select"&&!picking&&u.kind!=="cache"&&canMove(u);
    const html=tokHtml(u), big=COARSE(); let mk=marks.get(u.id);
    if(!mk){
      const [w,h]=size(u);
      mk=L.marker(ll(u.x,u.y),{icon:L.divIcon({className:"tok-w"+(big?" big":""),html,iconSize:[w,h],iconAnchor:[w/2,h/2]}),draggable:drag,autoPan:false,riseOnHover:true,keyboard:true,title:""}).addTo(lm);
      mk._id=u.id; mk._html=html; mk._big=big; marks.set(u.id,mk);
      mk.on("click",ev=>{ L.DomEvent.stopPropagation(ev); let cp=null; try{ cp=ev.originalEvent&&lm.mouseEventToContainerPoint(ev.originalEvent); }catch(e){} tokenClick(mk._id,cp); });
      mk.on("keypress",ev=>{ if(ev.originalEvent?.key==="Enter") tokenClick(mk._id); });
      mk.on("dragstart",()=>{ const t=S.units.get(mk._id); if(!t) return; mk._drag=true; mk._from={x:t.x,y:t.y}; off.delete(mk._id); place(mk); clearPreview(); });
      mk.on("drag",ev=>{ const t=S.units.get(mk._id); if(!t||!mk._from) return; const q=clampMove(t,mk._from,xy(ev.target.getLatLng())); drawGhost(ghostL,t,mk._from,q); });
      mk.on("dragend",ev=>{ mk._drag=false; ghostL.clearLayers(); const t=S.units.get(mk._id), from=mk._from; mk._from=null; if(!t||!from) return;
        const q=clampMove(t,from,xy(ev.target.getLatLng())); if(dist(from,q)<1){ render(t); return; } commit(t,q); });
    } else {
      if(!mk._drag&&!mk._pending) mk.setLatLng(ll(u.x,u.y));
      if(!mk._drag&&(mk._html!==html||mk._big!==big)){ const [w,h]=size(u); mk.setIcon(L.divIcon({className:"tok-w"+(big?" big":""),html,iconSize:[w,h],iconAnchor:[w/2,h/2]})); mk._html=html; mk._big=big; }
      if(mk.dragging&&!mk._drag){ drag?mk.dragging.enable():mk.dragging.disable(); }
    }
    mk.setZIndexOffset(sel===u.id?1000:u.kind==="marker"?-500:u.kind==="vehicle"?200:0); place(mk);
  }
  /* ---------- declutter: tokens closer on screen than a token's width fan out around their centre (display only) ---------- */
  function place(mk){ const el=mk.getElement&&mk.getElement(), t=el&&el.firstElementChild; if(!t) return; const o=off.get(mk._id);
    t.style.translate=o?`${o[0]}px ${o[1]}px`:""; }
  function declutter(){
    if(!lm||!curId||!lm._loaded) return; const D=COARSE()?46:36, pts=[]; // before setMap's fitBounds Leaflet can't project a point
    for(const [id,mk] of marks){ const u=S.units.get(id); if(!u||u.kind==="marker"||u.kind==="cache"||mk._drag) continue; pts.push({id,mk,p:lm.latLngToContainerPoint(mk.getLatLng())}); }
    const par=pts.map((_,i)=>i), f=i=>par[i]===i?i:(par[i]=f(par[i])), groups=new Map(), next=new Map();
    for(let i=0;i<pts.length;i++) for(let j=i+1;j<pts.length;j++) if(pts[i].p.distanceTo(pts[j].p)<D) par[f(i)]=f(j);
    pts.forEach((q,i)=>{ const r=f(i); if(!groups.has(r)) groups.set(r,[]); groups.get(r).push(q); });
    for(const g of groups.values()){ if(g.length<2) continue; g.sort((a,b)=>a.id<b.id?-1:1);
      const cx=g.reduce((a,q)=>a+q.p.x,0)/g.length, cy=g.reduce((a,q)=>a+q.p.y,0)/g.length;
      g.forEach((q,i)=>{ const r=D*.72*Math.sqrt(i+.5), a=i*2.39996; next.set(q.id,[Math.round(cx+r*Math.cos(a)-q.p.x),Math.round(cy+r*Math.sin(a)-q.p.y)]); }); } // a sunflower spiral packs any count evenly
    off.clear(); dcL.clearLayers();
    for(const q of pts){ const o=next.get(q.id); if(o){ off.set(q.id,o); const t=lm.containerPointToLatLng(q.p.add(L.point(o[0],o[1])));
      L.polyline([q.mk.getLatLng(),t],{color:"#fff",weight:1,opacity:.45,interactive:false}).addTo(dcL); L.circleMarker(q.mk.getLatLng(),{radius:2,weight:1,color:"#0b0f14",fillColor:"#fff",fillOpacity:.8,interactive:false}).addTo(dcL); }
      place(q.mk); }
  }
  function renderId(id){ const u=S.units.get(id); if(u) render(u); else dropMark(id); }
  function fullSync(){
    const list=source().filter(drawable), live=new Set(list.map(u=>u.id));
    for(const id of [...marks.keys()]) if(!live.has(id)) dropMark(id);
    for(const id of [...aux.keys()]) if(!live.has(id)) dropMark(id);
    list.forEach(render);
  }
  function frame(){
    raf=0; if(!lm) return;
    if(full||(dirty.size&&playerView())){ full=false; dirty.clear(); fullSync(); }
    else if(dirty.size){ const ids=[...dirty]; dirty.clear(); ids.forEach(renderId); }
    if(objDirty){ objDirty=false; drawObjectives(); }
    declutter();
    if(prev){ const u=S.units.get(prev.id); if(!u||u.x!==prev.at.x||u.y!==prev.at.y||!canMove(u)) clearPreview(); }
    drawSel();
  }

  /* ---------- selection rings ---------- */
  function drawSel(){
    ringL.clearLayers(); const u=sel&&S.units.get(sel); if(!u||u.map!==S.game.map) return;
    const p=posOf(u), c=ll(p.x,p.y), live=isSoldier(u)?u.status==="active":u.kind==="vehicle"?u.status!=="dead":false;
    if(live&&!u.in&&!S.game.freeMove){
      const o=phaseOrigin(u).o||p; L.circle(ll(o.x,o.y),{radius:moveLimit(u),color:COL.ok,weight:1,dashArray:"4 6",fillOpacity:.03,interactive:false}).addTo(ringL);
      const left=moveBudgetLeft(u); if(left>1) L.circle(c,{radius:left,color:COL.ok,weight:1.6,fillOpacity:.06,interactive:false}).addTo(ringL);
    }
    if(live){ let w=null; try{ w=weaponOf(u); }catch(e){} if(w&&w.rng){ const r=w.rng*ZONE;
      L.circle(c,{radius:r,color:COL.red,weight:1.3,opacity:.75,fill:false,interactive:false}).addTo(ringL);
      L.circle(c,{radius:r*2,color:COL.red,weight:1,opacity:.4,dashArray:"3 6",fill:false,interactive:false}).addTo(ringL); } }
    if(live&&u.role==="sl") L.circle(c,{radius:EARSHOT,color:COL.acc,weight:1,dashArray:"3 4",fill:false,interactive:false}).addTo(ringL);
  }

  /* ---------- movement preview (tap-to-move and drag) ---------- */
  function clampMove(u,from,p){
    p=clampMap(p); const d=dist(from,p);
    if(u.kind==="marker"||u.kind==="cache"||S.game.freeMove) return {...rnd(p),d,want:p,clamped:false,left:Infinity};
    const left=moveBudgetLeft(u); if(d<=left) return {...rnd(p),d,want:p,clamped:false,left};
    const k=d>0?left/d:0; const q={x:from.x+(p.x-from.x)*k,y:from.y+(p.y-from.y)*k}; return {...rnd(q),d:left,want:p,clamped:true,left};
  }
  function moveText(u,from,q){
    let t=`${Math.round(q.d)} m · ${(q.d/ZONE).toFixed(1)} zones${fmtElev(from,q)}`;
    if(Number.isFinite(q.left)) t+=q.clamped?` · <span class="warn">stops at the limit</span>`:` · ${Math.max(0,Math.round(q.left-q.d))} m left`;
    return t;
  }
  function drawGhost(layer,u,from,q){
    layer.clearLayers();
    if(q.clamped) L.polyline([ll(q.x,q.y),ll(q.want.x,q.want.y)],{color:COL.bad,weight:2,opacity:.6,dashArray:"3 6",interactive:false}).addTo(layer);
    L.polyline([ll(from.x,from.y),ll(q.x,q.y)],{color:COL.acc,weight:3,dashArray:"8 6",interactive:false}).addTo(layer);
    L.marker(ll(q.x,q.y),{interactive:false,keyboard:false,icon:L.divIcon({className:"",iconSize:[18,18],iconAnchor:[9,9],html:'<div class="m-ghost"></div>'})}).addTo(layer);
    label1(q,moveText(u,from,q),layer);
  }
  function preview(u,p){
    const from={x:u.x,y:u.y}, q=clampMove(u,from,p); if(q.d<1){ clearPreview(); return; }
    prev={id:u.id,p:{x:q.x,y:q.y},at:from}; drawGhost(ghostL,u,from,q);
    confirmEl.querySelector("span").innerHTML=`${esc(label(u))}: ${moveText(u,from,q)}`; confirmEl.hidden=false;
  }
  function clearPreview(){ if(!prev) return; prev=null; ghostL&&ghostL.clearLayers(); if(confirmEl) confirmEl.hidden=true; }
  function commit(u,q){
    const mk=marks.get(u.id), p={x:Math.round(q.x),y:Math.round(q.y)};
    if(mk){ mk._pending=true; mk.setLatLng(ll(p.x,p.y)); }
    const done=()=>{ if(mk) mk._pending=false; dirty.add(u.id); schedule(); };
    let r; try{ r=M.onMove?M.onMove(u,p):null; }catch(e){ console.warn(e); done(); return; }
    Promise.resolve(r).catch(e=>console.warn(e)).finally(done);
  }

  /* ---------- tools ---------- */
  function setTool(t){
    if(!["select","ruler","los","ping"].includes(t)) t="select"; if(picking) endPick(null); M.tool=t; ruler=null; los=null; toolL&&toolL.clearLayers(); if(t!=="select") clearPreview();
    document.querySelectorAll(".tools [data-tool]").forEach(b=>b.classList.toggle("on",b.dataset.tool===t)); cursorStyle(); full=true; schedule();
  }
  function cursorStyle(){ if(lm) lm.getContainer().classList.toggle("m-cross",M.tool!=="select"||!!(picking&&picking.kind==="point")); }
  function drawRuler(a,b){
    toolL.clearLayers(); const d=dist(a,b), u=sel&&S.units.get(sel);
    L.polyline([ll(a.x,a.y),ll(b.x,b.y)],{color:COL.acc,weight:3,dashArray:"6 6",interactive:false}).addTo(toolL);
    L.circleMarker(ll(a.x,a.y),{radius:4,color:COL.acc,interactive:false}).addTo(toolL);
    const bd=u?bands(u,d):"";
    label1(b,`${Math.round(d)} m · ${(d/ZONE).toFixed(1)} zones${fmtElev(a,b)}${bd?`<br><span class="dim">${esc(label(u))}</span><br>${bd}`:""}`,toolL);
  }
  function drawLos(a,b){
    toolL.clearLayers(); const r=lineOfSight(a,b,{eyeA:EYE,eyeB:EYE}), d=dist(a,b), ea=elev(a), eb=elev(b);
    if(r.clear) L.polyline([ll(a.x,a.y),ll(b.x,b.y)],{color:COL.ok,weight:3,interactive:false}).addTo(toolL);
    else { const at=r.at||a; L.polyline([ll(a.x,a.y),ll(at.x,at.y)],{color:COL.ok,weight:3,interactive:false}).addTo(toolL);
      L.polyline([ll(at.x,at.y),ll(b.x,b.y)],{color:COL.bad,weight:3,dashArray:"6 5",interactive:false}).addTo(toolL);
      L.circleMarker(ll(at.x,at.y),{radius:5,color:COL.bad,fillOpacity:.8,interactive:false}).addTo(toolL); }
    L.circleMarker(ll(a.x,a.y),{radius:4,color:COL.ok,interactive:false}).addTo(toolL);
    const why=r.clear?'<span class="ok">Line of sight clear</span>':`<span class="bad">Blocked by ${esc(r.by||"terrain")}</span>${r.at?` at ${Math.round(dist(a,r.at))} m`:""}`;
    label1(b,`${why}<br>${Math.round(d)} m · ${(d/ZONE).toFixed(1)} zones${ea!=null?`<br><span class="dim">from ${ea} m → to ${eb} m (eyes ${EYE} m)</span>`:`<br><span class="dim">no terrain data</span>`}`,toolL);
  }
  function toolPoint(p){
    if(M.tool==="ruler"){ if(!ruler||ruler.done){ ruler={a:p}; toolL.clearLayers(); L.circleMarker(ll(p.x,p.y),{radius:4,color:COL.acc,interactive:false}).addTo(toolL); } else { ruler.done=true; drawRuler(ruler.a,p); } return true; }
    if(M.tool==="los"){ if(!los||los.done){ los={a:p}; toolL.clearLayers(); L.circleMarker(ll(p.x,p.y),{radius:4,color:COL.ok,interactive:false}).addTo(toolL); } else { los.done=true; drawLos(los.a,p); } return true; }
    if(M.tool==="ping"){ sendPing(p); return true; }
    return false;
  }
  function sendPing(p){ p=rnd(p); M.showPing({...p,map:S.game.map}); try{ M.onPingSend&&M.onPingSend(p); }catch(e){ console.warn(e); } }

  /* ---------- picking ---------- */
  function safeFilter(u){ if(!picking?.filter) return true; try{ return !!picking.filter(u); }catch(e){ return false; } }
  function endPick(v){ const pk=picking; if(!pk) return; picking=null; pickL.clearLayers(); prompt(null); cursorStyle(); full=true; schedule(); pk.res(v); }
  function drawPickAids(cursor){
    pickL.clearLayers(); const pk=picking; if(!pk) return; const from=pk.from&&S.units.get(pk.from.id)||pk.from; const o=from?posOf(from):null;
    if(o&&pk.range) L.circle(ll(o.x,o.y),{radius:pk.range,color:COL.acc,weight:1.5,dashArray:"5 5",fillOpacity:.04,interactive:false}).addTo(pickL);
    if(o&&cursor&&pk.kind==="point"){ const d=dist(o,cursor), over=pk.range&&d>pk.range;
      L.polyline([ll(o.x,o.y),ll(cursor.x,cursor.y)],{color:over?COL.bad:COL.acc,weight:2,dashArray:"6 6",interactive:false}).addTo(pickL);
      label1(cursor,`${Math.round(d)} m${pk.range?` / ${Math.round(pk.range)} m`:""}${over?' <span class="bad">too far</span>':""}`,pickL); }
  }
  function cancelAll(){ if(picking){ endPick(null); return true; } if(prev){ clearPreview(); return true; } if(ruler||los){ ruler=null; los=null; toolL.clearLayers(); return true; } return false; }

  /* ---------- clicks ---------- */
  // Stacked tokens: the nearest pickable unit within a token's width of the click
  function nearPick(c){ let best=null, bd=COARSE()?30:22;
    for(const o of source()){ if(!drawable(o)||!safeFilter(o)) continue; const k=off.get(o.id), d=c.distanceTo(lm.latLngToContainerPoint(ll(o.x,o.y)).add(L.point(k?k[0]:0,k?k[1]:0))); if(d<bd){ bd=d; best=o; } } // where the token is drawn
    return best&&S.units.get(best.id)||best; }
  function tokenClick(id,cp){
    const u=S.units.get(id); if(!u) return;
    if(picking){ if(picking.kind==="point"){ endPick({point:rnd(posOf(u))}); return; }
      const alt=cp&&nearPick(cp); if(alt){ endPick({unit:alt}); return; } // stacked tokens: the one under the pointer, not the one drawn on top
      if(!safeFilter(u)){ prompt(`${label(u)} can't be picked. ${picking.prompt||""} (Esc to cancel)`); return; }
      endPick({unit:u}); return; }
    if(M.tool!=="select"){ toolPoint(posOf(u)); return; }
    const su=sel&&S.units.get(sel); // a marker under a moving unit's destination is a place, not a selection
    if(u.kind==="marker"&&su&&su.id!==u.id&&drawable(su)&&canMove(su)){ preview(su,clampMap(cp?xy(lm.containerPointToLatLng(cp)):posOf(u))); return; }
    clearPreview();
    if(M.onSelect){ try{ M.onSelect(id); }catch(e){ console.warn(e); } } else M.select(id);
  }
  function mapClick(e){
    const p=clampMap(xy(e.latlng));
    if(picking){ if(picking.kind==="point") endPick({point:rnd(p)}); else { const alt=nearPick(e.containerPoint||lm.latLngToContainerPoint(e.latlng)); if(alt) endPick({unit:alt}); } return; }
    if(e.originalEvent?.altKey){ sendPing(p); return; }
    if(toolPoint(p)) return;
    const u=sel&&S.units.get(sel);
    if(u&&drawable(u)&&canMove(u)){ preview(u,p); return; }
    if(sel){ clearPreview(); if(M.onSelect){ try{ M.onSelect(null); }catch(err){ console.warn(err); } } else M.select(null); }
  }
  function mouseMove(e){
    const p=xy(e.latlng), inside=inMap(p);
    if(readoutEl){ const z=inside?elev(p):null; readoutEl.textContent=inside?`${gridRef(p.x,p.y)} · ${Math.round(p.x)} m E · ${Math.round(p.y)} m S${z!=null?` · ${z} m elev`:""}`:"Off map"; }
    if(inside&&typeof NET!=="undefined"&&NET.presence){ try{ NET.presence({cur:[Math.round(p.x),Math.round(p.y)],map:S.game.map}); }catch(err){} }
    hover=p; if(!hoverRaf) hoverRaf=requestAnimationFrame(()=>{ hoverRaf=0; const h=hover; if(!h) return;
      if(picking) drawPickAids(clampMap(h));
      else if(M.tool==="ruler"&&ruler&&!ruler.done) drawRuler(ruler.a,clampMap(h));
      else if(M.tool==="los"&&los&&!los.done) drawLos(los.a,clampMap(h)); });
  }

  /* ---------- grid (Squad 300 m squares, 100 m keypads) ---------- */
  function drawGrid(m){
    gridL.clearLayers(); lblL.clearLayers(); kpL.clearLayers(); kpKey="";
    for(let x=0;x<=m.w+1;x+=100){ const maj=x%GRID===0; L.polyline([ll(x,0),ll(x,m.h)],{color:"#000",opacity:maj?.55:.22,weight:maj?1.4:.7,interactive:false,className:maj?"g-maj":"g-min"}).addTo(gridL); }
    for(let y=0;y<=m.h+1;y+=100){ const maj=y%GRID===0; L.polyline([ll(0,y),ll(m.w,y)],{color:"#000",opacity:maj?.55:.22,weight:maj?1.4:.7,interactive:false,className:maj?"g-maj":"g-min"}).addTo(gridL); }
    for(let x=0;x<m.w;x+=GRID) for(let y=0;y<m.h;y+=GRID)
      L.marker(ll(x+8,y+6),{interactive:false,keyboard:false,icon:icon(`<div class="gridlbl">${gridRef(x,y).split("-")[0]}</div>`)}).addTo(lblL);
    gridDetail();
  }
  function gridDetail(){
    if(!lm||!curId) return; const z=lm.getZoom(), m=meta();
    lm.getContainer().querySelectorAll(".g-min").forEach(p=>p.style.display=z>=MINOR_ZOOM?"":"none");
    if(z<LBL_ZOOM){ if(lm.hasLayer(lblL)) lm.removeLayer(lblL); } else if(!lm.hasLayer(lblL)) lblL.addTo(lm);
    if(z<KP_ZOOM){ if(kpKey){ kpL.clearLayers(); kpKey=""; } return; }
    const b=lm.getBounds(), nw=xy(b.getNorthWest()), se=xy(b.getSouthEast());
    const x0=Math.max(0,Math.floor(nw.x/100)), x1=Math.min(Math.ceil(m.w/100),Math.ceil(se.x/100)), y0=Math.max(0,Math.floor(nw.y/100)), y1=Math.min(Math.ceil(m.h/100),Math.ceil(se.y/100));
    const key=[x0,x1,y0,y1].join(); if(key===kpKey) return; kpKey=key; kpL.clearLayers();
    for(let i=x0;i<x1;i++) for(let j=y0;j<y1;j++){ const x=i*100, y=j*100; if(x>=m.w||y>=m.h) continue;
      L.marker(ll(x+50,y+50),{interactive:false,keyboard:false,icon:icon(`<div class="m-kp">${gridRef(x+1,y+1).split("-")[1]}</div>`,[3,6])}).addTo(kpL); }
  }

  /* ---------- objectives ---------- */
  function flagLbl(p,html,w=140){ L.marker(ll(p.x,p.y),{interactive:false,keyboard:false,icon:icon(`<div class="flaglbl" style="width:${w}px">${html}</div>`,[w/2,14])}).addTo(objL); }
  function prog(v){ return v>0?`${teamTag(1)} ${v}%`:v<0?`${teamTag(2)} ${-v}%`:"neutral"; }
  function drawObjectives(){
    objL.clearLayers(); if(!objOn()) return; const O=S.obj;
    const mains=[1,2].map(t=>{ try{ return mainOf(t); }catch(e){ return null; } });
    mains.forEach((m,i)=>{ if(!m) return; const t=i+1, c=tcol(t), r=m.r||100;
      L.rectangle([ll(m.x-r,m.y-r),ll(m.x+r,m.y+r)],{color:c,weight:2,fillOpacity:.12,interactive:false}).addTo(objL);
      flagLbl(m,`MAIN<small>${esc(teamTag(t))}</small>`,110); });
    if(O.chain&&O.own){
      const act=activeFlags(), pts=[mains[0],...O.chain,mains[1]].filter(Boolean).map(p=>ll(p.x,p.y));
      if(pts.length>1) L.polyline(pts,{color:"#fff",weight:2,opacity:.6,dashArray:"8 6",interactive:false}).addTo(objL);
      O.chain.forEach((f,i)=>{ const o=O.own[i], c=o?tcol(o):COL.neutral, a=act[i];
        L.circle(ll(f.x,f.y),{radius:f.r||50,color:a?COL.acc:c,weight:a?3:2,dashArray:a?"6 4":null,fillColor:c,fillOpacity:.18,interactive:false}).addTo(objL);
        const who=a?` · ${a.length===1?(a[0]===myTeam()?"ATTACK":"DEFEND"):"ACTIVE"}`:"";
        flagLbl(f,`${i+1} · ${esc(f.n)}<small>${esc(prog(O.v?.[i]||0))}${esc(who)}</small>`); });
    }
    if(O.hexes){
      const LH=S.layer&&S.layer.id===O.layer?S.layer.hexes:null;
      O.hexes.forEach((h,i)=>{ const src=LH?.[i], rx=src?.rx||h.r||80, ry=src?.ry||(h.r||80)*.866;
        const poly=[[1,0],[.5,1],[-.5,1],[-1,0],[-.5,-1],[.5,-1]].map(([a,b])=>ll(h.x+a*rx,h.y+b*ry));
        let cap=false; try{ cap=hexCapturable(i,1)||hexCapturable(i,2); }catch(e){}
        const c=h.own?tcol(h.own):COL.neutral;
        L.polygon(poly,{color:cap?COL.acc:c,weight:cap?2.2:1,opacity:cap?.95:.6,dashArray:cap?"5 4":null,fillColor:c,fillOpacity:h.own?.16:.05,interactive:false}).addTo(objL);
        if(cap||(h.v&&Math.abs(h.v)<100)) L.marker(ll(h.x,h.y),{interactive:false,keyboard:false,icon:icon(`<div class="m-hex" style="width:96px">${esc(String(h.n||"").replace(/^Territory\s*/,"T"))}<small>${esc(h.v>0?`T1 ${h.v}%`:h.v<0?`T2 ${-h.v}%`:"neutral")}</small></div>`,[48,12])}).addTo(objL); });
    }
    if(O.phases&&Number.isInteger(O.phase)){
      const ph=O.phases[O.phase]||[], seen=new Set();
      ph.forEach(c=>{ if(!c.poly) return; const k=JSON.stringify(c.poly); if(seen.has(k)) return; seen.add(k);
        L.polygon(c.poly.map(([x,y])=>ll(x,y)),{color:COL.acc,weight:2,dashArray:"6 4",fillColor:tcol(O.defender),fillOpacity:.1,interactive:false}).addTo(objL);
        const cx=c.poly.reduce((a,p)=>a+p[0],0)/c.poly.length, cy=c.poly.reduce((a,p)=>a+p[1],0)/c.poly.length;
        flagLbl({x:cx,y:cy},`PHASE ${O.phase+1} OBJECTIVE<small>${esc(teamTag(O.attacker))} attacks</small>`,160); });
    }
  }

  /* ---------- watcher: phase, team, tool-dependent state that has no HOOK into MAP ---------- */
  function watch(){
    if(!lm) return; let k="";
    try{ k=[roundPhase(),S.game.freeMove,S.game.map,myTeam(),S.me?.isDM,playerView(),COARSE()].join("|"); }catch(e){ return; }
    if(k!==watchKey){ watchKey=k; full=true; objDirty=true; schedule(); }
  }

  const M = {
    tool:"select", onSelect:null, onMove:null, canMove:null, onPrompt:null, onPingSend:null, MAP_CSS, ll, xy,
    init(elId="map"){
      if(lm) return lm;
      if(!document.getElementById("map-css")){ const st=document.createElement("style"); st.id="map-css"; st.textContent=MAP_CSS; document.head.appendChild(st); }
      lm=L.map(elId,{crs:L.CRS.Simple,minZoom:-4,maxZoom:3,zoomSnap:.25,zoomDelta:.5,attributionControl:false,zoomControl:true,doubleClickZoom:false,boxZoom:false});
      lm.zoomControl.setPosition("topright");
      [gridL,lblL,kpL,objL,auxL,dcL,ringL,ghostL,pickL,toolL,curL,fxL]=Array.from({length:12},()=>L.layerGroup().addTo(lm));
      lm.on("mousemove",mouseMove); lm.on("click",mapClick); lm.on("zoomend moveend",gridDetail); lm.on("zoomend",schedule);
      lm.on("mouseout",()=>{ hover=null; if(readoutEl) readoutEl.textContent=`${COARSE()?"Tap":"Hover"} the map for a grid reference`; });
      lm.on("contextmenu",()=>cancelAll());
      readoutEl=document.getElementById("readout"); if(readoutEl&&COARSE()) readoutEl.textContent="Tap the map for a grid reference";
      confirmEl=document.createElement("div"); confirmEl.className="m-confirm"; confirmEl.hidden=true; confirmEl.setAttribute("role","dialog"); confirmEl.setAttribute("aria-label","Confirm move");
      confirmEl.innerHTML='<span></span><button type="button" class="btn pri" data-m="go">Move</button><button type="button" class="btn" data-m="no">Cancel</button>';
      lm.getContainer().appendChild(confirmEl); L.DomEvent.disableClickPropagation(confirmEl); L.DomEvent.disableScrollPropagation(confirmEl);
      confirmEl.addEventListener("click",e=>{ const b=e.target.closest("[data-m]"); if(!b) return; const pv=prev; clearPreview();
        if(b.dataset.m==="go"&&pv){ const u=S.units.get(pv.id); if(u){ const q=clampMove(u,{x:u.x,y:u.y},pv.p); commit(u,q); } } });
      document.querySelectorAll(".tools [data-tool]").forEach(b=>b.addEventListener("click",()=>setTool(b.dataset.tool)));
      document.addEventListener("keydown",e=>{ if(e.key!=="Escape") return; if(document.getElementById("modal")&&!document.getElementById("modal").hidden) return; if(!cancelAll()&&sel){ if(M.onSelect) M.onSelect(null); else M.select(null); } });
      setInterval(watch,500); watch();
      return lm;
    },
    setMap(id){
      if(!lm) return; const m=curMapMeta(id); if(curId===m.id) return; curId=m.id;
      const b=[[-m.h,0],[0,m.w]]; if(overlay) overlay.remove();
      overlay=L.imageOverlay(`maps/${m.id}.webp`,b,{interactive:false}).addTo(lm); overlay.bringToBack();
      overlay.on("error",()=>toast("The map image didn't load. Reload the page to try again.","fail"));
      lm.setMaxBounds(L.latLngBounds(b).pad(.25)); lm.fitBounds(b);
      cancelAll(); toolL.clearLayers(); curL.clearLayers(); fxL.clearLayers();
      for(const id of [...marks.keys()]) dropMark(id); off.clear(); dcL.clearLayers();
      drawGrid(m); M.sync();
    },
    sync(){ full=true; objDirty=true; schedule(); },
    unit(u){ if(!u) return; dirty.add(u.id); const was=wasIn.get(u.id); if(was&&was!==u.in) dirty.add(was); if(u.in){ dirty.add(u.in); wasIn.set(u.id,u.in); } else wasIn.delete(u.id);
      if(u.kind==="vehicle") for(const x of S.units.values()) if(x.in===u.id) dirty.add(x.id); schedule(); },
    gone(u){ if(!u) return; dirty.add(u.id); if(u.in) dirty.add(u.in); wasIn.delete(u.id); if(sel===u.id) sel=null; schedule(); },
    objectives(){ objDirty=true; schedule(); },
    select(id){ const old=sel; sel=id||null; if(old!==sel){ clearPreview(); if(old) dirty.add(old); if(sel) dirty.add(sel); } schedule(); },
    pick(opts={}){
      if(picking) endPick(null); clearPreview(); ruler=null; los=null; toolL&&toolL.clearLayers();
      return new Promise(res=>{ picking={kind:opts.kind==="point"?"point":"unit",prompt:opts.prompt||"",filter:opts.filter||null,from:opts.from||null,range:+opts.range||0,res};
        prompt(`${picking.prompt||(picking.kind==="point"?"Pick a point on the map.":"Pick a unit.")} (Esc to cancel)`); cursorStyle(); if(lm){ drawPickAids(null); full=true; schedule(); } });
    },
    flyTo(t){ if(!lm||t==null) return; let p=t; if(typeof t==="string"){ const u=S.units.get(t); if(!u) return; p=posOf(u); }
      if(!Number.isFinite(+p.x)||!Number.isFinite(+p.y)) return; lm.flyTo(ll(+p.x,+p.y),Math.max(lm.getZoom(),.5),{duration:.6}); },
    showPing(p){ if(!lm||!p||(p.map&&p.map!==S.game.map)) return; const x=+p.x, y=+p.y; if(!Number.isFinite(x)||!Number.isFinite(y)) return;
      const mk=L.marker(ll(x,y),{interactive:false,keyboard:false,icon:L.divIcon({className:"",iconSize:[60,60],iconAnchor:[30,30],html:'<div class="ping"></div>'})}).addTo(fxL);
      setTimeout(()=>fxL.removeLayer(mk),3100); },
    cursors(peers,profiles={}){
      if(!lm) return; curL.clearLayers(); const list=Array.isArray(peers)?peers:(peers?.peers||[]);
      for(const p of list){ if(p.isMe||!Array.isArray(p.presence?.cur)||p.presence.map!==S.game.map||(typeof NET!=="undefined"&&NET.hidePeer?.(p.presence))) continue; const [x,y]=p.presence.cur.map(Number); if(!Number.isFinite(x)||!Number.isFinite(y)) continue;
        const pr=profiles?.[p.by]||{}, nm=p.name||pr.name||"Someone", c=String(p.color||pr.color||"#fff").replace(/[^#\w(),.%\s-]/g,"");
        L.marker(ll(x,y),{interactive:false,keyboard:false,icon:icon(`<div class="cursor"><i style="background:${c}"></i><span>${esc(nm)}</span></div>`,[5,5])}).addTo(curL); }
    },
    cancel(){ return cancelAll(); },
    center(){ if(!lm) { const m=meta(); return {x:Math.round(m.w/2),y:Math.round(m.h/2)}; } return rnd(clampMap(xy(lm.getCenter()))); },
    setTool,
  };
  return M;
})();
