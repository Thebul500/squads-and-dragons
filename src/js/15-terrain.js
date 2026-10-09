/* ============================== TERRAIN & LINE OF SIGHT ==============================
 * Height grids are 256x256 uint16 decimeters built from squadcalc.app heightmaps (scripts/fetch-terrain.py).
 * The sheet gives Disadvantage with no line of sight; Fog of War spotting also needs it.
 */
const TERRAIN = {mapId:null,grid:0,h:null,w:0,hgt:0};
function setTerrain(mapId,buffer){
  const m=curMapMeta(mapId); TERRAIN.mapId=mapId; TERRAIN.w=m.w; TERRAIN.hgt=m.h;
  if(!buffer){ TERRAIN.h=null; TERRAIN.grid=0; return; }
  const ab=buffer instanceof ArrayBuffer?buffer:buffer.buffer.slice(buffer.byteOffset,buffer.byteOffset+buffer.byteLength);
  const arr=new Uint16Array(ab); TERRAIN.grid=Math.round(Math.sqrt(arr.length)); TERRAIN.h=arr;
}
function elevation(x,y){
  const T=TERRAIN; if(!T.h) return 0; const g=T.grid;
  const fx=clamp(x/T.w*g-.5,0,g-1), fy=clamp(y/T.hgt*g-.5,0,g-1);
  const x0=Math.floor(fx), y0=Math.floor(fy), x1=Math.min(g-1,x0+1), y1=Math.min(g-1,y0+1), tx=fx-x0, ty=fy-y0;
  const h=(xx,yy)=>T.h[yy*g+xx]/10;
  return (h(x0,y0)*(1-tx)+h(x1,y0)*tx)*(1-ty)+(h(x0,y1)*(1-tx)+h(x1,y1)*tx)*ty;
}
// Smoke clouds currently on the map: [{x,y,r}]. Filled by the rules engine from smoke markers.
let SMOKES = [];
function eyeHeight(u){ if(!u) return 1.7; if(u.kind==="vehicle") return VEH[u.vtype]?.air?90:2.6; if(u.kind==="marker") return 1; return u.status==="downed"?.4:(u.cover==="hard"?1.0:1.7); }
/** Line of sight between two points. Returns {clear, by:'terrain'|'smoke'|null, at}. */
function lineOfSight(a,b,opts={}){
  const ea=elevation(a.x,a.y)+(opts.eyeA??eyeHeight(a)), eb=elevation(b.x,b.y)+(opts.eyeB??eyeHeight(b));
  const d=dist(a,b); if(d<1) return {clear:true,by:null};
  if(!opts.ignoreSmoke) for(const s of SMOKES){ // segment-circle intersection
    const t=clamp(((s.x-a.x)*(b.x-a.x)+(s.y-a.y)*(b.y-a.y))/(d*d),0,1); const px=a.x+(b.x-a.x)*t, py=a.y+(b.y-a.y)*t;
    if(Math.hypot(px-s.x,py-s.y)<=s.r) return {clear:false,by:"smoke",at:{x:px,y:py}}; }
  if(!TERRAIN.h) return {clear:true,by:null};
  const step=Math.max(6,TERRAIN.w/TERRAIN.grid/2), n=Math.ceil(d/step);
  for(let i=1;i<n;i++){ const t=i/n; const x=a.x+(b.x-a.x)*t, y=a.y+(b.y-a.y)*t; const line=ea+(eb-ea)*t;
    if(elevation(x,y)>line+.3) return {clear:false,by:"terrain",at:{x,y}}; }
  return {clear:true,by:null};
}
