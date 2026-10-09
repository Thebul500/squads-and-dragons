/* ============================== FOG OF WAR ==============================
 * GM Toolkit: "share only what the squad's Recon and radios would reveal." A team sees an enemy when one of its
 * units has line of sight within spotting range, when the enemy fired this round nearby (loud weapons further),
 * or when recon (UAV, Eyes in the Sky) covers it. Spot ranges are table additions.
 */
const SPOT_BASE = 150, SPOT_AWR = 25, SPOT_CACHE = 60;   // add: spotting range m, plus this per Awareness bonus; a hidden cache is seen from at most SPOT_CACHE
function spotRange(viewer,target){
  let r=SPOT_BASE+SPOT_AWR*(isSoldier(viewer)?statBonus(viewer,"AWR"):1);
  if(viewer.kind==="vehicle"){ const V=VEH[viewer.vtype]; if(V.air) r=400; else if(V.armored) r*=V.thermal?1.2:.8; }
  if(target.kind==="vehicle") r*=VEH[target.vtype].air?3:2;
  else if(target.kind==="cache") r=Math.min(r,SPOT_CACHE);
  else if(isSoldier(target)){ if(target.cover==="hard") r*=.6; else if(target.cover==="light") r*=.8; if(target.status==="downed") r*=.5; }
  return r;
}
function viewersOf(team){ return [...S.units.values()].filter(u=>u.team===team&&u.map===S.game.map&&((isSoldier(u)&&alive(u)&&!u.in)||(u.kind==="vehicle"&&alive(u)&&((u.seats&&Object.values(u.seats).some(Boolean))||(u.pax||[]).length||u.autoCrew)))); }
// Shots stay visible through the other team's next turn: fire in phase 4 would otherwise vanish at Cleanup before that team moves (initiative alternates).
const recentFire = r => r>0&&(r===S.turn.round||(r===S.turn.round-1&&S.turn.phase<=4));
/** Set of enemy unit ids that `team` can see right now. */
function spottedBy(team){
  const seen=new Set(); const viewers=viewersOf(team); const recon=(S.teams[team]?.recon||[]).filter(r=>r.until>=S.turn.round);
  for(const e of S.units.values()){
    if(e.team===team||!e.team||e.map!==S.game.map||e.in||e.status==="dead"&&e.kind!=="vehicle") continue;
    if(e.kind==="marker"){ if(e.mtype==="mine"){ if((e.spotted||{})[team]) seen.add(e.id); continue; } }
    if(e.kind==="cache"&&(e.spotted||{})[team]){ seen.add(e.id); continue; }
    if(recentFire(e.firedRound)&&viewers.some(v=>dist(v,e)<=(recentFire(e.loudRound)?800:300))){ seen.add(e.id); continue; }
    if(recon.some(r=>dist(r,e)<=r.r)){ seen.add(e.id); continue; }
    for(const v of viewers){ const d=dist(v,e); if(d>spotRange(v,e)) continue; if(lineOfSight(v,e,{ignoreSmoke:VEH[v.vtype]?.thermal}).clear){ seen.add(e.id); break; } }
  }
  return seen;
}
/** The units a member of `team` may see. Admins (the GM) see everything, including units hidden with `secret`. */
function visibleUnits(team,{admin=false}={}){
  if(admin) return [...S.units.values()];
  const fog=S.game.fog; const seen=fog&&team?spottedBy(team):null;
  return [...S.units.values()].filter(u=>{ if(u.secret) return false;
    if(!fog) return u.kind!=="marker"||u.mtype!=="mine"||u.team===team||(u.spotted||{})[team];
    if(!team) return !u.team||u.kind==="marker"&&u.mtype==="smoke";
    if(u.team===team||!u.team) return true; return seen.has(u.id)||(u.in&&seen.has(u.in)&&!!VEH[vehOf(u)?.vtype]?.open); }); // no one sees into a closed hull
}
