const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const get=async u=>{ try{ const r=await fetch(u,{headers:{'user-agent':UA,'accept-language':'he-IL,he'},signal:AbortSignal.timeout(25000)}); return {s:r.status,t:await r.text()}; }catch(e){ return {s:0,t:'',e:String(e.message||e)}; } };
const strip=h=>h.replace(/<script[\s\S]*?<\/script>/g,'').replace(/<style[\s\S]*?<\/style>/g,'').replace(/<[^>]+>/g,' ').replace(/&nbsp;/g,' ').replace(/\s+/g,' ');
for(const code of ['94350','94354','94351']){
  const r=await get('https://www.clalit.co.il/he/sefersherut/pages/clinicdetails.aspx?ddeptcode='+code);
  const i=r.t.indexOf('שעות פעילות'); const j=r.t.indexOf('נגישות',i);
  console.log('\n== '+code,r.s,r.t.length,r.e||'');
  console.log(strip(r.t.slice(i,j>0?j:i+20000)).slice(0,2500));
  if(code==='94350') console.log('RAWHOURS', r.t.slice(i,i+3000).replace(/\s+/g,' '));
}
const n=await get('https://nearme.clalit.co.il/'); console.log('\nNEARME',n.s,n.t.length);
const js=[...n.t.matchAll(/src="([^"]+\.js[^"]*)"/g)].map(m=>m[1]); console.log(js.join(' '));
for(const s of js.slice(0,6)){ const u=s.startsWith('http')?s:new URL(s,'https://nearme.clalit.co.il/').href; const t=(await get(u)).t; const apis=[...new Set([...t.matchAll(/["'`](https?:\/\/[^"'`]*?(?:api|Api|API)[^"'`]*?)["'`]/g)].map(m=>m[1]).concat([...t.matchAll(/["'`](\/api\/[^"'`]+)["'`]/g)].map(m=>m[1])))]; console.log(u.slice(-60),apis.slice(0,15).join(' | ')); }
