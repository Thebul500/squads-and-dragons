const fs=require('fs'),path=require('path');
const D=path.join(__dirname,'..');
let s=fs.readFileSync(path.join(__dirname,'squadcalc-maps.js'),'utf8').replace(/export const/g,'const').replace(/export function[\s\S]*$/,'');
const MAPS=eval(s+';MAPS');
const ids={AlBasrah:'albasrah',Anvil:'anvil',BlackCoast:'blackcoast',Chora:'chora',Fallujah:'fallujah',FoolsRoad:'foolsroad',GooseBay:'goosebay',Gorodok:'gorodok',Harju:'harju',Jensen:'jensen',Kamdesh:'kamdesh',Kohat:'kohat',Kokan:'kokan',Lashkar:'lashkar',Logar:'logar',Manicouagan:'manicouagan',Mestia:'mestia',Mutaha:'mutaha',Narva:'narva',Pacific:'pacific',Sanxian:'sanxian',Skorpo:'skorpo',Sumari:'sumari',Tallil:'tallil',Yehorivka:'yehorivka'};
const r1=v=>Math.round(v*10)/10;
(async()=>{
  const raas={}, units={};
  for(const [name,id] of Object.entries(ids)){
    const m=MAPS.find(x=>x.name===name); const [ox,oy]=m.SDK_data.minimap.corner0.map(v=>v*100);
    const P=(o)=>({x:r1((o.location_x-ox)/100),y:r1((o.location_y-oy)/100)});
    const list=await (await fetch(`https://squadcalc.app/api/get/layers?map=${name}`)).json();
    const want=list.filter(l=>/_RAAS_/i.test(l.rawName));
    raas[id]=[];
    for(const l of want){
      const j=await (await fetch(`https://squadcalc.app/api/get/layer?name=${encodeURIComponent(l.rawName)}`)).json();
      const o=j.objectives||{}; const lanes=j.capturePoints?.lanes?.laneObjects||{};
      const clusters={}, mains={};
      for(const [k,c] of Object.entries(o)){
        if(!c.points){ const sph=c.objects?.[0]; mains[k]={...P(c),r:r1((+(sph?.sphereRadius)||5000)/100),team:/Team1/i.test(k)?1:2}; continue; }
        clusters[k]=c.points.map(p=>{const sph=(p.objects||[]).find(x=>x.isSphere); const box=(p.objects||[]).find(x=>x.isBox);
          const r=sph?+sph.sphereRadius/100:box?Math.max(box.boxExtent.extent_x,box.boxExtent.extent_y)/100:50;
          return {n:(p.name||p.objectDisplayName||'').trim(),...P(p),r:r1(r)}; });
      }
      const ln=Object.values(lanes).map(x=>({n:x.name,o:x.pointsOrder}));
      if(!ln.length) continue;
      const tc=j.teamConfigs||{}; raas[id].push({id:l.rawName,n:l.shortName,mains,clusters,lanes:ln,t:[tc.team1?.tickets||250,tc.team2?.tickets||250],df:[tc.team1?.defaultFactionUnit||"",tc.team2?.defaultFactionUnit||""]});
      for(const u of [...(j.units?.team1Units||[]),...(j.units?.team2Units||[])]){
        if(units[u.unitObjectName]) continue;
        units[u.unitObjectName]={f:u.factionID,fn:u.factionName,n:u.displayName,t:u.type,c:(u.characteristics||[]).filter(x=>x!=='NoSpecial'),
          v:(u.vehicles||[]).map(v=>[v.type,v.count,v.vehType,v.ticketValue,v.delay]),ca:(u.commanderAssets||[]).map(a=>a.displayName)};
      }
    }
    console.error(id, raas[id].length,'RAAS layers');
  }
  fs.mkdirSync(path.join(D,'public','data'),{recursive:true});
  fs.writeFileSync(path.join(D,'public','data','raas.json'),JSON.stringify(raas));
  fs.writeFileSync(path.join(D,'public','data','units.json'),JSON.stringify(units));
  console.error('units',Object.keys(units).length);
})();
