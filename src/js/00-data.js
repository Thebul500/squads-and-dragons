"use strict";
/* ============================== DATA ==============================
 * Sources: the FIREFIGHT ("squad calc TTRPG") rule sheet, Squad Wiki mechanics, and squadcalc.app layer data.
 * `add: true` marks a table addition: a number the sheet doesn't give that the board needs to resolve play.
 */
// [id, name, width m, height m, FOB exclusion radius m]
const MAPS = [["albasrah","Al Basrah",4000,4000,400],["anvil","Anvil",3060,3060,400],["blackcoast","Black Coast",4598,4599,400],["chora","Chora",4064,4064,300],["fallujah","Fallujah",3005,3005,400],["foolsroad","Fool's Road",1774,1774,300],["goosebay","Goose Bay",4031,4031,400],["gorodok","Gorodok",4064,4064,400],["harju","Harju",4032,4032,400],["jensen","Jensen's Range",4008,4008,400],["kamdesh","Kamdesh",4032,4032,400],["kohat","Kohat",4617,4617,400],["kokan","Kokan",2496,2496,300],["lashkar","Lashkar",4334,4334,400],["logar","Logar",1761,1761,300],["manicouagan","Manicouagan",4031,4031,400],["mestia","Mestia",2400,2400,400],["mutaha","Mutaha",2755,2755,400],["narva","Narva",2800,2800,400],["pacific","Pacific Proving Grounds",4032,4032,400],["sanxian","Sanxian Islands",4600,4600,400],["skorpo","Skorpo",6849,6869,400],["sumari","Sumari",1300,1300,300],["tallil","Tallil Outskirts",4680,4680,400],["yehorivka","Yehorivka",6350,6350,400]].map(([id,name,w,h,excl])=>({id,name,w,h,excl}));

const STATS = [["MRK","Marksmanship","Shooting, throwing grenades"],["MOB","Mobility","Sprinting, climbing, vehicle driving"],["AWR","Awareness","Spotting, recon, noticing ambushes"],["COM","Comms","Radio discipline, leadership, call-outs"],["GRT","Grit","Resisting suppression, endurance, stabilizing under fire"],["CRF","Craft","Medicine, engineering, repairs, demolition"]];
const ARRAY = [14,13,12,10,9,8];
const DCS = [[10,"Routine","Spot an obvious sentry"],[14,"Contested","Hit a target at medium range"],[17,"Hard","Repair a vehicle under fire"],[20,"Near-impossible","Stabilize a downed ally while suppressed"]];
const ZONE = 10;                 // 1 zone is about 10 m
const MOVE_ZONES = 6;            // everyone moves up to 6 zones
const EARSHOT = 30;              // Command Aura reach, m (add)
const GRID = 300;                // Squad map grid square, m
const INF_ARMOR = 1;             // infantry body armor (Squad Roster)

