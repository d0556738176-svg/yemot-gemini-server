import { execSync } from 'node:child_process';
execSync('pip install -q -U yt-dlp 2>&1 | tail -1',{stdio:'inherit'});
const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36';
const yt={kikar:'UCKK1JzwJzAVVJToQ4ezjDtg','14':'UCKEImtWikw9usC1pl_9m1nQ',arutz7:'UCdURFUatW3GUF_0k1F0tcxA',kan:'UC_HwfTAcjBESKZRJq6BTCpg','13':'UCvQmPpU20hw1Trss_CVwaew',i24:'UCisowXt5wZkp2sR3rFh9lnQ',ch16:'UCUcFbtePM7kExCfzYhJVisg'};
const mm=s=>Math.round((s||0)/60);
for(const [k,id] of Object.entries(yt)){
  const f=await (await fetch('https://www.youtube.com/feeds/videos.xml?channel_id='+id,{headers:{'user-agent':UA}})).text();
  const pub=Object.fromEntries([...f.matchAll(/<yt:videoId>([^<]+)<\/yt:videoId>[\s\S]*?<published>([^<]+)/g)].map(m=>[m[1],m[2]]));
  const rows=[];
  for(const tab of ['videos','shorts','streams']){
    let j; try { j=JSON.parse(execSync(`yt-dlp --flat-playlist -J --playlist-end 30 "https://www.youtube.com/channel/${id}/${tab}"`,{stdio:['ignore','pipe','ignore'],timeout:120000}).toString()); } catch { continue; }
    for(const e of j.entries||[]) rows.push({tab,id:e.id,dur:e.duration||0,title:String(e.title||'').slice(0,40),pub:pub[e.id]||'',live:e.live_status});
  }
  const day=Date.now()-24*3600e3;
  const known=rows.filter(r=>r.pub);
  const last24=known.filter(r=>Date.parse(r.pub)>day);
  const byTab=t=>rows.filter(r=>r.tab===t);
  const sum=a=>a.reduce((x,r)=>x+r.dur,0);
  console.log(`\nYT ${k}: feed-dated last24h=${last24.length} (${mm(sum(last24))} min) | latest 30 per tab: videos ${byTab('videos').length} avg ${mm(sum(byTab('videos'))/Math.max(1,byTab('videos').length))}min, shorts ${byTab('shorts').length}, streams ${byTab('streams').length} avg ${mm(sum(byTab('streams'))/Math.max(1,byTab('streams').length))}min`);
  for(const r of last24.sort((a,b)=>b.pub.localeCompare(a.pub)).slice(0,25)) console.log('   ',r.pub.slice(5,16),r.tab.padEnd(7),String(mm(r.dur)).padStart(4)+'m',r.title);
}
