const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const get=async u=>{ try{ const r=await fetch(u,{headers:{'user-agent':UA,'accept-language':'he-IL,he;q=0.9'},signal:AbortSignal.timeout(25000)}); return {s:r.status,t:await r.text()}; }catch(e){ return {s:0,t:'',e:String(e.message||e)}; } };
const since=Date.now()-24*3600e3;
const yt={kikar:'UCKK1JzwJzAVVJToQ4ezjDtg','14':'UCKEImtWikw9usC1pl_9m1nQ',arutz7:'UCdURFUatW3GUF_0k1F0tcxA',kan:'UC_HwfTAcjBESKZRJq6BTCpg','13':'UCvQmPpU20hw1Trss_CVwaew',i24:'UCisowXt5wZkp2sR3rFh9lnQ','12':'UCr2-QsbpVwSd_ksP3gh3ciQ',ch16:'UCUcFbtePM7kExCfzYhJVisg'};
const iso=s=>{const m=/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(s||'');return m?(+m[1]||0)*3600+(+m[2]||0)*60+(+m[3]||0):0;};
for(const [k,id] of Object.entries(yt)){
  // channel videos tab gives more than 15; use feed + uploads playlist page
  const f=await get('https://www.youtube.com/feeds/videos.xml?channel_id='+id);
  const es=[...f.t.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(m=>({id:(m[1].match(/<yt:videoId>([^<]+)/)||[])[1],pub:Date.parse((m[1].match(/<published>([^<]+)/)||[])[1]),short:/\/shorts\//.test(m[1])}));
  const recent=es.filter(e=>e.pub>since); let tot=0,lens=[];
  for(const e of recent){ const w=await get('https://www.youtube.com/watch?v='+e.id); const L=+((w.t.match(/"lengthSeconds":"(\d+)"/)||[])[1]||0); const live=/"isLiveContent":true/.test(w.t); lens.push(L+(e.short?'s':'')+(live?'L':'')); tot+=L; }
  const oldest=es.length?new Date(Math.min(...es.map(e=>e.pub))).toISOString().slice(5,16):'';
  console.log('YT',k,'24h:',recent.length,(recent.length===es.length&&es.length?'(feed full - more exist, feed covers since '+oldest+')':''),'minutes:',Math.round(tot/60),'lens(sec):',lens.join(' '));
}
// kikar site
{ const r=await get('https://www.kikar.co.il/videos'); const links=[...new Set([...r.t.matchAll(/href="(\/videos\/[^"\/]+\/[^"]+)"/g)].map(m=>m[1]))]; let out=[];
  for(const l of links){ const a=await get('https://www.kikar.co.il'+l); const up=(a.t.match(/"(?:uploadDate|datePublished|dateCreated)"\s*:\s*"([^"]+)"/)||[])[1]||(a.t.match(/i\.kikar\.co\.il\/[^"]*?(20\d\d\/\d\d\/\d\d)/)||[])[1]; out.push(up+' '+iso((a.t.match(/"duration"\s*:\s*"([^"]+)"/)||[])[1])+'s '+l.split('/')[2]); }
  console.log('KIKAR site /videos',links.length,'\n  '+out.join('\n  ')); }
// i24 site videos
{ const r=await get('https://www.i24news.co.il/videos'); const links=[...new Set([...r.t.matchAll(/href="(\/videos\/[0-9a-f]{24})"/g)].map(m=>m[1]))];
  const r2=await get('https://www.i24news.co.il/'); const links2=[...new Set([...r2.t.matchAll(/href="(\/(?:news|videos)\/[^"]+)"/g)].map(m=>m[1]))];
  console.log('I24 site video pages',links.length,'home article links',links2.length); }
// inn rss items: video?
{ const r=await get('https://www.inn.co.il/Rss.aspx'); const it=[...r.t.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(m=>(m[1].match(/<title>([\s\S]*?)<\/title>/)||[])[1]); console.log('INN rss titles:',it.map(t=>String(t).replace(/<!\[CDATA\[|\]\]>/g,'').slice(0,50)).join(' | ')); }
