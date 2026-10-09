/* ============================== UI: header, turn box, panels, lobby, new game ==============================
 * Reads S and the pure engine queries; every change goes out as an order through UI.order -> NET.submit.
 */
const UI = (() => {
  const SKIP = new Set(["cover","phase","join","enlist","deploy","roll","editpc","check"]);
  const STATIC_TABS = ["codex","rules"];
  const TABS = {sheet:"Sheet",teams:"Teams",log:"Log",gm:"GM",codex:"Codex",rules:"Rules"};
  const AIR = /F\/A|Hornet|Apache|Cobra|helicopter|Su-|J-|jet|gun run|rocket strike|Typhoon|Harrier|A-10/i;
  const MISSION_FOR = {RAAS:"Advance and Secure",AAS:"Advance and Secure",Invasion:"Invasion",Destruction:"Insurgency",TC:"Skirmish",free:"Skirmish"};
  const tbl = (head,rows,raw) => `<div class="tbl"><table class="t"><tr>${head.map(h=>`<th>${esc(h)}</th>`).join("")}</tr>${rows.map(r=>`<tr>${r.map(c=>`<td>${raw?c:esc(c)}</td>`).join("")}</tr>`).join("")}</table></div>`;
  const opts = (list,sel) => list.map(([v,t,dis])=>`<option value="${esc(v)}" ${String(v)===String(sel)?"selected":""} ${dis?"disabled":""}>${esc(t)}</option>`).join("");
  const add = () => ` <span class="addition">table addition</span>`;
  const m = z => `${z} zones (${z*ZONE} m)`;
  const store = {get(k){ try{ return localStorage.getItem(k); }catch(e){ return null; } }, set(k,v){ try{ localStorage.setItem(k,v); }catch(e){} }, del(k){ try{ localStorage.removeItem(k); }catch(e){} }};
  const call = (f,dflt) => { try{ return f(); }catch(e){ return dflt; } };
  const AI_SKIP_MS = 5000;
  const USIZE = {LO:"large, attack",LD:"large, defense",MO:"medium, attack",MD:"medium, defense",S:"small"};
  // add: Squad vs AI difficulty sets the AI's squads from yours. Easy and Hard move its tier one step; past the end of the tier list they move the squad count.
  const DIFF = {easy:["Easy","The AI fields as many squads as you, one tier lower."],normal:["Normal","The AI fields as many squads as you, at your tier."],hard:["Hard","The AI fields as many squads as you, one tier higher."]};
  const aiForces = w => { const K=Object.keys(TIERS), d=w.diff==="easy"?-1:w.diff==="hard"?1:0, j=Math.max(0,K.indexOf(w.tier1))+d, n=Math.max(1,w.sq1);
    return j<0?[Math.max(1,n-1),K[0]]:j>=K.length?[Math.min(5,n+1),K[K.length-1]]:[n,K[j]]; };
  const uName = (k,u) => `${u.t} · ${u.n}${USIZE[String(k).split("_")[1]]?` (${USIZE[String(k).split("_")[1]]})`:""}`;

  const U = {
    sel:null, tab:"sheet", playerView:false, open:false, drawer:"closed",
    prof:{}, _parts:new Set(), _raf:0, _stale:false, _prompt:null, _sel:false, _resolve:null, _t0:0,
    introDone:false, pendingPC:false, narration:"", gmType:"", lay:{}, wiz:null, busy:false,

    $(s){ return document.querySelector(s); },

    /* ---------- who am I ---------- */
    ctx(){ return call(()=>ORD.ctx(S.me.id,!!S.me.isDM),{uid:S.me.id,admin:!!S.me.isDM,team:this.team()}); },
    team(){ return call(()=>NET.myTeam()||0,0); },
    viewTeam(){ return this.team()||1; },
    tc(n){ return !n?"neutral":n===this.viewTeam()?"blue":"red"; },
    pc(){ if(!S.me.id) return null; for(const u of S.units.values()) if(u.kind==="pc"&&u.owner===S.me.id) return u; return null; },
    cur(){ return (this.sel&&S.units.get(this.sel))||null; },
    // Player view on the host's or a GM's screen (solo play): the Teams and Log tabs show what that side's players get, not the truth.
    pview(){ return this.playerView&&(S.isHost||S.me.isDM)&&typeof HOST!=="undefined"?call(()=>HOST._teamView(this.team()),null):null; },
    net(){ return (typeof NET!=="undefined"&&NET.status)||{}; },
    spectating(){ return !S.me.isDM&&(!!this.net().readOnly||!this.team()); },
    undoTop(){ return S.isHost?W.stack[W.stack.length-1]||null:S.undoTop||null; },
    canJoin(){ return !!S.me.id&&!this.net().readOnly; },
    ctl(u){ if(!u||this.spectating()) return false; return call(()=>canCommand(this.ctx(),u),false); },
    T(n){ return S.teams?.[n]||team0(); },
    base(n,k){ const T=this.T(n); return (T.base||T.start||{})[k]??0; },
    phone(){ return typeof matchMedia==="function"&&matchMedia("(max-width:900px),(pointer:coarse)").matches; },

    /* ---------- setup ---------- */
    init(){
      const $=s=>this.$(s);
      document.querySelectorAll(".tabs button").forEach(b=>b.onclick=()=>{ this.tab=b.dataset.tab; if(this.phone()&&!this.open) this.setDrawer(this.tab==="sheet"?"peek":"full"); this.render(); });
      // Phone sheet: a bottom drawer, closed / peek (the map above stays live for tap-to-move) / full. Tap or swipe the handle.
      const tg=$("#panelToggle"); let y0=null, swiped=false;
      tg.onclick=()=>{ if(swiped){ swiped=false; return; } this.setDrawer(this.drawer==="peek"?"full":"peek"); };
      tg.addEventListener("pointerdown",e=>{ y0=e.clientY; swiped=false; });
      tg.addEventListener("pointerup",e=>{ if(y0==null) return; const dy=e.clientY-y0; y0=null; if(Math.abs(dy)<30) return; swiped=true;
        const k=["closed","peek","full"], i=k.indexOf(this.drawer); this.setDrawer(k[clamp(i+(dy<0?1:-1),0,2)]); });
      $("#panelClose").onclick=()=>this.setDrawer("closed");
      $("#helpBtn").onclick=()=>this.howTo();
      $("#enlistBtn").onclick=()=>{ const p=this.pc(); if(p) this.acts.mine.call(this); else if(!this.team()&&!S.me.isDM) this.lobby(); else this.openEnlist(); };
      document.addEventListener("click",e=>{ const b=e.target.closest("[data-act]"); if(!b||b.disabled||!b.closest("#app,#modal")) return; const f=this.acts[b.dataset.act]; if(f){ e.preventDefault(); Promise.resolve(f.call(this,b)).catch(err=>{ console.error(err); this.toast(err?.message||String(err),"fail"); }); } });
      $("#pane").addEventListener("change",e=>this.onChange(e));
      document.addEventListener("focusout",()=>setTimeout(()=>{ if(this._stale) this.panel(); },0));
      $("#modal").addEventListener("click",e=>{ if(e.target.id==="modal") this.close(); });
      document.addEventListener("keydown",e=>{ if(e.key==="Escape"&&!$("#modal").hidden){ e.preventDefault(); this.close(); } });
      MAP.onSelect=id=>this.select(id);
      MAP.onMove=(u,p)=>this.order("move",u,{x:Math.round(p.x),y:Math.round(p.y)});
      MAP.canMove=u=>!!u&&!this.spectating()&&call(()=>!ORD.can("move",u,this.ctx(),{x:u.x,y:u.y}),false);
      MAP.onPrompt=t=>{ this._prompt=t||null; this.banner(); };
      MAP.onPingSend=p=>{ if(call(()=>NET.ping(p))===false) this.toast("Pings are off under fog of war: every screen in the room could read them."); };
      setInterval(()=>{ this.timer(); this.intro(); },1000);
    },
    render(){ if(typeof document==="undefined") return; this.header(); this.phaseStrip(); this.turnbox(); this.timer(); this.banner(); this.panel(); this.toggle(); this.intro(); },
    // rAF-coalesced, with a timer fallback: background tabs (a hosting GM's, often) don't run rAF.
    dirty(part){ this._parts.add(part||"all"); if(this._raf) return; let done=false;
      const go=()=>{ if(done) return; done=true; cancelAnimationFrame(this._raf); clearTimeout(this._to); this._raf=0; const p=[...this._parts]; this._parts=new Set(); const logOnly=p.every(x=>x==="log");
        if(this.pendingPC){ const pc=this.pc(); if(pc){ this.pendingPC=false; this.sel=pc.id; this.tab="sheet"; call(()=>MAP.select(pc.id)); call(()=>MAP.flyTo(pc.id)); } }
        this.header(); this.phaseStrip(); this.turnbox(); this.timer(); this.banner(); this.toggle();
        if(!logOnly||this.tab==="log") this.panel(); this.intro(); };
      this._raf=requestAnimationFrame(go); this._to=setTimeout(go,120); },
    // On a phone a pick opens the sheet only to its peek height, so the map above it still takes the tap that moves the unit.
    select(id){ if(this._sel) return; this._sel=true;
      try{ this.sel=id||null; call(()=>MAP.select(this.sel)); if(id){ this.tab="sheet"; if(this.phone()) this.setDrawer("peek"); } this.render(); } finally{ this._sel=false; } },
    async order(type,actor,params={}){
      const id=actor&&typeof actor==="object"?actor.id:(actor??null); let r;
      try{ r=await NET.submit({type,actor:id,params}); }catch(e){ r={ok:false,msg:e?.message||String(e)}; }
      r=r||{ok:false,msg:"The order got no answer."};
      if(!r.ok) this.toast(r.msg||"That order was refused.","fail"); else if(r.msg) this.toast(r.msg);
      this.dirty(); return r;
    },
    // Retries "Slow down" refusals (host rate limit) so long GM scripts finish.
    async quiet(type,actor,params={}){ for(let i=0;i<5;i++){ let r; try{ r=await NET.submit({type,actor:actor?.id??actor??null,params}); }catch(e){ r={ok:false,msg:e?.message||String(e)}; }
      if(r?.ok||!/slow down/i.test(r?.msg||"")) return r||{ok:false,msg:""}; await sleep(3500); } return {ok:false,msg:"The host is busy. Try again."}; },
    toast(msg,kind){ if(typeof document==="undefined"||!msg) return; const box=this.$("#toasts"); if(!box){ console.warn(msg); return; }
      if(kind===true) kind="fail"; const d=document.createElement("div"); d.className="toast"+(kind?" "+kind:""); d.setAttribute("role",kind==="fail"?"alert":"status"); d.textContent=String(msg);
      d.onclick=()=>d.remove(); box.prepend(d); while(box.children.length>4) box.lastChild.remove(); setTimeout(()=>d.remove(),kind==="fail"?6500:4000); },
    async peers(list){ const el=this.$("#peers"); if(!el) return; const arr=(Array.isArray(list)?list:list?.peers||[]).filter(p=>!p.kind||p.kind==="viewer").slice(0,8);
      await this.loadNames([...new Set(arr.map(p=>p.by).filter(Boolean))]);
      el.replaceChildren(...arr.map(p=>{ const pr=this.prof[p.by]||{}; const img=document.createElement("img"); if(pr.avatarUrl) img.src=pr.avatarUrl; img.alt=""; img.title=(pr.name||"Someone")+(p.isMe?" (you)":""); if(pr.color) img.style.borderColor=pr.color; return img; })); },
    async loadNames(ids){ const need=ids.filter(id=>id&&id!=="local"&&!(id in this.prof)); if(!need.length) return; const user=call(()=>NET.user,null); if(!user?.profiles) return;
      need.forEach(id=>this.prof[id]=null); let ps={}; try{ ps=await user.profiles(need)||{}; }catch(e){}
      need.forEach(id=>this.prof[id]=ps[id]||{name:null}); this.fillNames(document); },
    nameOf(uid){ if(!uid) return "—"; if(uid===S.me.id||uid==="local") return "You"; return this.prof[uid]?.name||"Player"; },
    fillNames(root){ const els=[...root.querySelectorAll("[data-uid]")]; const miss=[...new Set(els.map(e=>e.dataset.uid))].filter(id=>!(id in this.prof)); if(miss.length) this.loadNames(miss);
      els.forEach(e=>e.textContent=(e.dataset.pre||"")+this.nameOf(e.dataset.uid)+(e.dataset.post||"")); },
    setOpen(v){ this.setDrawer(v?(this.drawer==="closed"?"peek":this.drawer):"closed"); },
    setDrawer(d){ if(this.drawer===d) return; this.drawer=d; this.open=d!=="closed"; this.toggle(); setTimeout(()=>window.dispatchEvent(new Event("resize")),60); },

    /* ---------- header, phase strip, turn box, timer, banner ---------- */
    header(){ const $=s=>this.$(s), g=S.game, st=this.net();
      $("#mapName").textContent=curMapMeta(g.map).name;
      const ty=call(()=>objOn(),false)?(GAMETYPES[S.obj.type]?.[0]||S.obj.type):"Free play";
      $("#modeChip").textContent=`${MODES[g.mode]?.[0]||"Custom"} · ${ty}${g.fog?" · Fog":""}`;
      $("#res").innerHTML=[1,2].map(n=>{ const T=this.T(n); return `<span class="chip t-${this.tc(n)}" title="Supply ${call(()=>res(n,"supply"),0)} · Command ${call(()=>res(n,"cp"),0)}">${esc(fac(T.f))} <b>${Math.max(0,call(()=>res(n,"tickets"),0))}</b>/${this.base(n,"tickets")}</span>`; }).join("");
      let h="Connecting…", hc="";
      if(S.local){ h="Solo table"; } else if(st.connecting){ h="Connecting…"; } else if(!st.online){ h="Offline"; hc="bad"; }
      else if(S.isHost||st.isHost){ h="Hosting"; hc="ok"; } else if(st.hostId||st.lastView){ h="Live"; hc="ok"; } else { h=S.me.isDM?"Opening table…":"No GM online"; hc="warn"; }
      const hel=$("#hostChip"); hel.textContent=h; hel.className="chip"+(hc?" "+hc:""); hel.title=S.local?"Offline solo game saved in this browser":S.isHost?"Your screen is the referee for this table":"";
      const rc=$("#roleChip"); const n=this.team();
      rc.textContent=S.local?"Solo (GM)":S.me.isDM?(n?`GM · Team ${n}`:"Game Master"):st.readOnly?"Spectator":n?`Team ${n}`:"Spectating";
      rc.className="chip"+(S.me.isDM?" dm":n?` t-${this.tc(n)}`:"");
      const pc=this.pc(), eb=$("#enlistBtn"); eb.textContent=pc?"My soldier":(!n&&!S.me.isDM)?"Join":"Enlist"; eb.hidden=!pc&&!this.canJoin();
      $("#gmTab").hidden=!S.me.isDM; if(!S.me.isDM&&this.tab==="gm") this.tab="sheet";
      document.querySelectorAll(".tabs button").forEach(b=>b.classList.toggle("on",b.dataset.tab===this.tab));
    },
    phaseStrip(){ const el=this.$("#phase"); if(!el) return;
      el.innerHTML=`<span class="chip">Round <b>${S.turn.round}</b></span>${S.game.freeMove?`<span class="chip warn">Free move</span>`:""}`+PHASES.map((p,i)=>`<i class="${i===S.turn.phase?"on":""}" title="${esc(p[1])}">${phaseTeamAt(i)?`T${phaseTeamAt(i)} `:""}${esc(p[0])}</i>`).join(""); },
    turnbox(){ const el=this.$("#turnbox"); if(!el) return; const p=PHASES[S.turn.phase]||PHASES[0], pt=phaseTeam(), ctl=pt?this.T(pt).ctl:null, me=this.team();
      if(S.game.over){ const o=S.game.over; el.innerHTML=`<div class="who">Game over</div><div class="small muted">${esc(o.team?teamTag(o.team)+" wins":"Draw")} · round ${o.round??S.turn.round}</div>${S.me.isDM?`<div class="row"><button class="btn pri" data-act="newGame">New game</button></div>`:""}`; return; }
      let state=pt?(ctl==="ai"?"AI is playing…":ctl==="gm"?"Game Master's turn":pt===me?"Your team's turn":me?"Enemy players' turn":"Players' turn"):(S.turn.phase===5?"Bleeding, suppression decay, capture":"Squad Leaders declare intent");
      if(!pt&&call(()=>HOST.autoPhase(),false)) state+=" · moves on by itself";
      if(this.spectating()) state+=" · Spectating";
      const held=call(()=>ORD.held(),false); if(held) state+=" · Paused after a GM undo";
      let can=!this.spectating()&&call(()=>ORD.canAdvance(this.ctx()),false); const ai=ctl==="ai"&&can;
      if(ai){ const k=roundPhase(); if(this._aiRp!==k){ this._aiRp=k; this._aiAt=Date.now(); setTimeout(()=>{ if(this._aiRp===k) this.turnbox(); },AI_SKIP_MS+100); } can=Date.now()-this._aiAt>AI_SKIP_MS; } // a GM can skip a stuck AI turn, never by a stray double click
      const btn=ai?"Skip the AI's turn":S.turn.phase===5?"Run cleanup → next round":`End ${p[0].toLowerCase()}`;
      const auto=!this.spectating()&&!call(()=>ORD.can("auto",null,this.ctx()),"x")&&[...S.units.values()].some(u=>u.kind==="npc"&&u.team===me&&u.map===S.game.map); // dead NPCs too: auto-play respawns them
      el.innerHTML=`<div class="who">${esc(pt?`${teamTag(pt)} · ${p[0]}`:p[0])}</div><div class="small muted">${esc(state)}</div>${can||auto||held&&S.me.isDM?`<div class="row">${held&&S.me.isDM?`<button class="btn" data-act="gmSimple" data-v="gm.resume" title="Let the AI and the turn timer play this phase again">Resume</button>`:""}${auto?`<button class="btn" data-act="auto" title="The AI plays your team's NPCs for this phase. Player soldiers are never touched.">Auto-play NPCs</button>`:""}${can?`<button class="btn${ai?"":" pri"}" data-act="advance">${esc(btn)}</button>`:""}</div>`:""}`; },
    timer(){ const el=this.$("#timer"); if(!el) return; let s=S.game.turnSeconds&&!S.game.over?call(()=>ORD.timerLeft(),null):null;
      if(s==null){ el.hidden=true; return; } s=Math.max(0,Math.ceil(s)); el.hidden=false; el.textContent=`${Math.floor(s/60)}:${String(s%60).padStart(2,"0")}`; el.className="chip mono"+(s<=10?" bad":s<=30?" warn":""); },
    waiting(){ const st=this.net(); return !S.local&&!!st.online&&!st.connecting&&!S.me.isDM&&!st.lastView; },
    banner(){ const b=this.$("#banner"); if(!b) return; let t="", c="";
      if(this._prompt){ t=this._prompt; c="prompt"; }
      else if(S.game.over){ const o=S.game.over, me=this.team(); t=o.team===0?`Draw. ${o.why||""}`:me?(o.team===me?`Victory! ${o.why||""}`:`Defeat. ${o.why||""}`):`${teamTag(o.team)} wins. ${o.why||""}`; c=o.team&&me?(o.team===me?"win":"fail"):""; }
      else if(this.waiting()) t="Waiting for the GM to open the table.";
      b.hidden=!t; b.className="banner"+(c?" "+c:"");
      if(this._prompt) b.innerHTML=`${esc(t.replace(/\s*\(Esc to cancel\)$/,"").trim())} <button class="btn sm" data-act="cancelPick">Cancel</button>`; else b.textContent=t.trim(); },
    toggle(){ const b=this.$("#panelToggle"); if(!b) return; const u=this.cur()||this.pc();
      b.setAttribute("aria-expanded",String(this.open)); b.querySelector("span").textContent=TABS[this.tab]+(this.tab==="sheet"&&u?" · "+label(u):"");
      b.querySelector("b").textContent=this.drawer==="full"?"Less ▾":this.open?"More ▴":"Show ▴"; const P=this.$(".panel"), A=this.$("#app");
      P.classList.toggle("open",this.open); P.classList.toggle("full",this.drawer==="full"); A.classList.toggle("sheet-peek",this.drawer==="peek"); A.classList.toggle("sheet-full",this.drawer==="full"); },
    intro(){ if(this.introDone) return; const st=this.net(); if(!S.local&&st.connecting) return;
      if(!this._t0) this._t0=Date.now();
      const ready=S.local||S.isHost||!st.online||st.lastView||Date.now()-this._t0>6000; if(!ready) return;
      this.introDone=true; if(store.get("sd3:intro")||!this.$("#modal").hidden) return; store.set("sd3:intro","1");
      if(!this.team()&&!this.pc()&&this.canJoin()) this.lobby(); else this.howTo(); },

    /* ---------- panel ---------- */
    panel(){ const pane=this.$("#pane"); if(!pane) return; const ae=document.activeElement;
      if(pane.contains(ae)&&/^(TEXTAREA|INPUT|SELECT)$/.test(ae.tagName)&&!/^(checkbox|radio)$/.test(ae.type)){ this._stale=true; return; }
      this._stale=false; if(this.sel&&!S.units.has(this.sel)) this.sel=null; if(this.tab==="gm"&&!S.me.isDM) this.tab="sheet";
      let html; try{ html=this.views[this.tab].call(this); }catch(e){ console.error(e); html=`<p class="err">This panel couldn't draw: ${esc(e.message)}</p>`; }
      const key=STATIC_TABS.includes(this.tab)?this.tab+":"+html:null; if(key&&key===this._shown) return; this._shown=key; // Codex and Rules redraw only when their text changes
      const scroll=pane.scrollTop, open=[...pane.querySelectorAll("details[open]")].map(x=>x.dataset.k), keep={};
      pane.querySelectorAll("[data-keep]").forEach(el=>{ if(el.id) keep[el.id]=el.type==="checkbox"?el.checked:el.value; });
      pane.innerHTML=html;
      open.forEach(k=>{ const el=pane.querySelector(`details[data-k="${CSS.escape(k||"")}"]`); if(el) el.open=true; });
      for(const id in keep){ const el=pane.querySelector("#"+CSS.escape(id)); if(!el) continue; if(el.type==="checkbox") el.checked=keep[id]; else if(el.tagName!=="SELECT"||[...el.options].some(o=>o.value===keep[id])) el.value=keep[id]; }
      pane.scrollTop=scroll; this.fillNames(pane); },

    views:{
      sheet(){ const u=this.cur()||this.pc(); return u?this.sheetHtml(u):this.lobbyHtml(); },
      teams(){ return this.teamsHtml(); }, log(){ return this.logHtml(); }, gm(){ return this.gmHtml(); }, codex(){ return this.codexHtml(); }, rules(){ return this.rulesHtml(); },
    },

    /* ---------- lobby (no unit selected) ---------- */
    gameSummary(){ const g=S.game, O=S.obj, on=call(()=>objOn(),false);
      return `<p><b>${esc(curMapMeta(g.map).name)}</b> · ${esc(on?`${O.layerName||O.layer} (${GAMETYPES[O.type]?.[0]||O.type})${O.lane?`, lane ${O.lane}`:""}`:"Free play")} · ${esc(MODES[g.mode]?.[0]||"")}</p>
        <p class="small muted">${esc(g.mission||"")} · Round ${S.turn.round}${g.fog?" · Fog of war":""}${g.turnSeconds?` · ${g.turnSeconds}s turns`:""}</p>${g.briefing?`<p class="small" style="white-space:pre-wrap">${esc(g.briefing)}</p>`:""}`; },
    joinWhy(n){ return call(()=>ORD.can("join",null,this.ctx(),{team:n}),null); },
    joinButtons(){ const me=this.team();
      return `<div class="joins">${[1,2].map(n=>{ const T=this.T(n), open=T.ctl==="players"||S.me.isDM, cnt=Object.values(S.roster||{}).filter(r=>r&&r.team===n).length, why=me===n?null:this.joinWhy(n);
        return `<button class="btn ${me===n?"pri":""}" data-act="join" data-v="${n}" ${open&&this.canJoin()&&!why?"":"disabled"} title="${esc(!open?"This side is played by the "+(T.ctl==="ai"?"AI":"GM"):why||"")}"><b>Team ${n} · ${esc(fac(T.f))}</b><small>${esc(facName(T.f))}</small><small>${me===n?"You're on this team":T.ctl==="players"?`${cnt} player${cnt===1?"":"s"}`:T.ctl==="ai"?"AI controlled":"GM controlled"}</small></button>`; }).join("")}</div>`; },
    lobbyHtml(){ const me=this.team(), pc=this.pc(), st=this.net();
      if(this.waiting()) return `<h2>Waiting for the GM</h2><p class="muted">The table opens when the owner or an editor has this page open. You can read the Codex and Rules meanwhile.</p><div class="row"><button class="btn" data-act="howto">How to play</button></div>`;
      return `<div class="card lobby"><h3>Mission</h3>${this.gameSummary()}</div>
      <h2>${pc?"Back to the front":"Join the battle"}</h2>
      <ol class="steps">
        <li class="${me?"done":""}"><div><b>Pick a side</b>${st.readOnly?`<p class="small muted">You can watch this table but not play. Ask the owner for Contributor access.</p>`:!S.me.id?`<p class="small muted">Sign in to join a team.</p>`:this.joinButtons()}</div></li>
        <li class="${pc?"done":""}"><div><b>Enlist your soldier</b><p class="small muted">Pick a squad, fireteam and kit, then assign the stat array 14, 13, 12, 10, 9, 8.</p><div class="row">${pc?`<button class="btn" data-act="mine">Open my soldier</button>`:`<button class="btn pri" data-act="enlist" ${me&&this.canJoin()||S.me.isDM?"":"disabled"}>Enlist a soldier</button>`}</div></div></li>
        <li><div><b>Fight in turns</b><p class="small muted">Tap your token, tap the map to move (Movement phase), use the Sheet's action buttons in your Action phase, then press End phase.</p><div class="row"><button class="btn" data-act="howto">How to play</button></div></div></li>
      </ol>
      ${S.me.isDM?`<div class="card"><h3>Game Master</h3><p class="small muted">Set the map, layer, mode and factions, then deal in the squads.</p><div class="row"><button class="btn pri" data-act="newGame">Set up a new game</button>${S.local?`<button class="btn" data-act="newSolo">Quick solo game</button>`:""}<button class="btn" data-act="tab" data-v="gm">GM tools</button></div></div>`:""}
      <p class="small muted">Click any token on the map to read its sheet.</p>`; },
    lobby(){ const box=this.modal(`<div class="hd"><h2>Squads &amp; Dragons</h2><button class="close" data-act="close" aria-label="Close">×</button></div>
      <p class="muted">A turn-based tabletop firefight on real Squad maps, played live with your squad. The FIREFIGHT rule sheet runs every roll.</p>
      <div class="card">${this.gameSummary()}</div>
      <div class="sec"><h3>1 · Pick a side</h3>${this.canJoin()?this.joinButtons():`<p class="small muted">${S.me.id?"You can watch but not play at this table.":"Sign in to play."}</p>`}</div>
      <div class="sec"><h3>2 · Enlist</h3><div class="row"><button class="btn pri" data-act="enlist" ${this.canJoin()?"":"disabled"}>Enlist a soldier</button><button class="btn" data-act="howto">How to play</button>${S.me.isDM?`<button class="btn" data-act="newGame">Set up a new game</button>`:""}<button class="btn" data-act="close">Just watch</button></div></div>`); return box; },

    /* ---------- sheet ---------- */
    sheetHtml(u){
      const ctl=this.ctl(u), gm=!!S.me.isDM, sol=isSoldier(u), veh=u.kind==="vehicle", R=ROLES[u.role], p=posOf(u);
      const pills=[`<span class="pill ${this.tc(u.team)}">${esc(teamTag(u.team))}</span>`];
      if(u.kind==="pc") pills.push(u.owner===S.me.id?`<span class="pill ok">Your soldier</span>`:`<span class="pill"><span data-uid="${esc(u.owner||"")}"></span></span>`);
      if(u.kind==="npc") pills.push(`<span class="pill">${esc(TIERS[u.tier]?.name||"NPC")}</span>`);
      if(u.secret) pills.push(`<span class="pill">Hidden from players</span>`);
      if(sol&&u.status&&u.status!=="active") pills.push(`<span class="pill ${esc(u.status)}">${esc(u.status)}${u.status==="downed"?` · ${u.stabilized?"stabilized":`bleed-out ${u.bleed??"?"}`}`:""}</span>`);
      if(u.bleeding) pills.push(`<span class="pill downed">Bleeding</span>`);
      if(sol&&u.supp!=null&&isSuppressed(u)) pills.push(`<span class="pill supp">Suppressed</span>`);
      if(u.setup) pills.push(`<span class="pill ok">Bipod set</span>`); if(u.overwatch) pills.push(`<span class="pill ok">Overwatch</span>`); if(u.needReload) pills.push(`<span class="pill supp">Needs reload</span>`);
      if(u.in){ const v=vehOf(u); pills.push(`<span class="pill" ${v?`data-act="pick" data-v="${esc(v.id)}" style="cursor:pointer" title="Select ${esc(label(v))}${ctl&&u.seat==="driver"?" to drive it":ctl&&u.seat==="gunner"?" to fire its weapons":""}"`:""}>Aboard ${esc(v?label(v):"vehicle")}${u.seat?` · ${esc(u.seat)}`:""}${v?" ›":""}</span>`); }
      if(veh){ const vs=u.status==="dead"?"DESTROYED":u.maxHp?vstate(u):null; if(vs) pills.push(`<span class="pill ${vs==="OPERATIONAL"?"ok":vs==="DESTROYED"?"dead":"supp"}">${esc(vs)}</span>`); }
      if(u.acted&&u.acted===roundPhase()) pills.push(`<span class="pill">Acted</span>`);
      const sub=sol?`${esc(R?.name||"Soldier")}${u.sq?` · Squad ${u.sq}${FIRETEAMS[u.ft]?` ${esc(FIRETEAMS[u.ft].name)}`:""}`:""}`:veh?`${esc(VEH[u.vtype]?.n||"Vehicle")} · ${esc(VEH[u.vtype]?.cls||"")}`:u.kind==="cache"?"Weapons cache":esc(MARKERS[u.mtype]?.[0]||"Marker");
      let h=`<div class="sec"><div class="row">${pills.join("")}</div><h2>${esc(label(u))}</h2><p class="muted small">${sub} · <span class="mono">${gridRef(p.x,p.y)}</span> · ${Math.round(call(()=>elevation(p.x,p.y),0))} m elev.${u.kind!=="marker"&&u.kind!=="cache"?` · Defense ${call(()=>defense(u),"?")}`:""}</p>${ctl&&u.in&&["driver","gunner"].includes(u.seat)&&vehOf(u)?`<p class="small"><button class="btn sm pri" data-act="pick" data-v="${esc(u.in)}">${u.seat==="driver"?"Drive":"Fire from"} ${esc(label(vehOf(u)))}</button> <span class="muted">Select the vehicle to ${u.seat==="driver"?"move it":"use its weapons"}.</span></p>`:""}</div>`;
      if(u.maxHp&&u.hp!=null){ const f=clamp(u.hp/u.maxHp,0,1); h+=`<div class="sec"><div class="row" style="justify-content:space-between"><h3>${veh?"Hull":"HP"}</h3><span class="mono">${u.hp} / ${u.maxHp}</span></div><div class="hp"><i style="width:${Math.round(f*100)}%;background:${f<=.25?"var(--bad)":f<=.5?"var(--warn)":"var(--ok)"}"></i></div>`;
        if(sol) h+=`<p class="small muted">Suppression <b class="mono">${u.supp||0}</b> vs Grit ${sgn(gritMod(u))}: suppressed when it's higher.${u.hp<=u.maxHp/2&&u.status==="active"?" Wounded: disadvantage on Mobility.":""}${u.status==="downed"?` Bleed-out in ${u.bleed??"?"} round(s) unless stabilized.`:""}</p>`;
        if(veh&&VSTATES) { const vs=vstate(u), row=VSTATES.find(x=>x[0]===vs); if(row) h+=`<p class="small muted">${esc(row[2])}</p>`; }
        h+=`</div>`; }
      if(sol&&(u.kind==="npc"||u.stats)){ h+=`<div class="stats">${STATS.map(([k,n])=>`<div class="stat" title="${esc(n)}"><small>${k}</small><b>${sgn(statBonus(u,k))}</b><em>${u.kind==="pc"?(u.stats?.[k]??"–"):"npc"}</em></div>`).join("")}</div>`; }
      if(sol&&u.ammo){ const items=R?.items||{}; h+=`<div class="sec"><h3>Kit</h3><div class="ammo">${Object.entries(u.ammo).map(([k,n])=>`<span class="${n>0?"":"out"}" title="${esc(WEAPONS[k]?.rule||"Restocks a teammate's kit")}">${esc(WEAPONS[k]?.n||(k==="ammobag"?"Ammo bag":k))} <b class="mono">${n}</b>${items[k]!=null?`/${items[k]}`:""}</span>`).join("")}</div></div>`; }
      if(sol&&R){ const w=call(()=>weaponOf(u),null), s=w&&SUPP[w.cls];
        h+=`<details class="card" data-k="role-${esc(u.role)}"><summary><h4>${esc(R.name)} · ${esc(KIT[R.kit])}</h4></summary><p class="small"><b>Core:</b> ${esc(R.core)}</p><p class="small"><b>Gear:</b> ${esc(R.gear)}</p>${w?`<p class="small"><b>${esc(w.n)}:</b> ${esc(w.dmg)} · ${m(w.rng)} (to ${w.rng*2*ZONE} m at disadvantage)${s?` · ${esc(s.n)} suppression`:""}</p>`:""}<p class="small muted"><b>Weakness:</b> ${esc(R.weak)}</p></details>`; }
      if(veh){ const V=VEH[u.vtype]||{w:[]}; const occ=id=>{ const o=id&&S.units.get(id); return o?esc(label(o)):"<span class=\"muted\">empty</span>"; };
        h+=`<div class="card"><dl class="kv"><dt>Armor</dt><dd>${V.armor} · Defense ${V.def} · ${V.spd} zones/round${V.air?" · air":""}</dd>
          ${call(()=>seatsOf(u),[]).map(s=>`<dt>${esc(s[0].toUpperCase()+s.slice(1))}</dt><dd>${occ(u.seats?.[s])}${u.autoCrew&&!u.seats?.[s]?" <span class=\"muted\">(crewed)</span>":""}</dd>`).join("")}
          ${V.pax?`<dt>Passengers</dt><dd>${(u.pax||[]).length}/${V.pax}${(u.pax||[]).length?": "+(u.pax||[]).map(id=>occ(id)).join(", "):""}</dd>`:""}
          ${V.w.map((w,i)=>`<dt>${esc(w.n)}</dt><dd>${esc(w.dmg)} · ${m(w.rng)}${u.vammo?` · <b class="mono">${u.vammo[i]??0}</b>/${w.ammo}`:""}</dd>`).join("")}
          ${V.cargo?`<dt>Cargo</dt><dd><b class="mono">${u.cargo??0}</b>/${V.cargo} supply</dd>`:""}${V.smoke?`<dt>Smoke</dt><dd>${u.smoke??0} left</dd>`:""}</dl>
          <p class="small"><b>Special:</b> ${esc(V.special||"—")}</p><p class="small muted"><b>Weak:</b> ${esc(V.weak||"—")}</p></div>`; }
      if(u.kind==="marker"){ const lines=[];
        if(u.mtype==="fob") lines.push(`Supply <b class="mono">${u.supply??0}</b> · ${BUILD.fob.r} m build radius`);
        if(u.mtype==="hab") lines.push(call(()=>habBlocked(u),false)?"Blocked: enemies within 50 m":"Spawn point for the team");
        if(u.mtype==="rally") lines.push(`Squad ${u.sq??"?"} spawn point`);
        if(u.mtype==="smoke") lines.push(`Blocks line of sight until round ${u.until??"?"}`);
        if(u.mtype==="mine") lines.push("AT mine: 4d10 to the first enemy vehicle within 10 m");
        if(u.mtype==="sandbags") lines.push("Soldiers within 8 m get hard cover");
        if(u.mtype==="crate") lines.push("Rearm within 1 zone");
        if(lines.length) h+=`<p class="small">${lines.join("<br>")}</p>`; }
      if(sol&&u.status==="active"&&!u.in&&(ctl||gm)) h+=`<div class="sec"><h3>Cover</h3><div class="row">${[["none","In the open"],["light","Light +2"],["hard","Hard +4"]].map(([c,t])=>`<button class="btn sm ${(u.cover||"none")===c?"pri":""}" data-act="cover" data-v="${c}" ${ctl||gm?"":"disabled"}>${t}</button>`).join("")}</div></div>`;
      else if(sol&&u.cover&&u.cover!=="none") h+=`<p class="small muted">In ${esc(u.cover)} cover.</p>`;
      if(ctl) h+=this.actionsHtml(u);
      else if(!this.spectating()&&u.team===this.team()&&u.team) h+=`<p class="small muted">${u.kind==="pc"?"Another player commands this soldier.":this.T(u.team).ctl!=="players"?"The "+(this.T(u.team).ctl==="ai"?"AI":"GM")+" commands this unit.":"You can't command this unit."}</p>`;
      if(this.spectating()&&!gm) h+=`<div class="row"><span class="small muted">Spectating.</span>${this.canJoin()?`<button class="btn sm pri" data-act="showLobby">Join a team</button>`:""}</div>`;
      if(u.kind==="pc"&&(u.owner===S.me.id||gm)&&!this.net().readOnly) h+=`<div class="row"><button class="btn sm" data-act="editpc">Edit soldier</button></div>`;
      if(gm) h+=this.gmUnitHtml(u);
      if(!this.cur()) h+=`<div class="card"><h3>Mission</h3>${this.gameSummary()}</div>`;
      if(this.cur()) h+=`<div class="row"><button class="btn sm" data-act="deselect">${this.pc()&&this.pc().id!==u.id?"Back to my soldier":"Close sheet"}</button><button class="btn sm" data-act="fly" data-v="${esc(u.id)}">Center map</button></div>`;
      return h;
    },
    actLabel(a){ return (a.label||a.type)+(a.target==="unit"||a.target==="point"||a.target==="seat"?"…":""); },
    actionsHtml(u){
      const all=call(()=>ORD.actionsFor(u,this.ctx())||[],[]), acts=all.filter(a=>!SKIP.has(a.type)&&!String(a.type).startsWith("gm."));
      const btn=a=>`<button class="btn ${a.type==="attack"&&!a.why?"pri":""} ${a.free?"free":""}" data-act="do" data-type="${esc(a.type)}" data-p="${esc(JSON.stringify(a.params||{}))}" ${a.why?`disabled title="${esc(a.why)}"`:`title="${a.free?"Free: doesn't use the unit's action":"Uses the unit's one action this phase"}"`}>${esc(this.actLabel(a))}</button>`;
      const main=acts.filter(a=>!a.free), free=acts.filter(a=>a.free), whys=[...new Set(acts.filter(a=>a.why).map(a=>a.why))].slice(0,3);
      let h="";
      if(main.length) h+=`<div class="sec"><h3>Actions <span class="small muted" style="text-transform:none;letter-spacing:0">· one per Action phase</span></h3><div class="acts">${main.map(btn).join("")}</div></div>`;
      if(free.length) h+=`<div class="sec"><h3>Free orders</h3><div class="acts">${free.map(btn).join("")}</div></div>`;
      if(whys.length) h+=`<div class="why">${whys.map(esc).join("<br>")}</div>`;
      if(!acts.length) h+=`<p class="small muted">No orders for this unit right now.</p>`;
      const ck=all.find(a=>a.type==="check");
      if(ck&&isSoldier(u)) h+=`<details class="card" data-k="check"><summary><h4>Skill check</h4></summary><div class="grid2"><select id="ckStat" data-keep>${opts(STATS.map(([k,n])=>[k,`${n} (${sgn(statBonus(u,k))})`]))}</select><select id="ckDc" data-keep>${opts(DCS.map(([v,n])=>[v,`${n} · DC ${v}`]),14)}</select></div>
        <div class="row"><label class="small"><input type="checkbox" id="ckAdv" data-keep> Advantage</label><label class="small"><input type="checkbox" id="ckDis" data-keep> Disadvantage</label><span class="spacer"></span><button class="btn" data-act="do" data-type="check" data-p="${esc(JSON.stringify(ck.params||{}))}" ${ck.why?`disabled title="${esc(ck.why)}"`:""}>Roll check</button></div></details>`;
      return h;
    },
    gmUnitHtml(u){ const sol=isSoldier(u), veh=u.kind==="vehicle";
      let h=`<details class="card" data-k="gmu" open><summary><h4>GM controls</h4></summary>`;
      if(u.maxHp!=null) h+=`<div class="row"><span style="flex:1">HP</span><button class="btn sm" data-act="gmHp" data-v="-1">−1</button><b class="mono">${u.hp??"?"}</b><button class="btn sm" data-act="gmHp" data-v="1">+1</button>${sol?`<span style="flex:1;text-align:right">Supp.</span><button class="btn sm" data-act="gmSupp" data-v="-1">−</button><b class="mono">${u.supp||0}</b><button class="btn sm" data-act="gmSupp" data-v="1">+</button>`:""}</div>`;
      h+=`<div class="grid2">${sol||veh||u.kind==="cache"?`<label class="f">Status<select data-gmp="status">${opts([["active","Active"],...(sol?[["downed","Downed"]]:[]),["dead",sol?"Dead":"Destroyed"]],u.status||"active")}</select></label>`:""}
        <label class="f">Team<select data-gmp="team">${opts([[0,"Neutral"],[1,"Team 1"],[2,"Team 2"]],u.team||0)}</select></label>
        ${u.kind==="npc"?`<label class="f">Tier<select data-gmp="tier">${opts(Object.entries(TIERS).map(([k,t])=>[k,t.name]),u.tier)}</select></label>`:""}
        ${veh&&VEH[u.vtype]?.cargo?`<label class="f">Cargo<input type="number" data-gmp="cargo" min="0" max="${VEH[u.vtype].cargo}" value="${u.cargo??0}"></label>`:""}
        ${u.kind==="marker"&&u.mtype==="fob"?`<label class="f">FOB supply<input type="number" data-gmp="supply" min="0" max="99" value="${u.supply??0}"></label>`:""}</div>
        <div class="row"><input type="text" id="gmName" maxlength="32" value="${esc(u.name||"")}" placeholder="${esc(label(u))}" style="flex:1;width:auto"><button class="btn sm" data-act="gmRename">Rename</button></div>
        <div class="row"><button class="btn sm" data-act="gmPlace">Place…</button><button class="btn sm" data-act="gmRestore">Restore</button><button class="btn sm" data-act="gmSecret">${u.secret?"Reveal to players":"Hide from players"}</button><button class="btn sm bad" data-act="gmRemove">Remove</button></div></details>`;
      return h; },

    /* ---------- teams ---------- */
    objectiveHtml(){ const O=S.obj; if(!call(()=>objOn(),false)) return `<div class="card"><h3>Free play</h3><p class="small muted">No layer objectives. ${esc(S.game.mission||"")}${S.me.isDM?" Pick a layer in the GM tab or start a new game.":""}</p></div>`;
      let h=`<div class="card"><h3>${esc(O.layerName||O.layer)} · ${esc(GAMETYPES[O.type]?.[0]||O.type)}${O.lane?` · lane ${esc(O.lane)}`:""}</h3><p class="small muted">${esc(GAMETYPES[O.type]?.[1]||"")}</p>`;
      if(O.chain){ const act=call(()=>activeFlags(),{}); h+=`<div class="chain">${O.chain.map((f,i)=>{ const v=O.v?.[i]??0; return `<span class="flag ${O.own[i]?this.tc(O.own[i]):""} ${act[i]?"act":""}" title="${esc(f.n)} · ${O.own[i]?teamTag(O.own[i]):"neutral"}${v?` · ${Math.abs(v)}%`:""}">${i+1} ${esc(f.n)}${v&&Math.abs(v)<100?` <span class="muted">${Math.abs(v)}%</span>`:""}</span>`; }).join("")}</div>
        <p class="small muted">Outlined flags are capturable now. At Cleanup each one moves ${CAP_STEP}% per soldier of advantage in its zone (max 3). ${O.type==="Invasion"?`Each flag taken gives the attackers ${S.game.flagTickets} tickets.`:`Losing a flag costs ${S.game.flagTickets} tickets.`}</p>`; }
      if(O.hexes){ const c=[0,1,2].map(t=>O.hexes.filter(x=>(x.own||0)===t).length); h+=`<div class="row"><span class="chip t-${this.tc(1)}">Team 1 <b>${c[1]}</b></span><span class="chip t-${this.tc(2)}">Team 2 <b>${c[2]}</b></span><span class="chip">Neutral <b>${c[0]}</b></span></div><p class="small muted">Capture hexes that border your territory. The team holding fewer hexes bleeds tickets every Cleanup.</p>`; }
      if(O.type==="Destruction"){ const left=[...S.units.values()].filter(x=>x.kind==="cache"&&x.phase===O.phase&&x.status!=="dead").length;
        h+=`<p class="small">Phase <b>${(O.phase??0)+1}</b> of ${O.phases?.length||"?"} · Attacker ${esc(teamTag(O.attacker))}${S.me.isDM||this.team()===O.defender?` · ${left} cache${left===1?"":"s"} left`:""}</p><p class="small muted">Caches take damage only from explosives and C4. Destroy every cache in a phase to open the next.</p>`; }
      return h+`</div>`; },
    squadRoster(n){
      const sol=(this.pview()?.units||[...S.units.values()]).filter(t=>isSoldier(t)&&t.team===n);
      const sqs=[...new Set(sol.map(t=>t.sq||0))].sort((a,b)=>a-b); if(!sqs.length) return `<p class="small muted">No soldiers ${this.team()&&n!==this.team()&&S.game.fog?"spotted":"yet"}.</p>`;
      const mine=this.pc();
      return sqs.map(sq=>{ const mm=sol.filter(t=>(t.sq||0)===sq);
        const body=Object.entries(FIRETEAMS).map(([ft,F])=>{ const inFt=mm.filter(t=>(t.ft||"X")===ft); if(ft==="X"&&!inFt.length) return "";
          const slots=inFt.map(t=>`<button class="slot" data-act="pick" data-v="${esc(t.id)}" style="cursor:pointer;text-align:left"><span>${esc(ROLES[t.role]?.abbr||"?")} · ${esc(label(t))}${t.kind==="pc"?" ★":""}</span><span class="mono">${t.status==="active"||!t.status?(t.hp!=null?`${t.hp}/${t.maxHp}`:""):esc(t.status)}</span></button>`).join("")
            +(F.tmpl||[]).slice(inFt.length).map(r=>`<div class="slot empty"><span>${esc(ROLES[r].abbr)} · open</span></div>`).join("");
          return `<div class="small muted">${esc(F.name)} ${inFt.length}/${F.size}</div><div class="slots">${slots}</div>`; }).join("");
        return `<details class="card" data-k="sq${n}-${sq}" ${mine&&mine.team===n&&mine.sq===sq?"open":""}><summary><h4>${sq?`Squad ${sq}`:"Unassigned"}</h4><span class="small muted">${mm.length}/${SQUAD_MAX}</span></summary>${body}</details>`; }).join(""); },
    poolHtml(n,gm){ const pool=call(()=>poolAvailable(n),[]); if(!pool.length) return `<p class="small muted">${S.unitsData?"This unit has no vehicle pool.":"Loading the vehicle pool…"}</p>`; const u=unitData(n);
      const can=gm||(!this.spectating()&&this.team()===n&&this.T(n).ctl==="players");
      return `<details class="card" data-k="pool${n}-${gm?1:0}"><summary><h4>Vehicle pool · ${esc(u?.n||"")}</h4></summary>${pool.map(p=>`<div class="row"><span style="flex:1;min-width:0">${esc(p.name)} <span class="small muted">· ${esc(VEH[p.vtype]?.n||p.vt)} · ${p.tval} tickets${p.ready?"":` · from round ${p.delayRound}`}${p.waiting?` · ${p.waiting} respawning`:""}</span></span><span class="mono">${p.left}/${p.count}</span>${can?`<button class="btn sm" data-act="deploy" data-n="${n}" data-v="${esc(p.name)}" ${p.left>0&&p.ready?"":"disabled"}>Deploy</button>`:""}</div>`).join("")}
        ${u?.ca?.length?`<p class="small muted">Commander assets: ${esc(u.ca.join(", "))}</p>`:""}</details>`; },
    teamsHtml(){ const g=S.game, me=this.team();
      return `<h2>${esc(MODES[g.mode]?.[0]||"Teams")}</h2><p class="muted small">${esc(MODES[g.mode]?.[1]||"")} Teams are capped at ${TEAM_MAX} soldiers.</p>
      ${S.game.over?`<div class="card"><h3>Game over</h3><p>${esc(S.game.over.team?teamTag(S.game.over.team)+" wins.":"Draw.")} ${esc(S.game.over.why||"")}</p></div>`:""}
      ${this.objectiveHtml()}
      ${[1,2].map(n=>{ const T=this.T(n), u=unitData(n), ids=Object.entries(S.roster||{}).filter(([,r])=>r&&r.team===n).map(([id])=>id);
        const r=k=>call(()=>res(n,k),0), mine=me===n;
        return `<div class="sec card"><div class="row" style="justify-content:space-between"><h3>Team ${n} · ${esc(facName(T.f))}</h3><span class="pill ${this.tc(n)}">${mine?"Your side":me?"Enemy":"Team "+n}</span></div>
          <p class="small">${u?`<b>${esc(u.n)}</b> · ${esc(u.t)}`:esc(T.u||"")} · ${esc(ARCH[arch(T.f)][0])}: ${esc(ARCH[arch(T.f)][1])}</p>
          <div class="row"><span class="chip">Tickets <b>${r("tickets")}/${this.base(n,"tickets")}</b></span><span class="chip">Supply <b>${r("supply")}</b></span><span class="chip">Command <b>${r("cp")}</b></span><span class="chip">Strength <b>${call(()=>teamSoldiers(n).length,0)}/${TEAM_MAX}</b></span></div>
          <p class="small muted">Played by ${T.ctl==="gm"?"the Game Master":T.ctl==="ai"?"the AI bot":"players"}${ids.length?": "+ids.map(id=>`<span data-uid="${esc(id)}"></span>`).join(", "):""}</p>
          ${(T.ctl==="players"||S.me.isDM)&&this.canJoin()?`<div class="row"><button class="btn sm ${mine?"pri":""}" data-act="join" data-v="${n}" ${mine||this.joinWhy(n)?"disabled":""} title="${esc(mine?"":this.joinWhy(n)||"")}">${mine?"You're on this team":"Join Team "+n}</button>${mine&&!this.pc()?`<button class="btn sm" data-act="enlist">Enlist</button>`:""}</div>`:""}
          ${this.squadRoster(n)}${mine&&T.ctl==="players"?this.poolHtml(n,false):""}</div>`; }).join("")}`; },

    /* ---------- log ---------- */
    logHtml(){ const u=this.cur(); const as=u&&this.ctl(u)?u:null; const ro=this.spectating();
      const rows=(this.pview()?.log||S.log||[]).slice(0,150);
      return `${ro?"":`<div class="sec"><h3>Dice tray${as?` · as ${esc(label(as))}`:""}</h3><div class="dice">${[4,6,8,10,12,20,100].map(n=>`<button data-act="die" data-v="${n}">d${n}</button>`).join("")}<button data-act="die" data-v="2d20">2d20</button></div>
        <div class="grid2"><label class="f">Dice<input type="number" id="dN" data-keep min="1" max="20" value="1"></label><label class="f">Modifier<input type="number" id="dMod" data-keep min="-99" max="99" value="0"></label></div>
        <input type="text" id="dLbl" data-keep maxlength="60" placeholder="What's this roll for? (optional)"></div>`}
      <h2>Combat log</h2>${rows.length?`<div class="log">${rows.map(r=>`<div class="entry ${esc(r.result||"")}"><div class="t">${esc(r.text)}</div>${r.detail?`<div class="d">${esc(r.detail)}</div>`:""}${r.notes?`<div class="n">${esc(r.notes)}</div>`:""}<div class="n">${r.round?`R${r.round} · `:""}${esc(r.actor||"")}${r.team?` · T${r.team}`:""}${r.by?` · <span data-uid="${esc(r.by)}"></span>`:""} · ${new Date(r.ts||Date.now()).toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"})}</div></div>`).join("")}</div>`:`<p class="muted">Every attack, check and dice roll lands here. Nothing rolled yet.</p>`}`; },

    /* ---------- GM ---------- */
    gmHtml(){ if(!S.me.isDM) return `<p class="muted">GM tools are for the table's owner and editors.</p>`;
      const g=S.game, O=S.obj, st=this.net(), idx=S.layerIndex?.[g.map]||[], L=LAYERS[g.map]||null;
      const types=[...new Set(idx.map(l=>l[2]))]; const ty=types.includes(this.gmType)?this.gmType:(types.includes(O.type)?O.type:types[0]||"");
      const lays=idx.filter(l=>!ty||l[2]===ty); const curL=O.layer&&lays.some(l=>l[0]===O.layer)?O.layer:lays[0]?.[0];
      const lsel=this.$("#gmLayer")?.value; const layerId=lays.some(l=>l[0]===lsel)?lsel:curL; const LL=L?.find(l=>l.id===layerId);
      const undo=this.undoTop()?.label||null;
      const num=(k,label_,min,max,step=1)=>`<label class="f">${label_}<input type="number" data-g="${k}" min="${min}" max="${max}" step="${step}" value="${esc(g[k]??0)}"></label>`;
      const chk=(k,t)=>`<label class="small"><input type="checkbox" data-g="${k}" ${g[k]?"checked":""}> ${t}</label>`;
      return `<h2>Game Master</h2>
      <div class="card"><p class="small">${S.local?"Solo table: this browser is the referee and saves the game locally.":S.isHost?"This screen is hosting: it referees every order and publishes each player's view.":st.hostId?"Another GM screen is hosting. Your orders go through it.":"No host yet. Keep this page open to referee."}${st.error?` <span class="err">${esc(st.error)}</span>`:""}</p>
        <div class="row"><button class="btn pri" data-act="newGame">New game…</button>${S.local?`<button class="btn" data-act="newSolo">Quick solo game</button>`:""}<label class="small"><input type="checkbox" id="gmPV" ${this.playerView?"checked":""}> Player view (see your team's fog)</label></div></div>
      <div class="sec"><h3>Mode</h3><div class="seg">${Object.entries(MODES).map(([k,v])=>`<label title="${esc(v[1])}"><input type="radio" name="gmMode" value="${k}" ${g.mode===k?"checked":""}> ${esc(v[0])}</label>`).join("")}</div><p class="small muted">${esc(MODES[g.mode]?.[1]||"")}</p></div>
      <div class="sec"><h3>Battlefield</h3><div class="row"><label class="f" style="flex:1">Map<select id="gmMap" data-keep>${opts(MAPS.map(x=>[x.id,`${x.name} (${(x.w/1000).toFixed(1)} km) · ${(S.layerIndex?.[x.id]||[]).length} layers`]),g.map)}</select></label><button class="btn sm" data-act="switchMap" style="align-self:flex-end">Switch map</button></div>
        ${idx.length?`<div class="grid2"><label class="f">Game type<select id="gmLType">${opts(types.map(t=>[t,GAMETYPES[t]?.[0]||t]),ty)}</select></label><label class="f">Layer<select id="gmLayer" data-keep>${opts(lays.map(l=>[l[0],l[1]]),layerId)}</select></label></div>
        ${LL&&LL.lanes?.length?`<label class="f">Lane<select id="gmLane" data-keep>${opts([["","Random lane"],...LL.lanes.map(l=>[l.n,l.n])],O.layer===LL.id?O.lane||"":"")}</select></label>`:""}
        ${LL?`<p class="small muted">${LL.t?`Tickets ${LL.t[0]} / ${LL.t[1]}`:""}${LL.df?` · Layer factions: ${esc(LL.df.map(d=>S.unitsData?.[d]?`${S.unitsData[d].f} ${S.unitsData[d].t}`:d).join(" vs "))}`:""}</p>`:""}
        <div class="row"><label class="small"><input type="checkbox" id="gmLFac" data-keep checked> Use the layer's factions</label><span class="spacer"></span><button class="btn pri" data-act="applyLayer">${call(()=>objOn(),false)?"Re-roll layer":"Start layer"}</button>${call(()=>objOn(),false)?`<button class="btn sm" data-act="freePlay">Free play</button>`:""}</div>
        <p class="small muted">Starting a layer resets the round, places the flags and${g.ticketScale==="layer"?" sets both teams' tickets from the layer":" keeps the sheet's ticket costs"}.</p>`:`<p class="small muted">${S.layerIndex?"This map has no layers (training range). Free play only.":"Loading layer list…"}</p>`}
        <div class="row"><button class="btn sm" data-act="gmSimple" data-v="gm.toMain">Squads to their mains</button></div></div>
      <div class="sec"><h3>Rules dials</h3><div class="row">${chk("fog","Fog of war")}${chk("freeMove","Free movement")}${chk("npcRespawn","NPCs respawn")}${chk("autoPhase","Auto-advance empty phases")}</div>
        <div class="grid2">${num("turnSeconds","Turn timer (s, 0 = off)",0,3600,15)}${num("minutesPerRound","Minutes per round",1,10)}${num("suppDecay","Suppression decay",0,5)}${num("flagTickets","Tickets per lost flag",0,100)}
        <label class="f">Vehicle ticket cost<select data-g="ticketScale">${opts([["layer","Squad's real costs (layer)"],["sheet","Sheet's tabletop costs"]],g.ticketScale)}</select></label></div></div>
      ${[1,2].map(n=>{ const T=this.T(n); const units=Object.entries(S.unitsData||{}).filter(([,u])=>u.f===fac(T.f));
        return `<div class="sec card"><h3>Team ${n}</h3><div class="grid2"><label class="f">Faction<select data-tf="${n}">${opts(Object.entries(FACTIONS).map(([k,v])=>[k,v[0]]),fac(T.f))}</select></label>
          <label class="f">Unit<select data-tu="${n}">${units.length?opts(units.map(([k,u])=>[k,uName(k,u)]),T.u):opts([[T.u,T.u]],T.u)}</select></label>
          <label class="f">Played by<select data-tc="${n}">${opts([["players","Players"],["gm","Game Master"],["ai","AI bot"]],T.ctl)}</select></label>
          <label class="f">Squad tier<select id="gmTier${n}" data-keep>${opts(Object.entries(TIERS).map(([k,t])=>[k,`${t.name} (${t.hp} HP)`]),"vet")}</select></label></div>
          ${[["tickets","Tickets",10],["supply","Supply",1],["cp","Command Points",1]].map(([k,nm,st_])=>`<div class="row"><span style="flex:1">${nm}</span>${st_>1?`<button class="btn sm" data-act="gmRes" data-n="${n}" data-k="${k}" data-v="${-st_}">−${st_}</button>`:""}<button class="btn sm" data-act="gmRes" data-n="${n}" data-k="${k}" data-v="-1">−1</button><b class="mono" style="min-width:3.4em;text-align:center">${call(()=>res(n,k),0)}</b><button class="btn sm" data-act="gmRes" data-n="${n}" data-k="${k}" data-v="1">+1</button>${st_>1?`<button class="btn sm" data-act="gmRes" data-n="${n}" data-k="${k}" data-v="${st_}">+${st_}</button>`:""}</div>`).join("")}
          <div class="row"><button class="btn sm" data-act="gmSquad" data-n="${n}">Spawn NPC squad (9) at main</button><button class="btn sm" data-act="gmSquad" data-n="${n}" data-pick="1">…at a point</button></div>
          ${this.poolHtml(n,true)}</div>`; }).join("")}
      <div class="sec"><h3>Spawn</h3><div class="grid2"><label class="f">What<select id="spWhat" data-keep>${opts([["npc","Soldier"],["squad","Full squad"],["vehicle","Vehicle"],["marker","Marker"],["cache","Weapons cache"]])}</select></label>
        <label class="f">Team<select id="spTeam" data-keep>${opts([[2,"Team 2"],[1,"Team 1"],[0,"Neutral"]])}</select></label>
        <label class="f">Role<select id="spRole" data-keep>${opts(Object.entries(ROLES).map(([k,r])=>[k,r.name]),"rifle")}</select></label>
        <label class="f">Tier<select id="spTier" data-keep>${opts(Object.entries(TIERS).map(([k,t])=>[k,`${t.name} (${t.hp} HP)`]),"rnf")}</select></label>
        <label class="f">Vehicle<select id="spV" data-keep>${opts(Object.entries(VEH).map(([k,v])=>[k,v.n]),"apc")}</select></label>
        <label class="f">Marker<select id="spM" data-keep>${opts(Object.entries(MARKERS).map(([k,v])=>[k,v[0]]),"obj")}</select></label>
        <label class="f">Count<input type="number" id="spN" data-keep min="1" max="12" value="1"></label><label class="f">Name (optional)<input type="text" id="spName" data-keep maxlength="32"></label></div>
        <div class="row"><label class="small"><input type="checkbox" id="spSecret" data-keep> Hidden from players</label><span class="spacer"></span><button class="btn" data-act="gmSpawn" data-pick="1">Pick point…</button><button class="btn pri" data-act="gmSpawn">At view centre</button></div>
        <p class="small muted">Role and tier apply to soldiers and squads; vehicle and marker to their kinds. Insurgent NPCs spawn hidden in GM mode.</p></div>
      <div class="sec"><h3>Players</h3>${Object.entries(S.roster||{}).filter(([,r])=>r).length?Object.entries(S.roster).filter(([,r])=>r).map(([id,r])=>{ const pc=r.pc&&S.units.get(r.pc);
        return `<div class="row"><span style="flex:1;min-width:0"><span data-uid="${esc(id)}"></span>${pc?` <span class="small muted">· ${esc(label(pc))}</span>`:""}</span><select data-roster="${esc(id)}" style="width:auto">${opts([[0,"Remove"],[1,"Team 1"],[2,"Team 2"]],r.team)}</select></div>`; }).join(""):`<p class="small muted">No one has joined yet. Share the page and players pick a side from the Sheet tab.</p>`}</div>
      <div class="sec"><h3>Mission briefing</h3><select id="gmMission" data-keep>${opts(MISSIONS.map(x=>[x[0],x[0]]),g.mission)}</select>
        <textarea id="gmBrief" maxlength="2000" placeholder="Briefing everyone sees in the lobby and on the Sheet tab">${esc(g.briefing||"")}</textarea><div class="row"><button class="btn sm pri" data-act="saveBrief">Save mission</button><button class="btn sm" data-act="sampleMission">Load "Hold the Ridge"</button></div></div>
      <div class="sec"><h3>Random event (d6)</h3>${(g.events||EVENTS).map((e,i)=>`<div class="row"><b class="mono">${i+1}</b><input type="text" data-ev="${i}" value="${esc(e)}" maxlength="80" style="flex:1;width:auto"></div>`).join("")}<div class="row"><button class="btn" data-act="gmSimple" data-v="gm.event">Roll event</button><button class="btn sm" data-act="saveEvents">Save table</button></div></div>
      ${call(()=>NET.sample,null)?`<div class="sec"><h3>Narrator</h3><p class="small muted">Turns the last few log entries into radio chatter.</p><div class="row"><button class="btn" data-act="narrate">Narrate the action</button>${this.narration?`<button class="btn sm pri" data-act="postNarration">Post to log</button><button class="btn sm" data-act="dropNarration">Discard</button>`:""}</div>${this.narration?`<div class="card"><p style="white-space:pre-wrap">${esc(this.narration)}</p></div>`:""}</div>`:""}
      <div class="sec"><h3>Housekeeping</h3>
        <div class="row"><label class="f" style="flex-direction:row;align-items:center;gap:6px">Round<input type="number" id="gmRound" data-keep min="1" max="999" value="${S.turn.round}" style="width:5em"></label><select id="gmPhase" data-keep style="width:auto">${opts(PHASES.map((p,i)=>[i,`${phaseTeamAt(i)?`T${phaseTeamAt(i)} `:""}${p[0]}`]),S.turn.phase)}</select><button class="btn sm" data-act="gmTurn">Set turn</button></div>
        <div class="row"><button class="btn sm" data-act="gmUndo" ${!undo?"disabled":""} title="${esc(undo?"Undo: "+undo:"Undo the last order")}">Undo${undo?`: ${esc(undo.slice(0,28))}`:""}</button><button class="btn sm" data-act="gmSimple" data-v="gm.scene">New scene</button><button class="btn sm" data-act="gmSimple" data-v="gm.clearDead">Remove the dead</button><button class="btn sm bad" data-act="gmConfirm" data-v="gm.clearLog">Clear log</button></div>
        <div class="row">${!S.local?`<button class="btn sm bad" data-act="gmConfirm" data-v="gm.purgeV2">Delete old v2 data</button>`:""}<button class="btn sm bad" data-act="clearBoard">Clear the board</button></div>
        <p class="small muted">${typeof BUILD_INFO!=="undefined"?`Build ${esc(BUILD_INFO.commit)}${BUILD_INFO.dirty?"+":""} · `:""}Scene ${g.scene??1}</p></div>`; },

    /* ---------- codex ---------- */
    codexHtml(){
      const roleCard=([k,r])=>{ const fts=Object.entries(FIRETEAMS).filter(([,F])=>F.roles.includes(k)).map(([,F])=>F.name).join(", ");
        const items=Object.entries(r.items).map(([i,n])=>{ const w=WEAPONS[i]; return [esc(w?.n||(i==="ammobag"?"Ammo bag":i)),String(n),w?.dmg?esc(w.dmg):w?.heal?`heals ${esc(w.heal)}`:"—",w?.rng?`${w.rng} (${w.rng*ZONE} m)`:"—"]; });
        return `<details class="card" data-k="role-${k}"><summary><h4>${esc(r.name)} <span class="small muted">· ${esc(r.abbr)} · ${esc(KIT[r.kit])}</span></h4></summary>
          <p class="small"><b>Core:</b> ${esc(r.core)}</p><p class="small"><b>Gear:</b> ${esc(r.gear)}</p><p class="small"><b>Weakness:</b> ${esc(r.weak)}</p>
          ${tbl(["Loadout","Qty","Effect","Range (zones)"],items,true)}
          ${tbl(["",""],[["Fireteams",esc(fts||"—")],["Per squad",PER_SQUAD[k]?String(PER_SQUAD[k])+(k==="hat"?" (+1 with HAT+ units)":""):r.kit==="fs"?"Fire Support: 3 per squad in total":"—"],["Role bonus",r.rb?`+1 ${esc(r.rb.label)}`:"—"],["Recommended",esc(Object.entries(REC[k]||{}).map(([s,v])=>`${s} ${v}`).join(", "))+add()]],true)}</details>`; };
      const facCard=([k,[nm,a]])=>{ const us=Object.values(S.unitsData||{}).filter(u=>u.f===k);
        return `<details class="card" data-k="fac-${k}"><summary><h4>${esc(nm)} <span class="small muted">· ${esc(k)}</span></h4></summary><p class="small"><b>${esc(ARCH[a][0])}.</b> Perk: ${esc(ARCH[a][1])}.</p>
          ${us.length?us.map(u=>`<div class="sec"><p class="small"><b>${esc(u.t)}</b> · ${esc(u.n)}${u.c?.length?` <span class="muted">(${esc(u.c.join(", "))})</span>`:""}</p>${tbl(["Vehicle","Type","Count","Tickets","Respawn"],u.v.map(([vn,c,vt,tx,,resp])=>[esc(vn),esc(VEH[VTYPE[vt]||"apc"]?.n||vt),c,tx,resp?`${resp} min`:"—"]),true)}${u.ca?.length?`<p class="small muted">Commander: ${esc(u.ca.join(", "))}</p>`:""}</div>`).join(""):`<p class="small muted">${S.unitsData?"No units listed for this faction.":"Loading units…"}</p>`}</details>`; };
      const W_=Object.entries(WEAPONS);
      return `<h2>Codex</h2><p class="muted small">Kits, weapons and vehicles from the FIREFIGHT sheet. Factions and vehicle pools are Squad's real units (squadcalc.app). <span class="addition">Table addition</span> marks numbers this board adds.</p>
      <div class="sec"><h3>Kits</h3>${Object.entries(ROLES).map(roleCard).join("")}</div>
      <div class="sec"><h3>Squad template</h3>${tbl(["Fireteam","Size","Default kits","Allowed kits"],Object.values(FIRETEAMS).map(F=>[F.name,F.size,F.tmpl.map(r=>ROLES[r].abbr).join(", ")||"—",F.roles.map(r=>ROLES[r].abbr).join(", ")]))}<p class="small muted">Squads of ${SQUAD_MAX}; teams of ${TEAM_MAX}. PLA-style factions (Flexible loadouts) may put any infantry kit in Bravo or Charlie.</p></div>
      <div class="sec"><h3>Weapons and gear</h3>${tbl(["Item","Type","Damage","Range","Loads","Rule"],W_.map(([k,w])=>[esc(w.n)+(w.add?add():""),esc(w.type),esc(w.dmg||w.heal||"—"),w.rng?`${w.rng} (${w.rng*ZONE} m)`:"—",String(w.loads??"—"),esc(w.rule)]),true)}</div>
      <div class="sec"><h3>Vehicles</h3>${tbl(["Class","HP","Armor","Def","Speed","Crew/Pax","Tickets"],Object.values(VEH).map(v=>[esc(v.n)+(v.add?add():""),v.hp,v.armor,v.def,`${v.spd} zones`,`${v.crew}/${v.pax}`,v.tickets]),true)}
        ${Object.entries(VEH).map(([k,v])=>`<details class="card" data-k="veh-${k}"><summary><h4>${esc(v.n)} <span class="small muted">· ${esc(v.insp)}</span></h4></summary>${v.w.length?tbl(["Weapon","Damage","Range","Ammo"],v.w.map(w=>[w.n+(w.ap?` (AP ${w.ap})`:"")+(w.area?` · ${w.area} m blast`:""),w.dmg,`${w.rng} (${w.rng*ZONE} m)`,w.ammo])):`<p class="small muted">Unarmed.</p>`}<p class="small"><b>Special:</b> ${esc(v.special)}</p><p class="small muted"><b>Weak:</b> ${esc(v.weak)}</p><p class="small muted">Squad types: ${esc(Object.entries(VTYPE).filter(([,c])=>c===k).map(([t])=>t).join(", ")||"—")}</p></details>`).join("")}</div>
      <div class="sec"><h3>Damage states</h3>${tbl(["State","At","Effect"],VSTATES.map(([n,f,t])=>[n,`≤ ${Math.round(f*100)}% hull`,t]))}</div>
      <div class="sec"><h3>Factions</h3>${Object.entries(FACTIONS).map(facCard).join("")}</div>
      <div class="sec"><h3>Enemy tiers</h3>${tbl(["Tier","HP","Bonus","Behavior"],Object.values(TIERS).map(t=>[t.name,t.hp,sgn(t.lvl),t.beh]))}<p class="small muted">NPC soldiers use their kit's recommended stats plus the tier bonus.</p></div>
      <div class="sec"><h3>Buildables${add()}</h3>${tbl(["Build","Supply","Rule"],Object.entries(BUILD).map(([k,b])=>[b.n,b.cost,k==="fob"?`Needs a logistics truck within 20 m. ${b.r} m radius for HABs and supply. FOBs keep the map's exclusion distance apart.`:k==="hab"?"Inside your FOB radius. Spawn point unless enemies are within 50 m.":k==="crate"?"Rearm within 1 zone. Anyone can build it.":"Soldiers within 8 m get hard cover."]))}</div>`; },

    /* ---------- rules ---------- */
    rulesHtml(){ const g=S.game;
      return `<div class="sec"><h2>Field manual</h2><p class="muted small">Core rules are the FIREFIGHT sheet's. Squad mechanics follow the Squad Wiki. <span class="addition">Table addition</span> marks numbers this board adds so play can resolve.</p>
      <h3>Resolution</h3><p>Roll d20 + stat modifier (+1 role bonus where it applies) against a DC. Modifier = (stat − 10) ÷ 2, rounded down. Natural 20 always succeeds and doubles damage dice; natural 1 always fails (a fumbled shot can hit a friendly within 1 zone of the target).</p>${tbl(["DC","Difficulty","Example"],DCS)}
      <h3>Stats</h3>${tbl(["Stat","Name","Used for"],STATS)}<p class="small">Assign the array ${ARRAY.join(", ")}. Max HP = Grit, between 8 and 14. NPCs use their kit's recommended stats plus the tier bonus.</p>
      <h3>Attacking</h3><p class="small">Attack = d20 + MRK vs the target's <b>Defense</b> = 10 + MOB modifier + ${INF_ARMOR} body armor + cover (light +2, hard +4). Each weapon lists its range in zones (1 zone = ${ZONE} m); you may shoot up to double range at disadvantage. Vehicles use their own Defense; armor is subtracted from damage (anti-armor weapons ignore 2, mines and C4 ignore it all, flank or rear hits −2).</p>
      <h3>Advantage and disadvantage</h3>${tbl(["Advantage","Disadvantage"],[["Flanking: a teammate sees the target from 90°+ away","Target in hard cover (not vs arcing or Called Shots)"],["Spotter call-out on the target this round","Beyond listed range, or no line of sight"],["Commander call (vehicle)","Suppressed, or wounded (Mobility checks)"],["Eyes in the Sky (transport heli within 300 m)","Marksman within 3 zones; MBT vs infantry without a call-out"],["Insurgent ambush: first strike","Evasive light vehicle"]])}<p class="small muted">They don't stack; one of each cancels out.</p>
      <h3>Turn order</h3>${tbl(["#","Phase","What happens"],PHASES.map((p,i)=>[i+1,(p[2]?`${p[2]===1?"First":"Second"} team's `:"")+p[0],p[1]]))}<p class="small">Initiative alternates: Team 1 goes first in odd rounds, Team 2 in even rounds. Soldiers move ${m(MOVE_ZONES)} per Movement phase; vehicles by speed (halved when damaged). Moving more than 1 zone drops cover, bipods and overwatch. Each unit gets <b>one action</b> per Action phase. Overwatch fires at the first enemy that moves into the watcher's range and sight.${g.turnSeconds?` The GM set a ${g.turnSeconds}-second turn timer.`:""}</p>
      <h3>Suppression</h3><p class="small">You are suppressed when Suppression exceeds your Grit modifier: disadvantage on every roll. Each attack adds points up to its class cap; misses still suppress. Explosions suppress both teams. Recover in cover with an action. It decays by ${g.suppDecay} each Cleanup.</p>${tbl(["Class","Points","Cap","Spread","Squad Wiki"],Object.values(SUPP).map(s=>[s.n,s.pts,s.cap,s.r?`${s.r} m`:"target only",s.src]))}
      <h3>Health</h3>${tbl(["State","Rule"],[["Bleeding","A hit for over 10% of max HP that leaves you below 75% starts bleeding: −1 HP each Cleanup until bandaged."],["Wounded","At half HP or less: disadvantage on Mobility."],["Downed","At 0 HP: a 3-round bleed-out clock (it doesn't reset until you respawn). Damage past −half max HP kills outright."],["Bandage","Heals 1d4 and stops bleeding, or stabilizes a downed soldier. Medics: automatic. Others: DC 15 Craft (DC 20 suppressed)."],["Revive","Medic only, one action: back to 1 HP."],["Medkit","Medic only: 2d6, once per target per scene, after bleeding stops."],["Dead","−1 ticket. Respawn 2 rounds later at a main, HAB or your squad's Rally for −1 ticket."]])}
      <h3>Vehicles</h3>${tbl(["State","Hull","Effect"],VSTATES.map(([n,f,t])=>[n,`≤ ${Math.round(f*100)}%`,t]))}<p class="small">Armored vehicles need Crewmen to drive and gun; helicopters need a Pilot. Passengers in closed vehicles have hard cover but can't fire. A destroyed vehicle costs its tickets and returns to the pool after its respawn time (${g.minutesPerRound||2} minutes per round).</p>
      <h3>Logistics${add()}</h3><p class="small">Trucks load Supply at the main. Engineers build a FOB next to a loaded truck (${BUILD.fob.cost} supply), then HABs (${BUILD.hab.cost}), sandbags and crates (${BUILD.crate.cost}) inside its ${BUILD.fob.r} m radius. Riflemen restock teammates from the ammo bag; anyone rearms at a crate or truck.</p>
      <h3>Objectives</h3>${tbl(["Type","Goal"],Object.values(GAMETYPES))}<p class="small">Flags and hexes capture at Cleanup: ${CAP_STEP}% per soldier of advantage in the zone (max 3), neutralizing before capturing. A team at 0 tickets loses.</p>
      <h3>Fog of war${add()}</h3><p class="small">With fog on you see an enemy when a teammate has line of sight within spotting range (about ${SPOT_BASE} m + ${SPOT_AWR} m per Awareness bonus; cover and being downed shrink it, vehicles are seen further), when it fired nearby this round, or when recon covers it.</p>
      <h3>Factions</h3>${tbl(["Perk family","Playstyle","Perk"],Object.entries(ARCH).map(([k,v])=>[Object.entries(FACTIONS).filter(([,f])=>f[1]===k).map(([id])=>id).join(", "),v[0],v[1]]))}
      <h3>Sources</h3><p class="small"><a href="https://squad.fandom.com/wiki/Suppression" target="_blank" rel="noopener">Squad Wiki: Suppression</a> · <a href="https://squad.fandom.com/wiki/Health_Management" target="_blank" rel="noopener">Health Management</a> · <a href="https://squad.fandom.com/wiki/Kit_Role_Selection" target="_blank" rel="noopener">Kit Role Selection</a> · <a href="https://squadcalc.app" target="_blank" rel="noopener">squadcalc.app</a></p></div>`; },

    /* ---------- modals ---------- */
    modal(html,focus=true){ const mo=this.$("#modal"), b=this.$("#modalBox"); if(this._resolve){ const r=this._resolve; this._resolve=null; r(null); } b.innerHTML=html; mo.hidden=false; this.fillNames(b); const f=focus&&b.querySelector("input[autofocus]"); if(f&&!this.phone()) setTimeout(()=>f.focus(),0); return b; },
    close(){ const mo=this.$("#modal"); if(mo.hidden) return; mo.hidden=true; this.$("#modalBox").innerHTML=""; this.wiz=null; const r=this._resolve; this._resolve=null; if(r) r(null); },
    howTo(){ this.modal(`<div class="hd"><h2>How to play</h2><button class="close" data-act="close" aria-label="Close">×</button></div><div class="guide sec">
      <ol class="steps">
        <li><div><b>Join and enlist.</b><p class="small">Pick a team, then enlist: squad, fireteam, kit and the stat array 14, 13, 12, 10, 9, 8. Teammates who aren't owned by a player (NPCs) can be commanded by anyone on a player team.</p></div></li>
        <li><div><b>Read the turn box.</b><p class="small">Each round runs Orders → Team 1 Move → Team 1 Act → Team 2 Move → Team 2 Act → Cleanup. The turn box (bottom right; top left on phones) shows whose phase it is. Press <b>End phase</b> when your side is done.</p></div></li>
        <li><div><b>Move.</b><p class="small">In your Movement phase, select a token and tap the map: a ghost path shows the distance and height change; press Move to confirm. On a computer you can drag the token. Everyone moves up to 6 zones (60 m).</p></div></li>
        <li><div><b>Act.</b><p class="small">In your Action phase, open the Sheet tab and press an action: Attack, throw, bandage, build… then pick a target on the map. Each unit gets one action; dashed buttons are free. Greyed buttons say why on hover.</p></div></li>
        <li><div><b>Use the tools.</b><p class="small"><b>Ruler</b> measures range bands, <b>LOS</b> checks line of sight over the terrain, <b>Ping</b> marks a spot for everyone (Alt-click works too). Take cover from the Sheet: light +2, hard +4 Defense.</p></div></li>
        <li><div><b>Win.</b><p class="small">Take the objectives on the Teams tab and bleed the enemy's tickets. Every death, respawn and lost vehicle costs tickets; a team at 0 loses.</p></div></li>
      </ol>
      <p class="small muted">Rules and every number are on the Rules and Codex tabs. ${S.me.isDM?"As GM you set up games from the GM tab, and can play either side.":""}</p>
      <div class="row">${!this.team()&&this.canJoin()?`<button class="btn pri" data-act="lobby">Join a team</button>`:""}${S.me.isDM?`<button class="btn" data-act="newGame">Set up a new game</button>`:""}<button class="btn ${this.team()||!this.canJoin()?"pri":""}" data-act="close">Got it</button></div></div>`); },
    seatModal(u,v){ return new Promise(res=>{ const V=VEH[v.vtype]; const seats=[...call(()=>seatsOf(v),[]),...(V.pax?["pax"]:[])];
      const b=this.modal(`<div class="hd"><h2>Board ${esc(label(v))}</h2><button class="close" data-act="close">×</button></div><p class="small muted">${esc(V.n)} · ${V.crew} crew, ${V.pax} passengers.${V.armored?" Armored: Crewmen drive and gun.":""}${V.air?" Pilots fly.":""}</p>
        <div class="acts">${seats.map(s=>{ const why=call(()=>canSit(u,v,s),"?"); const occ=s==="pax"?`${(v.pax||[]).length}/${V.pax}`:(v.seats?.[s]?label(S.units.get(v.seats[s])||{}):"empty");
          return `<button class="btn ${why?"":"pri"}" data-seat="${s}" ${why?`disabled title="${esc(why)}"`:""}>${esc(s==="pax"?"Passenger":s[0].toUpperCase()+s.slice(1))} <span class="small">(${esc(occ)})</span></button>`; }).join("")}</div>
        <div class="why">${seats.map(s=>{ const w=call(()=>canSit(u,v,s),null); return w?`${esc(s)}: ${esc(w)}`:""; }).filter(Boolean).join("<br>")}</div>`);
      this._resolve=res; b.querySelectorAll("[data-seat]").forEach(x=>x.onclick=()=>{ this._resolve=null; this.close(); res(x.dataset.seat); }); }); },

    /* ---------- enlist ---------- */
    openEnlist(existing){
      if(!existing&&this.pc()) existing=this.pc();
      if(!existing&&this.net().readOnly){ this.toast("You can watch this table but not play.","fail"); return; }
      const t=existing||{}; const teams=[1,2].filter(n=>this.T(n).ctl==="players"||S.me.isDM);
      if(!teams.length){ this.toast("Neither side is open to players. The GM can change that in the GM tab.","fail"); return; }
      let team=t.team||(teams.includes(this.team())?this.team():teams[0]);
      const st={...(t.stats||REC.rifle)}; let ft=t.ft||"B", role=t.role||"rifle", name=t.name||"";
      const mn=existing&&call(()=>mainOf(existing.team),null);
      const reKit=!existing||existing.status==="dead"||S.turn.round===1||(mn&&dist(existing,mn)<=mn.r);
      const mem=(n,s)=>[...S.units.values()].filter(x=>isSoldier(x)&&x.team===n&&x.sq===s&&x.id!==t.id);
      const openSq=n=>{ for(let s=1;s<=12;s++){ const k=mem(n,s); if(k.length<SQUAD_MAX&&Object.keys(FIRETEAMS).some(f=>f!=="SL"&&k.filter(x=>x.ft===f).length<FIRETEAMS[f].size)) return s; } return 1; };
      let sq=t.sq||openSq(team);
      let first=true; const draw=()=>{ const b=this.$("#modalBox"); b.querySelectorAll("[data-stat]").forEach(x=>st[x.dataset.stat]=+x.value); const nm=b.querySelector("#enName"); if(nm) name=nm.value;
        const sqs=[...new Set([...S.units.values()].filter(x=>isSoldier(x)&&x.team===team).map(x=>x.sq||1))]; const maxSq=Math.max(0,...sqs);
        const blk=k=>call(()=>roleBlock(team,sq,ft,k,t.id||null),null);
        this.modal(`<div class="hd"><h2>${existing?"Edit soldier":"Enlist"}</h2><button class="close" data-act="close" aria-label="Close">×</button></div>
          ${existing&&!reKit?`<p class="small muted">Kit, squad and stats can change only while dead, inside your main, or in round 1. You can still rename.</p>`:""}
          <div class="grid2"><label class="f">Callsign<input type="text" id="enName" maxlength="32" value="${esc(name)}" placeholder="Cpl. Example" autofocus></label>
          <label class="f">Team<select id="enTeam" ${existing?"disabled":""}>${opts(teams.map(n=>[n,`Team ${n} · ${facName(this.T(n).f)}`]),team)}</select></label></div>
          <fieldset ${reKit?"":"disabled"} style="border:0;padding:0;margin:0;display:flex;flex-direction:column;gap:14px;min-width:0">
          <label class="f">Squad<select id="enSq">${opts(Array.from({length:Math.min(12,maxSq+1)},(_,i)=>i+1).map(s=>[s,`Squad ${s} (${mem(team,s).length}/${SQUAD_MAX})${s>maxSq?" · new":""}`]),sq)}</select></label>
          <div class="sec"><h3>Fireteam</h3><div class="seg">${Object.entries(FIRETEAMS).map(([k,F])=>{ const n=mem(team,sq).filter(x=>x.ft===k).length; return `<label><input type="radio" name="enFt" value="${k}" ${k===ft?"checked":""} ${n>=F.size&&k!==t.ft?"disabled":""}> ${esc(F.name)} ${n}/${F.size}</label>`; }).join("")}</div></div>
          <div class="sec"><h3>Kit</h3><div class="seg">${Object.entries(ROLES).map(([k,r])=>{ const why=blk(k); return `<label title="${esc(why||r.core)}"><input type="radio" name="enRole" value="${k}" ${k===role?"checked":""} ${why?"disabled":""}> ${esc(r.name)}</label>`; }).join("")}</div><p class="small muted" id="enRoleInfo">${esc(ROLES[role].core)} · ${esc(ROLES[role].gear)}</p></div>
          <div class="sec"><div class="row" style="justify-content:space-between"><h3>Stats: 14, 13, 12, 10, 9, 8</h3><button class="btn sm" id="enRec" type="button">Recommended for kit</button></div><div class="stats">${STATS.map(([k,n])=>`<label class="stat" title="${esc(n)}: ${esc(STATS.find(s=>s[0]===k)[2])}"><small>${k}</small><select data-stat="${k}">${ARRAY.map(v=>`<option ${v===st[k]?"selected":""}>${v}</option>`).join("")}</select><em>${sgn(mod(st[k]))}</em></label>`).join("")}</div>
          <p class="small muted">Max HP = Grit (${clamp(st.GRT||12,8,14)}). ${ROLES[role].rb?`Role bonus: +1 ${esc(ROLES[role].rb.label)}.`:""}</p></div></fieldset>
          <div class="err" id="enErr"></div>
          <div class="row"><button class="btn pri" id="enSave">${existing?"Save changes":"Deploy to the map"}</button><button class="btn" data-act="close">Cancel</button></div>`,first); first=false;
        const $=s=>this.$(s);
        $("#enTeam").onchange=e=>{ team=+e.target.value; sq=openSq(team); draw(); };
        $("#enSq").onchange=e=>{ sq=+e.target.value; draw(); };
        document.querySelectorAll("[name=enFt]").forEach(r=>r.onchange=()=>{ ft=r.value; if(blk(role)){ const first=Object.keys(ROLES).find(k=>!blk(k)); if(first) role=first; } draw(); });
        document.querySelectorAll("[name=enRole]").forEach(r=>r.onchange=()=>{ role=r.value; draw(); });
        document.querySelectorAll("[data-stat]").forEach(s=>s.onchange=()=>draw());
        $("#enRec").onclick=()=>{ Object.assign(st,REC[role]); document.querySelectorAll("[data-stat]").forEach(s=>s.value=st[s.dataset.stat]); draw(); };
        $("#enSave").onclick=()=>save(); $("#enName").onkeydown=e=>{ if(e.key==="Enter") save(); };
      };
      const save=async()=>{ const $=s=>this.$(s), err=$("#enErr"); document.querySelectorAll("[data-stat]").forEach(s=>st[s.dataset.stat]=+s.value);
        const nm=$("#enName").value.trim().slice(0,32); if(!nm){ err.textContent="Give your soldier a callsign."; return; }
        if(Object.values(st).slice().sort((a,b)=>b-a).join()!==ARRAY.join()){ err.textContent="Use each value of the array once: 14, 13, 12, 10, 9, 8."; return; }
        const stats=Object.fromEntries(STATS.map(([k])=>[k,st[k]]));
        if(reKit){ const why=call(()=>roleBlock(team,sq,ft,role,t.id||null),null); if(why){ err.textContent=why+". Pick another kit, fireteam or squad."; return; } }
        const btn=$("#enSave"); btn.disabled=true; btn.textContent="Sending…"; let r;
        if(existing){ const p={}; if(nm!==existing.name) p.name=nm;
          if(reKit){ if(role!==existing.role) p.role=role; if(sq!==existing.sq) p.sq=sq; if(ft!==existing.ft) p.ft=ft; if(JSON.stringify(stats)!==JSON.stringify(Object.fromEntries(STATS.map(([k])=>[k,existing.stats?.[k]])))) p.stats=stats; }
          if(!Object.keys(p).length){ this.close(); return; } r=await this.order("editpc",existing,p); }
        else { if(this.team()!==team){ const j=await this.order("join",null,{team}); if(!j.ok){ btn.disabled=false; btn.textContent="Deploy to the map"; err.textContent=j.msg||""; return; } }
          r=await this.order("enlist",null,{name:nm,team,sq,ft,role,stats}); if(r.ok){ this.pendingPC=true; this.toast(`${nm} deploys with Squad ${sq}.`,"win"); } }
        if(r.ok){ this.close(); this.tab="sheet"; this.render(); } else { btn.disabled=false; btn.textContent=existing?"Save changes":"Deploy to the map"; err.textContent=r.msg||"Refused."; } };
      draw();
    },

    /* ---------- new game wizard (admins) ---------- */
    async layerData(map){ if(LAYERS[map]?.length) return LAYERS[map]; if(this.lay[map]) return this.lay[map];
      try{ const r=await fetch(`data/layers/${map}.json`); if(!r.ok) throw 0; const j=await r.json(); if(Array.isArray(j)&&j.length) this.lay[map]=j; return Array.isArray(j)?j:[]; }catch(e){ return []; } }, // a failed fetch isn't cached: the next draw retries
    newGame(){ if(!S.me.isDM){ this.toast("Only the GM can start a new game.","fail"); return; }
      const g=S.game, O=S.obj; const idx=S.layerIndex?.[g.map]||[];
      this.wiz={mode:g.mode||"ai",map:g.map,type:O.type&&O.type!=="free"?O.type:(idx.find(l=>l[2]==="RAAS")?"RAAS":idx[0]?.[2]||"free"),layer:O.layer||"",lane:"",factions:true,
        f1:fac(this.T(1).f),u1:this.T(1).u,f2:fac(this.T(2).f),u2:this.T(2).u,fog:!!g.fog,turnSeconds:g.turnSeconds||0,freeMove:!!g.freeMove,npcRespawn:g.npcRespawn!==false,ticketScale:g.ticketScale||"layer",
        clear:"all",clearLog:true,front:true,tickets:"table",autoPhase:g.autoPhase!==false,diff:"normal",sq1:g.mode==="ai"?1:0,sq2:g.mode==="pvp"?0:1,tier1:"vet",tier2:"vet",me:S.me.isDM&&g.mode==="gm"?0:(this.team()||1),enlist:true,briefing:"",step:0};
      this.wizForces(); this.drawWiz(); },
    wizForces(){ const w=this.wiz; if(w&&w.mode==="ai"&&DIFF[w.diff]) [w.sq2,w.tier2]=aiForces(w); },
    async drawWiz(){ const w=this.wiz; if(!w) return; const L=await this.layerData(w.map); if(this.wiz!==w) return; if(w.mode==="ai"&&w.me===2) w.me=1; // the AI plays Team 2: Team 1's NPC squads need someone on Team 1
      const idx=S.layerIndex?.[w.map]||L.map(l=>[l.id,l.n,l.mode]); const types=[...new Set(idx.map(l=>l[2]))];
      if(w.type!=="free"&&!types.includes(w.type)) w.type=types.includes("RAAS")?"RAAS":types[0]||"free";
      const lays=idx.filter(l=>l[2]===w.type); if(w.type!=="free"&&!lays.some(l=>l[0]===w.layer)) w.layer=lays[0]?.[0]||"";
      const LL=L.find(l=>l.id===w.layer); if(LL&&w.lane&&!(LL.lanes||[]).some(l=>l.n===w.lane)) w.lane="";
      if(LL&&w.factions&&LL.df){ [1,2].forEach(n=>{ const d=S.unitsData?.[LL.df[n-1]]; if(d){ w["u"+n]=LL.df[n-1]; w["f"+n]=d.f; } }); }
      const unitsOf=f=>Object.entries(S.unitsData||{}).filter(([,u])=>u.f===f);
      const teamSel=n=>`<div class="card"><h4>Team ${n}${n===1&&LL?.mode==="Invasion"?" · attacker":n===2&&LL?.mode==="Invasion"?" · defender":""}</h4><div class="grid2"><label class="f">Faction<select data-w="f${n}" ${w.factions&&LL?"disabled":""}>${opts(Object.entries(FACTIONS).map(([k,v])=>[k,v[0]]),w["f"+n])}</select></label>
        <label class="f">Unit<select data-w="u${n}" ${w.factions&&LL?"disabled":""}>${opts(unitsOf(w["f"+n]).map(([k,u])=>[k,uName(k,u)]),w["u"+n])||opts([[w["u"+n],w["u"+n]]])}</select></label></div><p class="small muted">${esc(ARCH[arch(w["f"+n])][0])}: ${esc(ARCH[arch(w["f"+n])][1])}</p></div>`;
      const ctl2=w.mode==="gm"?"the GM":w.mode==="ai"?"the AI":"players";
      const b=this.modal(`<div class="hd"><h2>New game</h2><button class="close" data-act="close" aria-label="Close">×</button></div><div class="wiz">
        <div class="sec"><h3><em>1</em>Mode</h3><div class="seg col">${Object.entries(MODES).map(([k,v])=>`<label><input type="radio" name="wMode" value="${k}" ${w.mode===k?"checked":""}> <span><b>${esc(v[0])}</b> <span class="small muted">· ${esc(v[1])}</span></span></label>`).join("")}</div></div>
        <div class="sec"><h3><em>2</em>Map</h3><select data-w="map">${opts(MAPS.map(x=>[x.id,`${x.name} · ${(x.w/1000).toFixed(1)} km · ${(S.layerIndex?.[x.id]||[]).length} layers`]),w.map)}</select></div>
        <div class="sec"><h3><em>3</em>Game type and layer</h3><div class="seg">${[...types,"free"].map(t=>`<label title="${esc(GAMETYPES[t]?.[1]||"")}"><input type="radio" name="wType" value="${esc(t)}" ${w.type===t?"checked":""}> ${esc(GAMETYPES[t]?.[0]||t)}</label>`).join("")}</div>
          <p class="small muted">${esc(GAMETYPES[w.type]?.[1]||"")}</p>
          ${w.type!=="free"?`<div class="grid2"><label class="f">Layer<select data-w="layer">${opts(lays.map(l=>[l[0],l[1]]),w.layer)}</select></label>${LL?.lanes?.length?`<label class="f">Lane<select data-w="lane">${opts([["","Random lane"],...LL.lanes.map(l=>[l.n,l.n])],w.lane)}</select></label>`:"<span></span>"}</div>
          ${LL?`<p class="small muted">${LL.t?`Tickets ${LL.t[0]} vs ${LL.t[1]}`:""}${LL.chain?` · ${LL.chain.length} flags`:""}${LL.hexes?` · ${LL.hexes.length} hexes`:""}${LL.phases?` · ${LL.phases.length} cache phases`:""}${LL.lanes?` · ${LL.lanes.length} lanes`:""}</p>`:`<p class="small muted">${L.length?"":"Loading the layer…"}</p>`}`:`<p class="small muted">No flags: use the mission briefing and GM markers. Squads spawn on opposite sides of the map.</p>`}</div>
        <div class="sec"><h3><em>4</em>Factions</h3>${LL?`<label class="small"><input type="checkbox" data-w="factions" ${w.factions?"checked":""}> Use the layer's factions</label>`:""}<div class="grid2" style="grid-template-columns:1fr">${teamSel(1)}${teamSel(2)}</div><p class="small muted">Team 1: players. Team 2: ${ctl2}.</p></div>
        <div class="sec"><h3><em>5</em>Forces</h3>${w.mode==="ai"?`<div class="seg">${[...Object.entries(DIFF),...(w.diff==="custom"?[["custom",["Custom",""]]]:[])].map(([k,[n,t]])=>`<label title="${esc(t)}"><input type="radio" name="wDiff" value="${k}" ${w.diff===k?"checked":""}> ${esc(n)}</label>`).join("")}</div>
          <p class="small muted">${esc(DIFF[w.diff]?.[1]||"You set the AI's forces by hand.")} You: ${w.sq1} ${esc(TIERS[w.tier1]?.name||"")} squad${w.sq1===1?"":"s"}${w.enlist&&w.me===1?" and your soldier":""}. AI: ${w.sq2} ${esc(TIERS[w.tier2]?.name||"")} squad${w.sq2===1?"":"s"}.</p>`:""}<div class="grid2">
          <label class="f">Team 1 NPC squads (players command them)<input type="number" data-w="sq1" min="0" max="5" value="${w.sq1}"></label><label class="f">Tier<select data-w="tier1">${opts(Object.entries(TIERS).map(([k,t])=>[k,t.name]),w.tier1)}</select></label>
          <label class="f">Team 2 NPC squads (${ctl2})<input type="number" data-w="sq2" min="0" max="5" value="${w.sq2}"></label><label class="f">Tier<select data-w="tier2">${opts(Object.entries(TIERS).map(([k,t])=>[k,t.name]),w.tier2)}</select></label></div>
          <div class="grid2"><label class="f">You play<select data-w="me">${opts([[1,"Team 1"],...(w.mode==="ai"?[]:[[2,"Team 2"]]),[0,"Neither (GM only)"]],w.me)}</select></label><label class="f">Board<select data-w="clear">${opts([["all","Clear everything"],["keep","Keep player soldiers (sent to main)"],["none","Keep every unit"]],w.clear)}</select></label></div>
          <div class="row"><label class="small"><input type="checkbox" data-w="enlist" ${w.enlist?"checked":""}> Enlist my soldier after setup</label><label class="small"><input type="checkbox" data-w="clearLog" ${w.clearLog?"checked":""}> Clear the log</label></div></div>
        <div class="sec"><h3><em>6</em>Options</h3><div class="row"><label class="small"><input type="checkbox" data-w="fog" ${w.fog?"checked":""}> Fog of war</label><label class="small"><input type="checkbox" data-w="npcRespawn" ${w.npcRespawn?"checked":""}> NPCs respawn</label><label class="small"><input type="checkbox" data-w="freeMove" ${w.freeMove?"checked":""}> Free movement (no turn order)</label>${w.mode!=="pvp"?`<label class="small" title="Orders and Cleanup run on their own when no one has anything to do in them"><input type="checkbox" data-w="autoPhase" ${w.autoPhase?"checked":""}> Auto-advance empty phases</label>`:""}${LL?.chain||LL?.lanes||LL?.phases||LL?.hexes?`<label class="small" title="Lanes are kilometres long at 60 m per move. Each side holds the flags up to the middle one (Invasion: the first flag; Destruction: the first caches; Territory Control: its border hex nearest the open hexes), with a FOB and HAB, and forms up near it."><input type="checkbox" data-w="front" ${w.front?"checked":""}> Start at the front line</label>`:""}</div>
          <div class="grid2"><label class="f">Turn timer<select data-w="turnSeconds">${opts([[0,"Off"],[60,"1 minute"],[90,"90 seconds"],[120,"2 minutes"],[180,"3 minutes"],[300,"5 minutes"]],w.turnSeconds)}</select></label><label class="f">Vehicle ticket cost<select data-w="ticketScale">${opts([["layer","Squad's real costs"],["sheet","Sheet's tabletop costs"]],w.ticketScale)}</select></label>
          <label class="f" title="Layer tickets are sized for 50 a side. Table scale shrinks them to the larger side's soldiers.">Starting tickets<select data-w="tickets">${opts([["table","Table scale (fits the squads)"],["layer","The layer's tickets"]],w.tickets)}</select></label></div>
          <label class="f">Briefing (optional)<textarea data-w="briefing" maxlength="2000" placeholder="What's the mission? Everyone sees this in the lobby.">${esc(w.briefing)}</textarea></label></div>
        <div class="err" id="wErr"></div>
        <div class="row"><button class="btn pri" id="wGo" ${this.busy?"disabled":""}>${this.busy?"Setting up…":"Start the game"}</button><button class="btn" data-act="close">Cancel</button></div></div>`,false);
      const upd=(k,v,redraw)=>{ w[k]=v; if(redraw) this.drawWiz(); };
      b.querySelectorAll("[name=wMode]").forEach(r=>r.onchange=()=>{ w.mode=r.value; w.sq1=w.mode==="ai"?1:0; w.sq2=w.mode==="pvp"?0:1; w.tier2=w.tier1; if(w.mode==="ai"&&!DIFF[w.diff]) w.diff="normal"; this.wizForces(); this.drawWiz(); });
      b.querySelectorAll("[name=wDiff]").forEach(r=>r.onchange=()=>{ w.diff=r.value; this.wizForces(); this.drawWiz(); });
      b.querySelectorAll("[name=wType]").forEach(r=>r.onchange=()=>upd("type",r.value,true));
      b.querySelectorAll("[data-w]").forEach(el=>el.onchange=()=>{ const k=el.dataset.w; let v=el.type==="checkbox"?el.checked:el.type==="number"?clamp(Math.round(+el.value||0),+el.min||0,+el.max||99):el.value;
        if(["turnSeconds","me"].includes(k)) v=+v;
        if(k==="map"){ w.layer=""; w.lane=""; } if(k==="layer") w.lane="";
        if(k==="f1"||k==="f2"){ const n=k[1]; const us=Object.entries(S.unitsData||{}).filter(([,u])=>u.f===v); w["u"+n]=(us.find(([,u])=>u.t==="Air Assault")||us[0]||[w["u"+n]])[0]; }
        if(w.mode==="ai"&&(k==="sq2"||k==="tier2")) w.diff="custom";
        w[k]=v; if(w.mode==="ai"&&(k==="sq1"||k==="tier1")) this.wizForces();
        if(["map","layer","factions","f1","f2"].includes(k)||w.mode==="ai"&&["sq1","tier1","sq2","tier2","enlist","me"].includes(k)) this.drawWiz(); });
      b.querySelector("[data-w=briefing]").oninput=e=>w.briefing=e.target.value;
      b.querySelector("#wGo").onclick=()=>this.startGame(w);
    },
    async startGame(w){ if(this.busy) return; this.busy=true; const err=this.$("#wErr"), go=this.$("#wGo"); if(go){ go.disabled=true; go.textContent="Setting up…"; }
      const fail=msg=>{ this.busy=false; if(err) err.textContent=msg; if(go){ go.disabled=false; go.textContent="Start the game"; } this.toast(msg,"fail"); };
      try{
        const L=await this.layerData(w.map), LL=w.type==="free"?null:L.find(l=>l.id===w.layer);
        if(w.type!=="free"&&!LL) return fail("That layer couldn't load. Pick another or try again.");
        if(w.clear!=="none") await this.clearUnits(w.clear==="keep");
        if(w.clearLog) await this.quiet("gm.clearLog",null,{});
        const mission=MISSION_FOR[w.type]||"Skirmish";
        let r=await this.quiet("gm.game",null,{patch:{map:w.map,mode:w.mode,mission,briefing:w.briefing.trim(),fog:w.fog,freeMove:w.freeMove,npcRespawn:w.npcRespawn,turnSeconds:w.turnSeconds,ticketScale:w.ticketScale,autoPhase:w.autoPhase}});
        if(!r.ok) return fail(r.msg||"The host refused the game settings.");
        if(!(LL&&w.factions)) for(const n of [1,2]) await this.quiet("gm.team",null,{team:n,patch:{f:w["f"+n],u:w["u"+n]}});
        await call(()=>DATA.ensureMap(w.map),null)?.catch(()=>{});
        if(LL){ // the host loads the new map's layers when gm.game lands; give it a few seconds
          for(let i=0;i<5;i++){ r=await this.quiet("gm.layer",null,{layer:LL.id,lane:w.lane||undefined,factions:!!w.factions}); if(r.ok||!/isn't loaded yet/.test(r.msg||"")) break; await sleep(1500); }
          if(!r.ok) return fail(r.msg||"The layer couldn't start."); }
        else { await this.quiet("gm.layer",null,{layer:null}); await this.quiet("gm.turn",null,{round:1,phase:0}); }
        const mm=curMapMeta(w.map), mains=LL?Object.values(LL.mains||{}):[];
        const at=n=>{ const mn=mains.find(x=>x.team===n); return mn?{x:mn.x,y:mn.y}:{x:mm.w*(n===1?.3:.7),y:mm.h*.5}; };
        for(const n of [1,2]){ const c=at(n); for(let i=0;i<w["sq"+n];i++){ const a=i*2.1; await this.quiet("gm.spawn",null,{what:"squad",team:n,tier:w["tier"+n],x:Math.round(c.x+Math.cos(a)*45*Math.min(i,1)),y:Math.round(c.y+Math.sin(a)*45*Math.min(i,1))}); } }
        const front=!!(LL&&w.front&&(LL.chain||LL.lanes||LL.phases||LL.hexes));
        if(w.clear==="keep") for(const u of [...S.units.values()].filter(x=>x.kind==="pc")) await this.quiet("gm.restore",u,{}); // first, so the dead and those left on the last map come along
        if(front) await this.quiet("gm.front",null,{}); else if(w.clear==="keep") await this.quiet("gm.toMain",null,{});
        if(w.tickets==="table") await this.quiet("gm.tickets",null,{scale:"table"}); // Free play too: tickets are its only win condition
        if(w.me&&this.team()!==w.me) await this.quiet("join",null,{team:w.me});
        if(w.me===0&&S.roster?.[S.me.id]) await this.quiet("gm.roster",null,{uid:S.me.id,team:0});
        this.busy=false; this.close(); this.sel=null; call(()=>MAP.select(null)); this.tab="sheet"; this.render();
        this.toast(`New game on ${mm.name}${LL?`: ${LL.n}`:""}.`,"win");
        const mine=[...S.units.values()].filter(u=>u.team===(w.me||1)&&u.map===w.map&&!u.in); if(mine.length) call(()=>MAP.flyTo(mine.find(u=>u.role==="sl")?.id||mine[0].id)); // the old view may hold none of the new forces
        if(w.enlist&&w.me&&!this.pc()) setTimeout(()=>this.openEnlist(),400);
      }catch(e){ console.error(e); fail(e?.message||String(e)); }
    },
    async clearUnits(keepPCs){ if(!S.units.size) return {ok:true,msg:""}; return this.quiet("gm.clearBoard",null,{keepPCs:!!keepPCs}); },

    /* ---------- events ---------- */
    onChange(e){ const el=e.target, d=el.dataset, u=this.cur()||this.pc();
      if(d.g){ let v=el.type==="checkbox"?el.checked:el.type==="number"?clamp(Math.round(+el.value||0),+el.min||0,+el.max||9999):el.value;
        this.order("gm.game",null,{patch:{[d.g]:v}}); return; }
      if(el.name==="gmMode"){ this.order("gm.game",null,{patch:{mode:el.value}}); return; }
      if(d.tf){ this.order("gm.team",null,{team:+d.tf,patch:{f:el.value}}); return; }
      if(d.tu){ this.order("gm.team",null,{team:+d.tu,patch:{u:el.value}}); return; }
      if(d.tc){ this.order("gm.team",null,{team:+d.tc,patch:{ctl:el.value}}); return; }
      if(d.roster){ this.order("gm.roster",null,{uid:d.roster,team:+el.value}); return; }
      if(d.gmp&&u){ let v=el.value; if(["team","cargo","supply"].includes(d.gmp)) v=Math.max(0,+v||0); this.order("gm.patch",u,{patch:{[d.gmp]:v}}); return; }
      if(el.id==="gmPV"){ this.playerView=el.checked; call(()=>MAP.sync()); this.render(); return; }
      if(el.id==="gmLType"){ this.gmType=el.value; el.blur(); const ls=this.$("#gmLayer"); if(ls) ls.value=""; this.panel(); return; }
      if(el.id==="gmLayer"){ el.blur(); this.panel(); return; }
    },
    pickFrom(u){ return u?.in?vehOf(u)||u:u; },
    async pickUnit(prompt,filter,from,range){ if(this.phone()) this.setOpen(false); const r=await call(()=>MAP.pick({kind:"unit",prompt,filter:o=>call(()=>filter(o),false),from,range}),null); return r?.unit||null; },
    async pickPoint(prompt,from,range){ if(this.phone()) this.setOpen(false); const r=await call(()=>MAP.pick({kind:"point",prompt,from,range}),null); return r?.point?{x:Math.round(r.point.x),y:Math.round(r.point.y)}:null; },
    async paramsFor(a,u){ const p={...(a.params||{})}, from=this.pickFrom(u), filter=a.filter||(o=>o.id!==u.id), V=VEH[u.vtype];
      if(a.target==="unit"){ const what=a.type==="repair"?"a vehicle":a.filter?"a target":"a unit";
        const tg=await this.pickUnit(`${label(u)}: ${a.label||a.type}. Pick ${what}.`,filter,from,a.range||0); if(!tg) return null; p[a.type==="repair"?"vehicle":"target"]=tg.id;
        if(a.pick2){ const w2=V?.w?.[p.weapon2]; const t2=await this.pickUnit(`Second target for the ${w2?.n||"second weapon"}.`,filter,from,(w2?.rng||0)*ZONE*2); if(t2) p.target2=t2.id; else delete p.weapon2; }
        return p; }
      if(a.target==="point"){ const tip=a.type==="move"?` (${Math.round(call(()=>moveBudgetLeft(u),0))} m left)`:a.range?` (within ${Math.round(a.range)} m)`:"";
        const pt=await this.pickPoint(`${label(u)}: ${a.label||a.type}. Pick a point${tip}.`,from,a.range||0); return pt?{...p,...pt}:null; }
      if(a.target==="seat"){ const v=p.vehicle?S.units.get(p.vehicle):vehOf(u); if(!v) return null; const seat=await this.seatModal(u,v); return seat?{...p,seat}:null; }
      if(a.type==="check"){ const sel=id=>this.$("#"+id); return {...p,stat:sel("ckStat")?.value||"AWR",dc:+(sel("ckDc")?.value||14),adv:!!sel("ckAdv")?.checked,dis:!!sel("ckDis")?.checked}; }
      return p; },

    acts:{
      close(){ this.close(); }, howto(){ this.howTo(); }, lobby(){ this.lobby(); }, newGame(){ this.newGame(); },
      tab(b){ this.tab=b.dataset.v; if(b.dataset.sub==="lobby") this.sel=null; this.close(); this.render(); },
      deselect(){ this.select(null); }, showLobby(){ this.sel=null; call(()=>MAP.select(null)); this.tab="sheet"; this.render(); }, fly(b){ call(()=>MAP.flyTo(b.dataset.v)); if(this.phone()&&this.open) this.setDrawer("peek"); },
      pick(b){ this.select(b.dataset.v); call(()=>MAP.flyTo(b.dataset.v)); },
      mine(){ const p=this.pc(); if(!p) return; const mv=this.phone()&&call(()=>MAP.canMove(p),false); this.close(); this.select(p.id); call(()=>MAP.flyTo(p.id)); if(mv) this.toast(`${label(p)} selected: tap the map to move.`); },
      enlist(){ this.close(); if(!this.team()&&!S.me.isDM){ const open=[1,2].filter(n=>this.T(n).ctl==="players"); if(open.length===1){ this.order("join",null,{team:open[0]}).then(r=>{ if(r.ok) this.openEnlist(); }); return; } }
        this.openEnlist(); },
      editpc(){ const u=this.cur()||this.pc(); if(u) this.openEnlist(u); },
      async join(b){ const n=+b.dataset.v; b.disabled=true; const r=await this.order("join",null,{team:n}); if(r.ok){ if(!this.$("#modal").hidden&&this.$("#modalBox .joins")) this.lobby(); } },
      advance(b){ b.disabled=true; return this.order("phase",null,{from:roundPhase()}); },
      auto(b){ b.disabled=true; b.textContent="NPCs moving…"; return this.order("auto",null,{}); },
      cover(b){ const u=this.cur()||this.pc(); if(!u) return; if(this.ctl(u)) return this.order("cover",u,{level:b.dataset.v}); return this.order("gm.patch",u,{patch:{cover:b.dataset.v}}); },
      async do(b){ const u=this.cur()||this.pc(); if(!u) return; const type=b.dataset.type, ps=b.dataset.p||"{}"; const list=call(()=>ORD.actionsFor(u,this.ctx())||[],[]);
        const a=list.find(x=>x.type===type&&JSON.stringify(x.params||{})===ps)||list.find(x=>x.type===type);
        if(!a){ this.toast("That order isn't available now.","fail"); return; } if(a.why){ this.toast(a.why,"fail"); return; }
        const was=this.drawer; const p=await this.paramsFor(a,u); if(was!=="closed"&&this.phone()) this.setDrawer(was); if(!p) return; await this.order(type,u,p); },
      die(b){ const v=b.dataset.v, $=s=>this.$(s); const n=clamp(Math.round(+$("#dN")?.value||1),1,20), md=clamp(Math.round(+$("#dMod")?.value||0),-99,99), lbl=($("#dLbl")?.value||"").trim().slice(0,80);
        const expr=v==="2d20"?"2d20":`${n}d${v}${md?sgn(md):""}`; const u=this.cur(); return this.order("roll",u&&this.ctl(u)?u:null,{expr,label:lbl||undefined}); },
      deploy(b){ const n=+b.dataset.n; return this.order("deploy",null,{team:n,name:b.dataset.v}); },
      gmHp(b){ const u=this.cur(); if(!u) return; const hp=clamp((u.hp??0)+ +b.dataset.v,0,u.maxHp||99); const p={hp}; if(isSoldier(u)&&hp>0&&u.status==="downed") p.status="active"; if(u.kind==="vehicle"&&hp>0&&u.status==="dead") p.status="active"; return this.order("gm.patch",u,{patch:p}); },
      gmSupp(b){ const u=this.cur(); if(u) return this.order("gm.patch",u,{patch:{supp:Math.max(0,(u.supp||0)+ +b.dataset.v)}}); },
      gmRename(){ const u=this.cur(); const v=(this.$("#gmName")?.value||"").trim().slice(0,32); if(u&&v){ this.$("#gmName").blur(); return this.order("gm.patch",u,{patch:{name:v}}); } },
      async gmPlace(){ const u=this.cur(); if(!u) return; const pt=await this.pickPoint(`Place ${label(u)}: pick a point.`,u,0); if(pt) return this.order("gm.place",u,pt); },
      gmRestore(){ const u=this.cur(); if(u) return this.order("gm.restore",u,{}); },
      gmSecret(){ const u=this.cur(); if(u) return this.order("gm.patch",u,{patch:{secret:!u.secret}}); },
      async gmRemove(b){ const u=this.cur(); if(!u) return; if(!b.dataset.armed){ b.dataset.armed=1; b.textContent="Click again to remove"; return; } const r=await this.order("gm.remove",u,{}); if(r.ok) this.select(null); },
      gmRes(b){ return this.order("gm.res",null,{team:+b.dataset.n,res:b.dataset.k,delta:+b.dataset.v}); },
      async gmSquad(b){ const n=+b.dataset.n, tier=this.$("#gmTier"+n)?.value||"vet"; let at=call(()=>mainOf(n),null);
        if(b.dataset.pick||!at){ at=await this.pickPoint(`Team ${n} squad: pick where it spawns.`,null,0); if(!at) return; }
        return this.order("gm.spawn",null,{what:"squad",team:n,tier,x:Math.round(at.x),y:Math.round(at.y)}); },
      async gmSpawn(b){ const $=s=>this.$(s); const what=$("#spWhat").value, team=+$("#spTeam").value; let at=call(()=>MAP.center(),null);
        if(b.dataset.pick||!at){ at=await this.pickPoint("Spawn: pick a point on the map.",null,0); if(!at) return; }
        const p={what,team,x:Math.round(at.x),y:Math.round(at.y),secret:!!$("#spSecret")?.checked};
        if(what==="npc"){ p.role=$("#spRole").value; p.tier=$("#spTier").value; p.count=clamp(+$("#spN").value||1,1,12); }
        if(what==="squad") p.tier=$("#spTier").value; if(what==="vehicle") p.vtype=$("#spV").value; if(what==="marker"){ p.mtype=$("#spM").value; p.count=clamp(+$("#spN").value||1,1,12); }
        const nm=($("#spName")?.value||"").trim(); if(nm) p.name=nm.slice(0,32);
        return this.order("gm.spawn",null,p); },
      gmTurn(){ const r=clamp(Math.round(+this.$("#gmRound")?.value||1),1,999), ph=clamp(+this.$("#gmPhase")?.value||0,0,5); return this.order("gm.turn",null,{round:r,phase:ph}); },
      gmUndo(){ const top=this.undoTop(); return top?this.order("gm.undo",null,{id:top.id}):null; },
      cancelPick(){ call(()=>MAP.cancel()); },
      gmSimple(b){ return this.order(b.dataset.v,null,{}); },
      async gmConfirm(b){ if(!b.dataset.armed){ b.dataset.armed=1; b.textContent="Click again to confirm"; return; } b.disabled=true; await this.order(b.dataset.v,null,{}); },
      async clearBoard(b){ if(!b.dataset.armed){ b.dataset.armed=1; b.textContent="Click again: remove every unit"; return; } b.disabled=true; this.toast("Clearing the board…"); await this.clearUnits(false); this.select(null); this.toast("Board cleared."); },
      switchMap(b){ const id=this.$("#gmMap")?.value; if(!id||id===S.game.map){ this.toast("That's already the current map."); return; }
        if(!b.dataset.armed){ b.dataset.armed=1; b.textContent=`Click again: go to ${curMapMeta(id).name}`; return; } b.disabled=true;
        return this.order("gm.game",null,{patch:{map:id}}).then(r=>{ if(r.ok) this.toast(`The table moves to ${curMapMeta(id).name}. Units on the old map stay there; use New game to deploy fresh forces.`); }); },
      applyLayer(){ const id=this.$("#gmLayer")?.value; if(!id) return; const lane=this.$("#gmLane")?.value||undefined; return this.order("gm.layer",null,{layer:id,lane,factions:!!this.$("#gmLFac")?.checked}); },
      freePlay(){ return this.order("gm.layer",null,{layer:null}); },
      saveBrief(){ const b=this.$("#gmBrief"); const v=(b?.value||"").slice(0,2000), mi=this.$("#gmMission")?.value; b?.blur(); return this.order("gm.game",null,{patch:{briefing:v,mission:mi}}).then(r=>{ if(r.ok) this.toast("Mission saved."); }); },
      sampleMission(){ return this.order("gm.game",null,{patch:{mission:"Invasion",briefing:"HOLD THE RIDGE\nObjective: capture and hold the hilltop for 6 rounds.\nEnemy: two waves of rank-and-file plus one veteran squad; an APC arrives on round 4.\nTwist: radio interference from round 3. The Squad Leader needs a COM check each turn to coordinate."}}); },
      saveEvents(){ const evs=[...document.querySelectorAll("[data-ev]")].map(i=>i.value.trim().slice(0,80)||"—"); document.activeElement?.blur(); return this.order("gm.game",null,{patch:{events:evs}}).then(r=>{ if(r.ok) this.toast("Event table saved."); }); },
      async narrate(b){ b.disabled=true; b.textContent="Narrating…"; // built only from what every player may read: the post goes to both sides
        const recent=HOST._teamView(0).log.slice(0,8).reverse().map(r=>`${r.text}${r.detail?` (${r.detail})`:""}`).join("\n")||"No action yet.";
        const prompt=`You are the Game Master of a gritty tabletop RPG based on the video game Squad. Map: ${curMapMeta(S.game.map).name}. ${teamTag(1)} vs ${teamTag(2)}. Round ${S.turn.round}.\nRecent events, oldest first:\n${recent}\n\nWrite a vivid 3-5 sentence recap as tense radio chatter and battlefield narration. Use only the names and outcomes above; don't invent new casualties. Plain text, no markdown.`;
        try{ this.narration=String(await NET.narrate(prompt)||"").trim().slice(0,1500); }catch(e){ this.toast(e?.code==="not_granted"?"The narrator isn't allowed on this page.":"The narrator couldn't answer. Try again shortly.","fail"); }
        this.panel(); },
      async postNarration(){ const r=await this.order("gm.narrate",null,{text:this.narration}); if(r.ok){ this.narration=""; this.panel(); } },
      dropNarration(){ this.narration=""; this.panel(); },
      async newSolo(b){ if(!S.local) return; if(!b.dataset.armed){ b.dataset.armed=1; b.textContent="Click again: wipe this solo game"; return; } b.disabled=true;
        this.close(); this.sel=null; call(()=>MAP.select(null));
        try{ if(HOST.clearLocal) HOST.clearLocal(); else store.del("sd3:solo"); HOST.seedDemo(); }catch(e){ console.error(e); this.toast("Couldn't set up the solo game: "+(e?.message||e),"fail"); return; }
        call(()=>HOOK.doc("view")); this.pendingPC=true; this.render(); this.toast("New solo game against the AI.","win"); },
    },
  };
  return U;
})();
