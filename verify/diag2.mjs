const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const get=async u=>{ try{ const r=await fetch(u,{headers:{'user-agent':UA},signal:AbortSignal.timeout(25000)}); return {s:r.status,t:await r.text()}; }catch(e){ return {s:0,t:'',e:String(e.message||e)}; } };
const day=Date.now()-24*3600e3;
for(const u of ['https://www.kikar.co.il/feed','https://www.i24news.co.il/feed','https://www.inn.co.il/Rss.aspx']){
  const r=await get(u); const items=[...r.t.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(m=>({link:(m[1].match(/<link>([^<]+)/)||[])[1]||'',pub:Date.parse((m[1].match(/<pubDate>([^<]+)/)||[])[1]||'')}));
  const vids=items.filter(i=>/\/videos?\//.test(i.link));
  console.log(u,r.s,'items',items.length,'newest',items[0]&&new Date(items[0].pub).toISOString(),'oldest',items.at(-1)&&new Date(items.at(-1).pub).toISOString(),'video links',vids.length,'video last24h',vids.filter(v=>v.pub>day).length);
  for(const v of vids.slice(0,4)) console.log('   ',new Date(v.pub).toISOString(),v.link.slice(0,100));
}
// kikar videos page: count distinct /videos/ links and check video date in each of first 15
const r=await get('https://www.kikar.co.il/videos'); const links=[...new Set([...r.t.matchAll(/href="(\/videos\/[^"\/]+\/[^"]+)"/g)].map(m=>m[1]))];
console.log('kikar /videos distinct links',links.length);
let n24=0; for(const l of links.slice(0,20)){ const a=await get('https://www.kikar.co.il'+l); const d=(a.t.match(/"datePublished"\s*:\s*"([^"]+)"/)||[])[1]; const dur=(a.t.match(/"duration"\s*:\s*"([^"]+)"/)||[])[1]; const yt=/youtube\.com\/(?:embed|watch)|youtu\.be/.test(a.t); if(Date.parse(d)>day) n24++; console.log('  ',d,dur||'',yt?'YT-embed':'',l.slice(0,80)); }
console.log('kikar site videos in last 24h among first 20:',n24);
const i=await get('https://www.i24news.co.il/videos'); const il=[...new Set([...i.t.matchAll(/href="(\/videos\/[0-9a-f]{24})"/g)].map(m=>m[1]))]; console.log('i24 /videos links',il.length);
for(const l of il.slice(0,8)){ const a=await get('https://www.i24news.co.il'+l); const d=(a.t.match(/"(?:datePublished|uploadDate|publishedAt|createdAt)"\s*:\s*"([^"]+)"/)||[])[1]; const t=(a.t.match(/<title>([^<]+)/)||[])[1]; console.log('  ',d,(t||'').slice(0,60),/m3u8|mp4/.test(a.t)?'media':''); }
