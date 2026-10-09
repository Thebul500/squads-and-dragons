/* ============================== HELPERS (no DOM) ============================== */
let RNG = Math.random; // swapped for a seeded generator in tests and simulations
function seedRng(seed){ let s=seed>>>0||1; RNG=()=>{ s^=s<<13; s>>>=0; s^=s>>>17; s^=s<<5; s>>>=0; return s/4294967296; }; }
const esc = s => String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const mod = s => Math.floor(((+s||10)-10)/2);
const sgn = n => (n>=0?"+":"")+n;
const rid = () => Math.floor(RNG()*36**8).toString(36).padStart(8,"0")+Date.now().toString(36).slice(-4);
const clone = o => o==null?o:JSON.parse(JSON.stringify(o));
const die = n => 1+Math.floor(RNG()*n);
const pick = a => a[Math.floor(RNG()*a.length)];
const clamp = (v,a,b) => Math.max(a,Math.min(b,v));
const sleep = ms => new Promise(r=>setTimeout(r,ms));
function rollExpr(expr,critical=false,penalty=0){
  const m=String(expr).replace(/\s/g,"").match(/^(\d*)d(\d+)([+-]\d+)?$/i); if(!m) return {total:0,faces:[],text:String(expr)};
  let n=+(m[1]||1); const f=+m[2], b=+(m[3]||0)-penalty; if(critical) n*=2;
  const faces=Array.from({length:n},()=>die(f)); const total=Math.max(1,faces.reduce((a,c)=>a+c,0)+b);
  return {total,faces,text:`${n}d${f}${b?sgn(b):""} [${faces.join(",")}]`};
}
const avgDice = expr => { const m=String(expr||"").match(/^(\d*)d(\d+)([+-]\d+)?$/i); return m?(+(m[1]||1))*(+m[2]+1)/2+(+(m[3]||0)):0; };
function d20(adv,dis){ const net=(adv?1:0)-(dis?1:0); if(!net){ const v=die(20); return {value:v,faces:[v],mode:""}; }
  const a=die(20), b=die(20); return {value:net>0?Math.max(a,b):Math.min(a,b),faces:[a,b],mode:net>0?"adv":"dis"}; }
const dist = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
const bearing = (a,b) => (Math.atan2(b.x-a.x,-(b.y-a.y))*180/Math.PI+360)%360; // 0 = north (map up)
const angDiff = (a,b) => { const d=Math.abs(a-b)%360; return d>180?360-d:d; };
function gridRef(x,y){ if(!(x>=0&&y>=0)) return "—"; const c=String.fromCharCode(65+Math.floor(x/GRID)), r=Math.floor(y/GRID)+1;
  const kx=Math.floor((x%GRID)/100), ky=Math.floor((y%GRID)/100); return `${c}${r}-${(2-ky)*3+kx+1}`; }
function pointInPoly(p,poly){ let inside=false; for(let i=0,j=poly.length-1;i<poly.length;j=i++){ const [xi,yi]=poly[i],[xj,yj]=poly[j];
  if(((yi>p.y)!==(yj>p.y))&&(p.x<(xj-xi)*(p.y-yi)/(yj-yi)+xi)) inside=!inside; } return inside; }
const fac = k => FACTIONS[k]?k:(LEGACY_F[k]||"USA");
const facName = k => FACTIONS[fac(k)][0];
const arch = k => FACTIONS[fac(k)][1];
const curMapMeta = id => MAPS.find(m=>m.id===id)||MAPS[7];