// Weapons & Gear tab. rng in zones. cls = Squad Wiki suppression archetype.
const WEAPONS = {
  rifle:    {n:"Service Rifle", type:"Small arms", dmg:"1d8", rng:20, loads:6, cls:"rifle", rule:"Standard infantry weapon"},
  sidearm:  {n:"Sidearm", type:"Small arms", dmg:"1d6", rng:8, loads:3, cls:"rifle", cq:true, rule:"Backup weapon; no penalty in close quarters"},
  autorifle:{n:"Automatic Rifle", type:"Small arms", dmg:"1d10", rng:20, loads:5, cls:"lmg", rule:"Suppressive Fire: pick a zone, every enemy there gains 1 Suppression (2 on a failed DC 12 GRT save). No to-hit roll"},
  gpmg:     {n:"Belt-fed MG", type:"Small arms", dmg:"1d10", rng:30, loads:4, cls:"gpmg", add:true, rule:"Bound Fire: two attacks if set up on the bipod"},
  dmr:      {n:"Scoped Rifle", type:"Small arms", dmg:"1d10", rng:40, loads:6, cls:"lmg", add:true, rule:"Called Shot: ignores cover penalties beyond 5 zones"},
  frag:     {n:"Frag Grenade", type:"Thrown", dmg:"2d6", rng:8, loads:2, area:15, cls:"explosive", thrown:true, rule:"Hits target zone and all adjacent zones. A miss scatters 1 zone (friendly fire possible)"},
  smoke:    {n:"Smoke Grenade", type:"Thrown", dmg:null, rng:8, loads:2, smoke:15, thrown:true, rule:"Blocks line of sight in target zone for 3 rounds"},
  glhe:     {n:"Grenade Launcher (HE)", type:"Indirect", dmg:"2d6", rng:15, loads:4, area:10, indirect:true, cls:"explosive", launcher:true, rule:"Radius 1 zone. Arcing shot ignores the attacker's hard-cover disadvantage"},
  glsmoke:  {n:"Grenade Launcher (Smoke)", type:"Indirect", dmg:null, rng:15, loads:2, smoke:15, rule:"As Smoke Grenade but at launcher range"},
  lat:      {n:"LAT Launcher", type:"Anti-armor", dmg:"2d8", rng:15, loads:2, ap:2, loud:true, cls:"explosive", launcher:true, rule:"Armor Breaker: ignores 2 Armor. Loud: reveals firer's position"},
  hat:      {n:"HAT Launcher", type:"Anti-armor", dmg:"4d10", rng:25, loads:3, ap:2, loud:true, backblast:true, reload:true, cls:"explosive", launcher:true, rule:"Armor Breaker: ignores 2 Armor. Backblast: 2d6 to anyone in the zone behind the firer. Reload takes an action. Loud"},
  atmine:   {n:"Anti-Tank Mine", type:"Emplaced", dmg:"4d10", rng:1, loads:2, ignoreArmor:true, rule:"Combat Engineer places. Ignores Armor. Infantry spot it with DC 14 AWR"},
  c4:       {n:"C4 Charge", type:"Emplaced", dmg:"3d10", rng:1, loads:2, ignoreArmor:true, add:true, rule:"Combat Engineer plants on an adjacent vehicle, cache or emplacement. Ignores Armor"},
  bandage:  {n:"Bandage", type:"Medical", heal:"1d4", loads:2, rule:"Heals 1d4 and stops a Bleed-Out clock. Medic: automatic. Others: DC 15 CRF"},
  medkit:   {n:"Medkit", type:"Medical", heal:"2d6", loads:3, rule:"Medic only. Once per target per scene"},
};
// Suppression archetypes from the Squad Wiki, scaled to points (sheet: suppressed when Suppression > Grit modifier).
const SUPP = {
  rifle:{n:"Rifle / pistol",pts:1,cap:3,r:0,src:"9% per round within 6 m, max 115%"},
  lmg:{n:"LMG / DMR",pts:2,cap:4,r:10,src:"15% per round within 10 m, max 125%"},
  gpmg:{n:"GPMG / battle rifle",pts:3,cap:5,r:10,src:"20% per round within 10 m, max 135%"},
  hmg:{n:"Heavy MG",pts:5,cap:8,r:10,src:"50% per round within 10 m, max 200%"},
  explosive:{n:"Explosive",pts:3,cap:8,r:25,all:true,src:"up to 25 m, suppresses both teams"},
};
const KIT = {cs:"Command and Support",dc:"Direct Combat",fs:"Fire Support",sp:"Specialist"};
// Roles tab + Squad Roster tab (loadouts, role bonus). rb = role bonus (+1) and what it applies to.
const ROLES = {
  sl:   {name:"Squad Leader",abbr:"SL",kit:"cs",core:"Command Aura: allies within earshot get +1 to rolls once per round",gear:"Radio, Rally Point (1/mission), Smoke x2",weak:"Lightly armed, high-priority target",primary:"rifle",items:{rifle:6,smoke:2,bandage:2},rb:{stat:"COM",scope:"all",label:"COM (leading, call-outs)"}},
  medic:{name:"Medic",abbr:"MED",kit:"cs",core:"Revive: bring a downed ally back to 1 HP (full action)",gear:"Bandages x5, Medkit x3, Smoke x2",weak:"Revive takes a full action",primary:"rifle",items:{rifle:6,bandage:5,medkit:3,smoke:2},rb:{stat:"CRF",scope:"medical",label:"CRF (medical)"}},
  lat:  {name:"Light Anti-Tank",abbr:"LAT",kit:"fs",core:"Armor Breaker: light rocket ignores 2 armor",gear:"Light launcher (2 rockets), rifle, Frag x1",weak:"Weak vs. heavy armor, loud signature",primary:"rifle",special:"lat",items:{rifle:6,lat:2,frag:1,bandage:2},rb:{stat:"MRK",scope:"launcher",label:"MRK (launcher)"}},
  hat:  {name:"Heavy Anti-Tank",abbr:"HAT",kit:"sp",core:"Armor Breaker: heavy launcher ignores 2 armor",gear:"Heavy launcher (3 rounds), sidearm, Smoke x1",weak:"Backblast, slow reload, weak personal weapon",primary:"sidearm",special:"hat",items:{sidearm:3,hat:3,smoke:1,bandage:2},rb:{stat:"MRK",scope:"launcher",label:"MRK (launcher)"}},
  rifle:{name:"Rifleman",abbr:"RIF",kit:"dc",core:"Versatile: reroll one failed check per scene",gear:"Ammo bag, Frag x2",weak:"No specialty",primary:"rifle",items:{rifle:6,frag:2,bandage:2,ammobag:1},rb:null},
  gren: {name:"Grenadier",abbr:"GL",kit:"fs",core:"Indirect Fire: arcing attack over cover",gear:"Grenade launcher (4 HE + 2 smoke), Frag x1",weak:"Short on ammo",primary:"rifle",special:"glhe",items:{rifle:6,glhe:4,glsmoke:2,frag:1,bandage:2},rb:{stat:"MRK",scope:"launcher",label:"MRK (launcher)"}},
  ar:   {name:"Automatic Rifleman",abbr:"AR",kit:"dc",core:"Suppressive Fire: area-denial attack",gear:"Large ammo load, Frag x1",weak:"Slow to reposition",primary:"autorifle",items:{autorifle:5,frag:1,bandage:2},rb:{stat:"GRT",scope:"suppression",label:"GRT (suppression saves)"}},
  mg:   {name:"Machine Gunner",abbr:"MG",kit:"sp",core:"Bound Fire: two attacks if set up",gear:"Bipod, belt-fed MG, Smoke x1",weak:"Setup takes a turn",primary:"gpmg",items:{gpmg:4,smoke:1,bandage:2},rb:null},
  marks:{name:"Marksman",abbr:"MKS",kit:"fs",core:"Called Shot: ignore cover penalties at range",gear:"Scoped rifle, Smoke x1",weak:"Weak at close range",primary:"dmr",items:{dmr:6,smoke:1,bandage:2},rb:null},
  eng:  {name:"Combat Engineer",abbr:"ENG",kit:"sp",core:"Fortify: build defenses, repair vehicles",gear:"AT mines x2, C4 x2, repair kit, Frag x1",weak:"Needs time and supply points",primary:"rifle",items:{rifle:6,atmine:2,c4:2,frag:1,bandage:2},rb:{stat:"CRF",scope:"all",label:"CRF (building, repair)"}},
  crew: {name:"Crewman",abbr:"CRW",kit:"cs",core:"Vehicle Mastery: operate and repair vehicles (2 HP per round)",gear:"Crew kit, carbine",weak:"Exposed outside the vehicle",primary:"rifle",items:{rifle:3,smoke:1,bandage:2},rb:{stat:"CRF",scope:"all",label:"CRF (repair)"}},
  pilot:{name:"Pilot",abbr:"PLT",kit:"cs",core:"Eyes in the Sky: aerial recon and fire support",gear:"Helicopter, sidearm",weak:"Fragile if shot down",primary:"sidearm",items:{sidearm:3,bandage:2},rb:{stat:"AWR",scope:"all",label:"AWR (recon)"}},
};
// Aircav squad: 1 SL, Bravo (anti-tank) and Charlie (support). Defaults follow the sheet's Squad Roster: Alpha.
const FIRETEAMS = {
  SL:{name:"Squad Leader",size:1,roles:["sl"],tmpl:["sl"]},
  B:{name:"Bravo · Anti-Tank",size:4,roles:["lat","hat","rifle","gren","ar","eng"],tmpl:["lat","hat","rifle","gren"]},
  C:{name:"Charlie · Support",size:4,roles:["medic","ar","rifle","mg","marks","gren"],tmpl:["medic","medic","ar","rifle"]},
  X:{name:"Attached crew",size:2,roles:["crew","pilot"],tmpl:[]},
};
const SQUAD_MAX = 9, TEAM_MAX = 50;
const PER_SQUAD = {sl:1,medic:2,mg:1,hat:1,eng:1,marks:1};
const ARCH = {us:["Balanced, strong air","Air support costs 1 less Command Point"],gb:["Disciplined, defensive","+1 to Overwatch"],ru:["Armor-heavy, brute force","Vehicles have +2 HP"],ins:["Improvised, ambush-driven","Start hidden, Advantage on first strike"],mil:["Numbers over quality","Extra tickets, weaker gear"],pla:["Mobile, combined arms","Flexible loadouts"]};
const FACTIONS = {USA:["United States Army","us"],USMC:["United States Marine Corps","us"],WPMC:["Western Private Military Contractors","us"],BAF:["British Armed Forces","gb"],ADF:["Australian Defence Force","gb"],CAF:["Canadian Armed Forces","gb"],TLF:["Turkish Land Forces","gb"],RGF:["Russian Ground Forces","ru"],VDV:["Russian Airborne Forces","ru"],AFU:["Armed Forces of Ukraine","ru"],PLA:["People's Liberation Army","pla"],PLANMC:["PLA Navy Marine Corps","pla"],PLAAGF:["PLA Amphibious Ground Forces","pla"],GFI:["Ground Forces of Iran","pla"],MEI:["Middle Eastern Insurgents","ins"],IMF:["Irregular Militia Forces","mil"],CRF:["Canadian Resistance Forces","mil"]};
const LEGACY_F = {us:"USA",gb:"BAF",ru:"RGF",ins:"MEI",mil:"IMF",pla:"PLA"};
// GM Toolkit: enemy tiers. lvl is the table's NPC bonus on top of the kit's recommended stats.
const TIERS = {rnf:{name:"Rank-and-file",hp:6,lvl:0,beh:"One attack"},vet:{name:"Veteran",hp:10,lvl:1,beh:"Uses cover and flanks"},elite:{name:"Elite / Armor",hp:18,lvl:2,beh:"Special abilities (18+ HP)"}};
// Vehicle Stats tab. spd in zones per round. tickets = the sheet's cost (tabletop scale).
const VEH = {
  truck:{n:"Logistics Truck",cls:"Support",insp:"Generic cargo / logi truck",hp:16,armor:0,def:8,spd:10,crew:1,pax:7,w:[],open:true,cargo:10,explode:"2d6",tickets:2,special:"Carries 10 Supply Points. Engineers build FOBs and emplacements from it. Resupplies allies in its zone as an action",weak:"Explodes when destroyed: 2d6 to its zone and adjacent zones"},
  light:{n:"Light Utility Vehicle",cls:"Light",insp:"Humvee / MRAP / Jackal type",hp:20,armor:1,def:11,spd:9,crew:2,pax:3,w:[{n:"Roof HMG",dmg:"2d6",rng:25,ammo:6,cls:"hmg"}],open:true,evasive:true,tickets:1,special:"Evasive Driving: after moving 6+ zones, attacks against it have Disadvantage until next round",weak:"Thin armor; gunner is exposed"},
  tech: {n:"Technical",cls:"Light (Insurgent / Militia)",insp:"Armed pickup",hp:14,armor:0,def:10,spd:10,crew:2,pax:3,w:[{n:"Mounted HMG",dmg:"2d6",rng:25,ammo:5,cls:"hmg"}],open:true,tickets:1,special:"Cheap and fast. Insurgent / Militia only",weak:"Open-topped: passengers get no cover"},
  apc:  {n:"Wheeled APC",cls:"Transport",insp:"Wheeled APC (Stryker / BTR type)",hp:30,armor:3,def:11,spd:8,crew:3,pax:8,w:[{n:"Remote HMG",dmg:"2d8",rng:25,ammo:8,cls:"hmg"}],armored:true,smoke:1,tickets:2,special:"Passengers have hard cover. Smoke launchers 1/mission (blocks LOS in zone + adjacent for 3 rounds)",weak:"Vulnerable to AT; light armor vs. autocannons"},
  ifv:  {n:"IFV",cls:"Fire support",insp:"Tracked IFV (Bradley / BMP / Warrior type)",hp:34,armor:4,def:11,spd:7,crew:3,pax:6,w:[{n:"Autocannon",dmg:"3d8",rng:30,ammo:10,cls:"explosive"},{n:"Coax MG",dmg:"1d8",rng:20,ammo:12,cls:"gpmg"}],armored:true,dual:true,smoke:1,tickets:3,special:"Gunner may fire autocannon and coax at separate targets in one action. Passengers have hard cover. Smoke 1/mission",weak:"Carries fewer troops than an APC; ammo hungry"},
  mbt:  {n:"Main Battle Tank",cls:"Armor",insp:"MBT (Abrams / T-72 type)",hp:45,armor:6,def:10,spd:5,crew:3,pax:0,w:[{n:"Main gun",dmg:"5d10",rng:40,ammo:10,cls:"explosive",area:10,once:true},{n:"Coax MG",dmg:"2d6",rng:20,ammo:20,cls:"gpmg"}],armored:true,thermal:true,smoke:1,tickets:4,special:"Thermal Sight: ignores Disadvantage from smoke or darkness. Main gun HE shells hit radius 1 zone. 1 main gun shot per round",weak:"Slow. Disadvantage spotting infantry without a spotter call-out"},
  heli: {n:"Transport Helicopter",cls:"Air",insp:"Utility helicopter (Black Hawk / Mi-8 type)",hp:22,armor:1,def:12,spd:24,crew:2,pax:9,w:[{n:"Door gun",dmg:"2d6",rng:25,ammo:6,cls:"gpmg"}],air:true,loud:true,crash:"3d6",flares:1,tickets:3,special:"Carries a full 9-man squad. Rapid Insertion: drop troops into any zone in range. Eyes in the Sky: spotting gives ground squad Advantage",weak:"Loud, reveals position. Crashes if destroyed: all aboard take 3d6"},
  aheli:{n:"Attack Helicopter",cls:"Attack",insp:"Attack helicopter",hp:28,armor:3,def:13,spd:24,crew:2,pax:0,w:[{n:"Cannon",dmg:"3d8",rng:30,ammo:10,cls:"hmg"},{n:"Rocket pods",dmg:"2d10",rng:25,ammo:4,cls:"explosive",area:10},{n:"AT missiles",dmg:"4d10",rng:35,ammo:4,cls:"explosive",ap:2}],air:true,loud:true,oneWeapon:true,crash:"kill",flares:1,tickets:4,special:"One weapon system per round. Rockets hit radius 1 zone. Missiles ignore 2 Armor",weak:"Fragile to AA. Crashes if destroyed: crew die"},
  td:   {n:"Tank Destroyer",cls:"Light (ATGM)",insp:"TOW / Kornet jeep",hp:20,armor:1,def:11,spd:9,crew:2,pax:2,w:[{n:"ATGM",dmg:"4d10",rng:35,ammo:4,cls:"explosive",ap:2},{n:"MG",dmg:"2d6",rng:25,ammo:6,cls:"hmg"}],open:true,evasive:true,add:true,tickets:2,special:"Evasive Driving like a light vehicle; long-range AT missile",weak:"Thin armor"},
  spa:  {n:"Artillery / AA",cls:"Support fire",insp:"Grad, mortar carrier, ZU-23",hp:18,armor:1,def:9,spd:7,crew:2,pax:0,w:[{n:"Rockets / shells",dmg:"3d6",rng:150,ammo:4,cls:"explosive",area:20,indirect:true}],add:true,tickets:2,special:"Indirect fire across the map",weak:"Defenseless up close"},
};
const VTYPE = {TRAN:"truck",LOGI:"truck",MRAP:"light",LTV:"light",ULTV:"tech",TD:"td",APC:"apc",IFV:"ifv",MGS:"ifv",MSV:"ifv",RSV:"ifv",MBT:"mbt",UH:"heli",AH:"aheli",SPA:"spa",SPAA:"spa"};
// Vehicle Rules tab: damage states.
const VSTATES = [["OPERATIONAL",1,"No penalties"],["DAMAGED",.5,"Speed halved. −2 to all crew checks"],["CRITICAL",.25,"Speed halved. On fire: everyone aboard takes 1d4 each round. Commander can order bail-out"]];
// Buildables (table additions; the sheet says FOBs and emplacements cost Supply Points).
const BUILD = {fob:{n:"FOB",cost:3,r:150,add:true},hab:{n:"HAB (spawn point)",cost:2,needFob:true,add:true},crate:{n:"Ammo crate",cost:1,add:true},sandbags:{n:"Sandbags (hard cover)",cost:1,add:true}};
const MARKERS = {obj:["Objective","OBJ"],rally:["Rally Point","RP"],fob:["FOB","FOB"],hab:["HAB","HAB"],crate:["Ammo crate","AMO"],mine:["AT mine","MIN"],smoke:["Smoke","SMK"],cache:["Weapons cache","CCH"],sandbags:["Sandbags","SB"]};
const PHASES = [["Orders","Squad Leaders declare intent",0,""],["Movement","Everyone moves up to 6 zones",1,"move"],["Action","One action each: shoot, treat, build, throw, overwatch",1,"act"],["Movement","Everyone moves up to 6 zones",2,"move"],["Action","One action each",2,"act"],["Cleanup","Bleed-out checks, suppression decay, objectives",0,""]];
const MODES = {gm:["Squad vs Game Master","Players are Team 1; the GM commands Team 2."],ai:["Squad vs AI","Players are Team 1; the AI bot plays Team 2's turns."],pvp:["Player vs Player","Each team is commanded by its own players. 1v1 works: one commander per side."]};
const GAMETYPES = {
  free:["Free play","No layer objectives. Use the sheet's missions and GM markers."],
  RAAS:["RAAS","Randomized lane of flags. Take them in order."],
  AAS:["AAS","Fixed chain of flags. Take them in order."],
  Invasion:["Invasion","Team 1 attacks a chain of defended flags. Defenders can't recapture."],
  TC:["Territory Control","Capture hexes that border your territory. The team holding less bleeds tickets."],
  Destruction:["Destruction","Attackers hunt and destroy hidden caches, phase by phase."],
};
const MISSIONS = [["Advance and Secure","Capture a chain of points in order"],["Invasion","Attackers push; defenders have limited tickets and a fortified FOB"],["Skirmish","Small-scale clash in a compact area"],["Insurgency","Find and destroy hidden caches while enemies spawn from nowhere"],["Convoy Defense","Protect or ambush a supply line"]];
const EVENTS = ["Friendly fire incident","Enemy reinforcement","Supply drop","Weather change","Radio jam","Civilian presence"];
const CAP_STEP = 25;
const TABLE_SIDE = 70;          // add: "table" tickets = layer tickets x (larger side's soldiers / this)
const TABLE_TC = .625;          // add: TC layers carry 400 tickets to RAAS's 250 (longer matches); table scale brings them to RAAS size
const TABLE_DEF = .62;           // add: Invasion and Destruction defenders carry 4-5x the attackers' tickets (an hour at 50 a side); table scale cuts them to this share
const team0 = () => ({f:"USA",u:"USA_LO_AirAssault",ctl:"players",start:{tickets:250,supply:10,cp:2},epoch:1,used:{},wrecks:[]});
const DEFAULTS = {
  game:{map:"gorodok",mode:"gm",type:"free",mission:"Skirmish",briefing:"",events:EVENTS,suppDecay:2,flagTickets:20,freeMove:false,fog:false,ticketScale:"layer",turnSeconds:0,npcRespawn:true,minutesPerRound:2,scene:1,hostNote:"",autoPhase:true},
  turn:{round:1,phase:0,phaseStart:0},
  teams:{1:team0(),2:{...team0(),f:"RGF",u:"RGF_LO_CombinedArms",ctl:"gm"}},
  obj:{type:"free"},
  roster:{},
};
// Recommended stat arrays per kit (table addition), in assignment order of 14,13,12,10,9,8.
const REC_ORDER = {sl:"COM AWR GRT MRK MOB CRF",medic:"CRF GRT MOB AWR COM MRK",lat:"MRK MOB GRT AWR CRF COM",hat:"MRK GRT AWR CRF MOB COM",rifle:"MRK MOB GRT AWR COM CRF",gren:"MRK AWR CRF MOB GRT COM",ar:"MRK GRT MOB AWR COM CRF",mg:"MRK GRT AWR COM MOB CRF",marks:"MRK AWR GRT MOB COM CRF",eng:"CRF GRT MRK MOB AWR COM",crew:"CRF MOB AWR MRK GRT COM",pilot:"MOB AWR COM CRF MRK GRT"};
const REC = Object.fromEntries(Object.entries(REC_ORDER).map(([k,o])=>[k,Object.fromEntries(o.split(" ").map((s,i)=>[s,ARRAY[i]]))]));
